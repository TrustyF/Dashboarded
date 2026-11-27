import { NextResponse } from "next/server";
import { cachedFetch } from "@/lib/api-cache";
import type { StreamStatus } from "@/lib/stream";

// Live status for one streamer, backing the "went live" notification in
// lib/notifications.ts and Home's live card. Who that is lives entirely in
// env (see .env.example) - nothing streamer-specific is hardcoded here.
//
// Two optional sources, either one being live counts:
// - STREAM_STATUS_URL: a multi-platform status endpoint shaped like
//   { data: { streams: { <platform>: { live, status_text, viewers,
//   started_at } | null } } } - one call covers every platform the streamer
//   is on. Primary.
// - STREAM_KICK_URL: a kick.com channel link; its slug is fed to Kick's
//   (unofficial, keyless) channel endpoint. Backup. Kick sits behind
//   Cloudflare, so this may start 403ing at some point; that just degrades
//   to the status endpoint alone rather than breaking the route.
// With neither set, the route reports `configured: false` and the client
// side stays inert.

// Short enough that a "went live" notification lands within ~a minute or two
// (this TTL + the client poll in lib/hooks.ts), long enough that the Pi
// never hits either upstream more than once a minute.
const REVALIDATE_SECONDS = 60;
const HEADERS = { "User-Agent": "Mozilla/5.0 (dashboard)", Accept: "application/json" };

const STREAM_NAME = process.env.STREAM_NAME || null;
const STATUS_URL = process.env.STREAM_STATUS_URL || null;
// "https://kick.com/<slug>" (trailing slash/query tolerated) -> "<slug>".
const KICK_SLUG = (() => {
  const raw = process.env.STREAM_KICK_URL;
  if (!raw) return null;
  try {
    return new URL(raw).pathname.split("/").filter(Boolean)[0] ?? null;
  } catch {
    return null;
  }
})();

type Live = Pick<StreamStatus, "platform" | "title" | "viewers" | "startedAt">;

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
      return { platform, title: s.status_text ?? null, viewers: s.viewers ?? null, startedAt: s.started_at ?? null };
    }
  }
  return null;
}

async function fetchKick(slug: string): Promise<Live | null> {
  const res = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, { headers: HEADERS, cache: "no-store" });
  if (!res.ok) throw new Error(`kick ${res.status}`);
  const json = await res.json();
  // `livestream` is null while offline, an object while live.
  const ls = json?.livestream;
  if (!ls) return null;
  return { platform: "kick", title: ls.session_title ?? null, viewers: ls.viewer_count ?? null, startedAt: ls.created_at ?? null };
}

const OFFLINE = { live: false, platform: null, title: null, viewers: null, startedAt: null } as const;

export async function GET() {
  if (!STATUS_URL && !KICK_SLUG) {
    return NextResponse.json({ ...OFFLINE, name: STREAM_NAME, configured: false } satisfies StreamStatus);
  }

  const status = await cachedFetch<StreamStatus>("stream:status", REVALIDATE_SECONDS, async () => {
    const [primary, kick] = await Promise.allSettled([
      STATUS_URL ? fetchStatusEndpoint(STATUS_URL) : Promise.resolve(null),
      KICK_SLUG ? fetchKick(KICK_SLUG) : Promise.resolve(null),
    ]);
    const primaryLive = primary.status === "fulfilled" ? primary.value : null;
    const kickLive = kick.status === "fulfilled" ? kick.value : null;
    const base = { name: STREAM_NAME, configured: true };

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
    const configuredCount = Number(Boolean(STATUS_URL)) + Number(Boolean(KICK_SLUG));
    if (failures.length === configuredCount) {
      return { ...base, ...OFFLINE, error: String(failures[0].reason) };
    }
    return { ...base, ...OFFLINE };
  });
  return NextResponse.json(status);
}
