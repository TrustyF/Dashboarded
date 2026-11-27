// Shape returned by app/api/stream/route.ts - shared with the client-side
// hook/notification rule so both ends agree on it.
export type StreamStatus = {
  live: boolean;
  // Which platform the stream is on ("kick", "youtube", ...), null when offline.
  platform: string | null;
  title: string | null;
  viewers: number | null;
  startedAt: string | null;
  // STREAM_NAME from env - display name for "<name> is live". Served by the
  // route so client code never needs its own NEXT_PUBLIC_ copy.
  name: string | null;
  // False when no STREAM_* source is set in env - the feature stays inert.
  configured: boolean;
  // Set only when every configured upstream source failed - status is
  // unknown, not "offline".
  error?: string;
};

// Display names for StreamStatus.platform (the status endpoint's platform keys).
export const PLATFORM_LABELS: Record<string, string> = {
  kick: "Kick",
  youtube: "YouTube",
  twitch: "Twitch",
  rumble: "Rumble",
  facebook: "Facebook",
};
