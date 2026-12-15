import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

type Entry<T> = { data: T; expiresAt: number };

const store = new Map<string, Entry<unknown>>();
// Fetches currently in flight, by key - concurrent misses on the same key
// share one upstream call instead of each firing their own (see cachedFetch).
const inflight = new Map<string, Promise<unknown>>();
const isDev = process.env.NODE_ENV === "development";

// How long an expired entry is kept around as a fallback for when its
// refetch fails, unless the caller overrides it. A wall display showing
// hours-old weather is far more useful than one showing an error.
const DEFAULT_STALE_SECONDS = 6 * 3600;
// Entries are swept once they're past expiry by more than this - the longest
// any caller could still want one as a stale fallback. Keeps date-rotating
// keys (e.g. fitbit:steps:<date>) from piling up forever in a process that
// runs for months.
const SWEEP_AFTER_MS = 24 * 3600 * 1000;

// Dev-only: persist the cache to disk so it survives `next dev` restarts and
// Turbopack's module reloads (which would otherwise reset the in-memory Map
// on every file save) - the whole point is to stop hammering rate-limited
// upstream APIs (Google Calendar/Health, Open-Meteo) while iterating.
// data/ is already gitignored (see .env.local's *_TOKEN_PATH comments).
const CACHE_FILE = path.join(process.cwd(), "data", "api-cache.json");

let loadFromDisk: Promise<void> | null = null;

async function loadOnce() {
  try {
    const raw = await readFile(CACHE_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Record<string, Entry<unknown>>;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry.expiresAt + SWEEP_AFTER_MS > now) store.set(key, entry);
    }
  } catch {
    // No cache file yet (first run) or it's unreadable - start empty.
  }
}

async function persist() {
  try {
    await mkdir(path.dirname(CACHE_FILE), { recursive: true });
    await writeFile(CACHE_FILE, JSON.stringify(Object.fromEntries(store)));
  } catch (err) {
    console.error("[api-cache] failed to persist cache to disk:", err);
  }
}

function sweep(now: number) {
  for (const [key, entry] of store) {
    if (now > entry.expiresAt + SWEEP_AFTER_MS) store.delete(key);
  }
}

type Options = {
  // How long past expiry the last good value may still be served if a
  // refetch throws. 0 disables the fallback - for data where stale is worse
  // than an error (Spotify's now-playing, OAuth access tokens).
  staleSeconds?: number;
};

// Hand-rolled TTL cache for upstream API calls, used instead of Next's fetch
// Data Cache (`next: { revalidate }`) so every route behaves the same way
// regardless of HTTP method - Next's cache silently ignores POST requests,
// which cost us an hour of caching on the fitbit steps endpoint before this
// existed - and so dev builds can log whether each upstream call was served
// from cache or actually hit the network.
//
// Three guarantees on top of a plain TTL map:
// - Concurrent misses on one key are coalesced into a single fetcher() call.
// - A fetcher that throws is never cached - the next request retries.
// - If it throws and an earlier value exists (within staleSeconds of its
//   expiry), that value is served instead of the error.
// So fetchers should *throw* on upstream failures (non-2xx etc.) rather than
// returning a placeholder like [] - a placeholder would be cached as if real.
export async function cachedFetch<T>(
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
  { staleSeconds = DEFAULT_STALE_SECONDS }: Options = {}
): Promise<T> {
  if (isDev) {
    loadFromDisk ??= loadOnce();
    await loadFromDisk;
  }

  const cached = store.get(key) as Entry<T> | undefined;
  const now = Date.now();

  if (cached && now < cached.expiresAt) {
    if (isDev) console.log(`[api-cache] HIT   ${key}`);
    return cached.data;
  }

  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) {
    if (isDev) console.log(`[api-cache] JOIN  ${key}`);
    return pending;
  }

  const request = (async () => {
    try {
      const data = await fetcher();
      const done = Date.now();
      if (isDev) console.log(`[api-cache] MISS  ${key} (${done - now}ms)`);
      store.set(key, { data, expiresAt: done + ttlSeconds * 1000 });
      sweep(done);
      if (isDev) await persist();
      return data;
    } catch (err) {
      if (cached && Date.now() < cached.expiresAt + staleSeconds * 1000) {
        console.warn(`[api-cache] STALE ${key} - refetch failed, serving last good value:`, err instanceof Error ? err.message : err);
        return cached.data;
      }
      throw err;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, request);
  return request;
}

// fetch() + JSON parse that throws on non-2xx, so a failed upstream call
// reaches cachedFetch as an error (retried, stale fallback) rather than as an
// error body that gets cached as if it were real data.
export async function fetchJson<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new UpstreamError(res.status, `${new URL(url).host} ${res.status}: ${body.slice(0, 300)}`);
  }
  return res.json() as Promise<T>;
}

export class UpstreamError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}
