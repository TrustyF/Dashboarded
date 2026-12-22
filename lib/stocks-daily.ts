import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { SYMBOLS } from "./stocks-history";
import { DAILY_PAGE, tmxDailyCloses, type TmxDailyClose } from "./tmx";

// Daily closing prices for the Stocks detail view's longer ranges (1M-5Y).
// lib/stocks-history.ts only knows today's session; this keeps years of
// closes, from TMX Money's price history (lib/tmx.ts) - it covers US tickers
// too ("AAPL:US"), so one keyless source serves both exchanges. Finnhub's
// free tier has no candles, Yahoo refuses Node, Stooq 403s.
//
// Closes only change once a day, so this is refreshed at most once a day per
// ticker and saved to disk; the route just reads memory. TMX answers 25 rows
// per call, so the first 5-year backfill is ~50 calls per ticker (done once,
// one call at a time); every day after that is 1 call per ticker.

const KEEP_YEARS = 5;
// Refresh a ticker once its last successful fetch is this old. Checked
// hourly, so a failure (TMX down) is retried an hour later, not tomorrow.
const REFRESH_AFTER_MS = 20 * 3600_000;
const CHECK_MS = 3600_000;
// Pause between TMX calls during a backfill - we're a guest on their API.
const CALL_GAP_MS = 300;

// Next to the intraday file by default, so in Docker it lands on the same
// volume (.env.local.production points STOCKS_HISTORY_PATH there).
const DAILY_PATH =
  process.env.STOCKS_DAILY_PATH ||
  path.join(path.dirname(process.env.STOCKS_HISTORY_PATH || path.join(process.cwd(), "data", "stocks-history.json")), "stocks-daily.json");

type SymbolHistory = {
  // Oldest first, one row per trading day.
  closes: TmxDailyClose[];
  // Unix ms of the last fully successful refresh (0 = never).
  fetchedAt: number;
  // The backfill reached KEEP_YEARS back (or the start of the listing).
  complete: boolean;
};

type Store = { state: Map<string, SymbolHistory>; timer?: ReturnType<typeof setInterval>; running: boolean };

// On globalThis for the same reason as lib/stocks-history.ts: Next bundles
// instrumentation and the API routes as separate module copies.
const g = globalThis as unknown as { __stocksDaily?: Store };
const store: Store = (g.__stocksDaily ??= { state: load(), running: false });

function load(): Map<string, SymbolHistory> {
  let saved: Record<string, SymbolHistory> = {};
  try {
    saved = JSON.parse(readFileSync(DAILY_PATH, "utf-8"));
  } catch {
    // Missing/corrupt: start empty, the first refresh backfills.
  }
  return new Map(
    SYMBOLS.map((s) => {
      const h = saved[s];
      return [s, Array.isArray(h?.closes) ? h : { closes: [], fetchedAt: 0, complete: false }];
    })
  );
}

async function save() {
  const out = Object.fromEntries(store.state);
  try {
    await mkdir(path.dirname(DAILY_PATH), { recursive: true });
    await writeFile(`${DAILY_PATH}.tmp`, JSON.stringify(out));
    await rename(`${DAILY_PATH}.tmp`, DAILY_PATH);
  } catch (err) {
    console.error("[stocks-daily] failed to save:", err);
  }
}

// "VFV.TO" -> "VFV", "AAPL" -> "AAPL:US".
const tmxSymbol = (s: string) => (s.endsWith(".TO") ? s.slice(0, -3) : `${s}:US`);

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayBefore = (date: string) => isoDate(Date.parse(date) - 86400_000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Every close in [start, end], paging backwards from `end` DAILY_PAGE rows
// at a time until a short page says we've reached `start` (or the listing's
// first day).
async function fetchRange(symbol: string, start: string, end: string): Promise<TmxDailyClose[]> {
  const rows: TmxDailyClose[] = [];
  while (start <= end) {
    const page = await tmxDailyCloses(tmxSymbol(symbol), start, end);
    rows.unshift(...page);
    if (page.length < DAILY_PAGE) break;
    end = dayBefore(page[0].date);
    await sleep(CALL_GAP_MS);
  }
  return rows;
}

// Newest closes since the last saved one (re-fetching that day too, in case
// it was saved mid-session), then - first time only - the backfill.
async function refresh(symbol: string, h: SymbolHistory) {
  const today = isoDate(Date.now());
  const cutoff = isoDate(Date.now() - KEEP_YEARS * 365.25 * 86400_000);
  const byDate = new Map(h.closes.map((c) => [c.date, c.close]));

  const newestSaved = h.closes.at(-1)?.date ?? cutoff;
  for (const c of await fetchRange(symbol, newestSaved, today)) byDate.set(c.date, c.close);

  const oldestSaved = h.closes[0]?.date;
  if (!h.complete && oldestSaved && oldestSaved > cutoff) {
    for (const c of await fetchRange(symbol, cutoff, dayBefore(oldestSaved))) byDate.set(c.date, c.close);
  }

  h.closes = [...byDate]
    .filter(([date]) => date >= cutoff)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, close]) => ({ date, close }));
  h.complete = true;
  h.fetchedAt = Date.now();
}

// Tickers one at a time - a first backfill of 10 tickers is ~500 calls,
// no reason to fire them in parallel.
async function refreshDue() {
  if (store.running) return;
  store.running = true;
  try {
    for (const [symbol, h] of store.state) {
      if (Date.now() - h.fetchedAt < REFRESH_AFTER_MS) continue;
      try {
        await refresh(symbol, h);
        await save();
      } catch (err) {
        console.error(`[stocks-daily] ${symbol}:`, err instanceof Error ? err.message : err);
      }
    }
  } finally {
    store.running = false;
  }
}

if (!store.timer && SYMBOLS.length > 0) {
  refreshDue();
  store.timer = setInterval(refreshDue, CHECK_MS);
}

export function getDailyCloses(symbol: string): TmxDailyClose[] | null {
  return store.state.get(symbol)?.closes ?? null;
}
