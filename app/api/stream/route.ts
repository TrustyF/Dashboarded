import { NextResponse } from "next/server";
import { cachedFetch } from "@/lib/api-cache";
import type { ChannelStatus, StreamStatus } from "@/lib/stream";

// Live status for a list of streamers, backing the "went live" notification
// in lib/notifications.ts and Home's live card. Who they are lives entirely
// in env (see .env.example) - nothing streamer-specific is hardcoded here.
//
// - STREAM_KICK_URL: comma-separated kick.com channel links; each slug is
//   fed to Kick's (unofficial, keyless) channel endpoint. Every link is its
//   own channel in the response. Kick sits behind Cloudflare, so this may
//   start 403ing at some point; a failing channel reports `error` rather
//   than breaking the route.
// - STREAM_STATUS_URL (optional): a multi-platform status endpoint shaped
//   like { data: { streams: { <platform>: { live, status_text, viewers,
//   started_at } | null } } } - one call covers every platform one streamer
//   is on. It belongs to the *first* Kick link's streamer (the "primary"
//   channel, named by STREAM_NAME) and is that channel's main source, with
//   Kick as the backup. With no Kick links it's a channel on its own.
// - STREAM_YOUTUBE_URL: comma-separated YouTube channel links
//   (youtube.com/@handle or /channel/UC...). Keyless: the channel's /live
//   page is scraped (see fetchYouTube), so it can break if YouTube reshapes
//   its markup; a failing channel reports `error` like Kick does.
// With none set, the route reports `configured: false` and the client
// side stays inert.

// Short enough that a "went live" notification lands within ~a minute or two
// (this TTL + the client poll in lib/hooks.ts), long enough that the Pi
// never hits any upstream more than once a minute.
const REVALIDATE_SECONDS = 60;
const HEADERS = { "User-Agent": "Mozilla/5.0 (dashboard)", Accept: "application/json" };

const STREAM_NAME = process.env.STREAM_NAME || null;
const STATUS_URL = process.env.STREAM_STATUS_URL || null;
// "https://kick.com/<slug>, https://kick.com/<other>" -> ["<slug>", "<other>"]
// (trailing slash/query tolerated, unparseable entries dropped).
const KICK_SLUGS = (process.env.STREAM_KICK_URL ?? "")
  .split(",")
  .map((raw) => {
    try {
      return new URL(raw.trim()).pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? null;
    } catch {
      return null;
    }
  })
  .filter((slug, i, all): slug is string => slug != null && all.indexOf(slug) === i);
// "https://www.youtube.com/@handle/live" -> "@handle",
// "https://youtube.com/channel/UCxxx" -> "channel/UCxxx" (the path the
// channel's pages hang off; a trailing /live or /featured is dropped).
const YOUTUBE_PATHS = (process.env.STREAM_YOUTUBE_URL ?? "")
  .split(",")
  .map((raw) => {
    try {
      const parts = new URL(raw.trim()).pathname.split("/").filter(Boolean);
      if (parts[0]?.startsWith("@")) return parts[0];
      if ((parts[0] === "channel" || parts[0] === "c") && parts[1]) return `${parts[0]}/${parts[1]}`;
      return null;
    } catch {
      return null;
    }
  })
  .filter((path, i, all): path is string => path != null && all.indexOf(path) === i);

type Live = Pick<ChannelStatus, "platform" | "title" | "viewers" | "startedAt">;

