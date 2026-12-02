// Shape returned by app/api/stream/route.ts - shared with the client-side
// hook/notification rule so both ends agree on it.

// One watched channel's current state.
export type ChannelStatus = {
  // Stable id for the channel (Kick slug, or "primary" for the
  // status-endpoint streamer) - what per-channel client state is keyed on.
  key: string;
  // Display name, as in "<name> is live".
  name: string;
  // Channel profile picture URL (from Kick), null when unknown.
  avatar: string | null;
  live: boolean;
  // Which platform the stream is on ("kick", "youtube", ...), null when offline.
  platform: string | null;
  title: string | null;
  viewers: number | null;
  startedAt: string | null;
  // Set only when every source for this channel failed - its status is
  // unknown, not "offline".
  error?: string;
};

export type StreamStatus = {
  channels: ChannelStatus[];
  // False when no STREAM_* source is set in env - the feature stays inert.
  configured: boolean;
};

// Display names for ChannelStatus.platform (the status endpoint's platform keys).
export const PLATFORM_LABELS: Record<string, string> = {
  kick: "Kick",
  youtube: "YouTube",
  twitch: "Twitch",
  rumble: "Rumble",
  facebook: "Facebook",
};

export function platformLabel(platform: string | null): string | null {
  return platform ? PLATFORM_LABELS[platform] ?? platform : null;
}

// "Streaming for" label for the live card: "45m", "2h14m", "4h05m" -
// minutes zero-padded after an hour part so rows line up. Null when the
// start time is unknown (no upstream reported one) or in the future (clock
// skew between the Pi and upstream).
export function formatLiveDuration(startedAt: string | null, now: number): string | null {
  if (!startedAt) return null;
  const ms = now - Date.parse(startedAt);
  if (Number.isNaN(ms) || ms < 0) return null;
  const totalMin = Math.floor(ms / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h${String(m).padStart(2, "0")}m` : `${m}m`;
}