// Upstream start times -> ISO UTC, so the client can Date.parse them safely.
// Kick sends "YYYY-MM-DD HH:MM:SS" with no zone (it's UTC); browsers read
// that non-ISO form as *local* time, which would skew the live card's
// "streaming for" by the UTC offset. Unparseable -> null.
function toIsoUtc(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const ms = Date.parse(hasZone ? s.replace(" ", "T") : `${s.replace(" ", "T")}Z`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

type StatusEntry = {
  live?: boolean;
  status_text?: string | null;
  viewers?: number | null;
  started_at?: string | null;
} | null;

async function fetchStatusEndpoint(url: string): Promise<Live | null> {
  const res = await fetch(url, { headers: HEADERS, cache: "no-store" });
  if (!res.ok) throw new Error(`status endpoint ${res.status}`);
  const json = await res.json();
  const streams = (json?.data?.streams ?? {}) as Record<string, StatusEntry>;
  for (const [platform, s] of Object.entries(streams)) {
    if (s?.live) {
      return { platform, title: s.status_text ?? null, viewers: s.viewers ?? null, startedAt: toIsoUtc(s.started_at) };
    }
  }
  return null;
}

type KickResult = { username: string | null; avatar: string | null; live: Live | null };

async function fetchKick(slug: string): Promise<KickResult> {
  const res = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, { headers: HEADERS, cache: "no-store" });
  if (!res.ok) throw new Error(`kick ${res.status}`);
  const json = await res.json();
  const username: string | null = json?.user?.username ?? null;
  const avatar: string | null = json?.user?.profile_pic || null;
  // `livestream` is null while offline, an object while live.
  const ls = json?.livestream;
  if (!ls) return { username, avatar, live: null };
  return {
    username,
    avatar,
    live: { platform: "kick", title: ls.session_title ?? null, viewers: ls.viewer_count ?? null, startedAt: toIsoUtc(ls.start_time ?? ls.created_at) },
  };
}

// YouTube serves EU visitors without a consent cookie a redirect to
// consent.youtube.com instead of the page; SOCS=CAI is the "rejected
// non-essential cookies" answer, enough to get the real markup.
const YOUTUBE_HEADERS = {
  "User-Agent": "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  Cookie: "SOCS=CAI",
};

// First `"key":"<string>"` in the page's embedded JSON, unescaped.
function jsonStringField(html: string, key: string): string | null {
  const m = html.match(new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`));
  if (!m) return null;
  try {
    return JSON.parse(`"${m[1]}"`);
  } catch {
    return null;
  }
}

function metaContent(html: string, property: string): string | null {
  const m = html.match(new RegExp(`<meta (?:property|name)="${property}" content="([^"]*)"`));
  if (!m) return null;
  return m[1]
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

async function fetchYouTubePage(url: string): Promise<string> {
  const res = await fetch(url, { headers: YOUTUBE_HEADERS, cache: "no-store" });
  if (!res.ok) throw new Error(`youtube ${res.status}`);
  return res.text();
}

type YouTubeResult = { name: string | null; avatar: string | null; live: Live | null };

// Two pages per channel: the channel home for its name/avatar (og: tags),
// and <channel>/live, which serves the current stream's watch page while
// live. On that page the player JSON carries "isLiveNow":true - false for
// an upcoming/scheduled stream, absent when /live just shows the channel.
// No viewer count: the watch page only has it as a localized "1,234
// watching now" string, so it's left null rather than guessed at.
async function fetchYouTube(path: string): Promise<YouTubeResult> {
  const [home, live] = await Promise.allSettled([
    fetchYouTubePage(`https://www.youtube.com/${path}`),
    fetchYouTubePage(`https://www.youtube.com/${path}/live`),
  ]);
  // Live state is what matters; the home page is only cosmetic.
  if (live.status === "rejected") throw live.reason;
  const homeHtml = home.status === "fulfilled" ? home.value : "";
  const name = metaContent(homeHtml, "og:title");
  const avatar = metaContent(homeHtml, "og:image");

  const html = live.value;
  if (!html.includes('"isLiveNow":true')) return { name, avatar, live: null };
  const videoDetails = html.slice(html.indexOf('"videoDetails":'));
  return {
    name: name ?? jsonStringField(html, "ownerChannelName"),
    avatar,
    live: {
      platform: "youtube",
      title: jsonStringField(videoDetails, "title"),
      viewers: null,
      startedAt: toIsoUtc(jsonStringField(html, "startTimestamp")),
    },
  };
}

const OFFLINE = { live: false, platform: null, title: null, viewers: null, startedAt: null } as const;

// The primary channel: status endpoint first, its Kick link as backup.
async function primaryChannel(statusUrl: string, kickSlug: string | null): Promise<ChannelStatus> {
  const [primary, kick] = await Promise.allSettled([
    fetchStatusEndpoint(statusUrl),
    kickSlug ? fetchKick(kickSlug) : Promise.resolve(null),
  ]);
  const primaryLive = primary.status === "fulfilled" ? primary.value : null;
  const kickResult = kick.status === "fulfilled" ? kick.value : null;
  const kickLive = kickResult?.live ?? null;
  const base = {
    key: kickSlug ?? "primary",
    name: STREAM_NAME ?? kickResult?.username ?? kickSlug ?? "Stream",
    avatar: kickResult?.avatar ?? null,
  };

  if (primaryLive) {
    // Status-endpoint entries often carry viewers: null - borrow Kick's
    // count (and start time) when the stream is on Kick too.
    const merged =
      kickLive && primaryLive.platform === "kick"
        ? { ...primaryLive, viewers: primaryLive.viewers ?? kickLive.viewers, startedAt: primaryLive.startedAt ?? kickLive.startedAt }
        : primaryLive;
    return { ...base, live: true, ...merged };
  }
  if (kickLive) return { ...base, live: true, ...kickLive };

  // Every configured source failed: report it rather than claiming
  // "offline", so the client doesn't treat an outage as a live->offline
  // transition.
  const failures = [primary, kick].filter((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failures.length === (kickSlug ? 2 : 1)) {
    return { ...base, ...OFFLINE, error: String(failures[0].reason) };
  }
  return { ...base, ...OFFLINE };
}

async function kickChannel(slug: string): Promise<ChannelStatus> {
  try {
    const { username, avatar, live } = await fetchKick(slug);
    const base = { key: slug, name: username ?? slug, avatar };
    return live ? { ...base, live: true, ...live } : { ...base, ...OFFLINE };
  } catch (err) {
    return { key: slug, name: slug, avatar: null, ...OFFLINE, error: String(err) };
  }
}

async function youtubeChannel(path: string): Promise<ChannelStatus> {
  // Prefixed so a YouTube handle can never collide with a Kick slug in
  // the client's per-channel state.
  const key = `yt:${path.replace(/^@/, "").toLowerCase()}`;
  const fallbackName = path.replace(/^(@|channel\/|c\/)/, "");
  try {
    const { name, avatar, live } = await fetchYouTube(path);
    const base = { key, name: name ?? fallbackName, avatar };
    return live ? { ...base, live: true, ...live } : { ...base, ...OFFLINE };
  } catch (err) {
    return { key, name: fallbackName, avatar: null, ...OFFLINE, error: String(err) };
  }
}

export async function GET() {
  if (!STATUS_URL && KICK_SLUGS.length === 0 && YOUTUBE_PATHS.length === 0) {
    return NextResponse.json({ channels: [], configured: false } satisfies StreamStatus);
  }

  const status = await cachedFetch<StreamStatus>("stream:channels", REVALIDATE_SECONDS, async () => {
    const [firstSlug, ...otherSlugs] = KICK_SLUGS;
    const channels = await Promise.all([
      ...(STATUS_URL ? [primaryChannel(STATUS_URL, firstSlug ?? null)] : firstSlug ? [kickChannel(firstSlug)] : []),
      ...otherSlugs.map(kickChannel),
      ...YOUTUBE_PATHS.map(youtubeChannel),
    ]);
    return { channels, configured: true };
  });
  return NextResponse.json(status);
}
