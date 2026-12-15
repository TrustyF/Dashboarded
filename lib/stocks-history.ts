import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { cachedFetch, fetchJson } from "./api-cache";
import { STOCKS_FIXTURE, withFixture } from "./fake-stock-data";
import { tmxQuote, tmxSeries } from "./tmx";
import type { Holding, StockQuote, StocksStatus } from "./stocks";

// Self-sampling quote recorder for the Stocks page, same shape as
// lib/vitals-history.ts: a background timer (started at boot from
// instrumentation.ts) polls Finnhub and keeps everything in this process's
// memory; app/api/stocks/route.ts only reads the snapshot. So Finnhub usage
// is fixed by this file's schedule - not multiplied by however many
// screens/tabs poll the route.
//
// Why not Yahoo (the first version): its chart endpoint 429s Node's HTTP
// client outright (TLS fingerprinting - curl gets 200 with identical
// headers), so it can't be used from this server at all.
//
// Finnhub's free tier (60 calls/min, no daily cap) has live quotes but no
// intraday candles, so the sparkline is built here from our own samples:
// the regular US session is cut into fixed 5-min slots and each sample
// overwrites its slot. Consequence: the line only covers time this process
// has been running - a restart mid-session leaves the earlier part blank.
// Free tier also has no indices (^GSPC etc. come back as all-zero quotes);
// track their ETFs instead (SPY, QQQ, DIA).
//
// Toronto tickers (a ".TO" suffix in STOCK_SYMBOLS, e.g. VFV.TO) come from
// TMX Money instead - see lib/tmx.ts. TMX has intraday 1-min history, so
// their line is filled from it (whole session, even right after a restart)
// rather than only from our own samples. Same 9:30-16:00 ET session, so they
// share the slot layout. They're priced in CAD; portfolio totals convert
// every position to STOCK_PORTFOLIO_CURRENCY with daily ECB rates
// (Frankfurter, keyless).

const API = "https://finnhub.io/api/v1";
const API_KEY = process.env.FINNHUB_API_KEY || null;

// "aapl, SPY:S&P 500 ,MSFT" -> AAPL, SPY (shown as "S&P 500"), MSFT -
// tickers uppercased, an optional ":Display name" kept as typed (for ETFs,
// which have no free-tier profile name), blanks/duplicates dropped.
const SYMBOL_ENTRIES = (process.env.STOCK_SYMBOLS ?? "")
  .split(",")
  .map((raw) => {
    const [ticker, ...rest] = raw.split(":");
    return { symbol: ticker.trim().toUpperCase(), name: rest.join(":").trim() || null };
  })
  .filter((e, i, all) => e.symbol.length > 0 && all.findIndex((o) => o.symbol === e.symbol) === i);

export const SYMBOLS = SYMBOL_ENTRIES.map((e) => e.symbol);
const NAME_OVERRIDES = new Map(SYMBOL_ENTRIES.filter((e) => e.name).map((e) => [e.symbol, e.name!]));

const TSX_SUFFIX = ".TO";
const isTsx = (symbol: string) => symbol.endsWith(TSX_SUFFIX);
// TMX wants the bare ticker: "VFV.TO" -> "VFV".
const tmxSymbol = (symbol: string) => symbol.slice(0, -TSX_SUFFIX.length);
const US_SYMBOLS = SYMBOLS.filter((s) => !isTsx(s));
const TSX_SYMBOLS = SYMBOLS.filter(isTsx);

// Currency portfolio totals (value, today, total) are shown in. Each
// position's own figures stay in its quote's currency.
const PORTFOLIO_CURRENCY = (process.env.STOCK_PORTFOLIO_CURRENCY || "USD").trim().toUpperCase();

// "AAPL=10@150.25, VFV.TO=5@140" -> shares and average buy price per ticker,
// the price in that ticker's own currency (CAD for .TO). Malformed entries
// are skipped (with a log line) rather than failing the page. Only tickers
// also in STOCK_SYMBOLS are ever shown.
const HOLDINGS = new Map(
  (process.env.STOCK_HOLDINGS ?? "")
    .split(",")
    .map((raw) => raw.trim())
    .filter(Boolean)
    .flatMap((raw): [string, { shares: number; avgCost: number }][] => {
      const m = raw.match(/^([^=\s]+)\s*=\s*([\d.]+)\s*@\s*([\d.]+)$/);
      if (!m || !Number(m[2]) || !Number(m[3])) {
        console.warn(`[stocks-history] ignoring malformed STOCK_HOLDINGS entry "${raw}" (expected TICKER=shares@price)`);
        return [];
      }
      return [[m[1].toUpperCase(), { shares: Number(m[2]), avgCost: Number(m[3]) }]];
    })
);

// One refresh at boot, then every minute around the clock - ~(US tickers + 1)
// Finnhub calls per tick (6/min for 5 tickers, ~11 for a full screen of 10),
// well under the free tier's 60/min. Several ticks land in each 5-min
// sparkline slot; the latest overwrites, so this keeps the price fresh
// without making the line any denser. TSX tickers cost one TMX quote per
// tick plus their history every 5 min (TSX_LINE_TTL) - about what one open
// money.tmx.com tab does.
const TICK_MS = 60_000;

// Regular NYSE/Nasdaq session, New York wall-clock minutes since midnight.
const SESSION_OPEN_MIN = 9 * 60 + 30;
const SESSION_CLOSE_MIN = 16 * 60;
const SLOT_MINUTES = 5;
const SESSION_SLOTS = (SESSION_CLOSE_MIN - SESSION_OPEN_MIN) / SLOT_MINUTES; // 78

const nyParts = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  weekday: "short",
  hourCycle: "h23",
});

// A moment as New York sees it: trading date ("2026-12-15"), weekday, and
// minutes since midnight - Intl handles the EST/EDT switch.
function inNewYork(ms: number) {
  const p = Object.fromEntries(nyParts.formatToParts(ms).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    weekend: p.weekday === "Sat" || p.weekday === "Sun",
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

// Fallback for when /stock/market-status fails: weekday + session hours
// (doesn't know exchange holidays - the endpoint does).
function sessionOpenByClock(ms: number): boolean {
  const ny = inNewYork(ms);
  return !ny.weekend && ny.minutes >= SESSION_OPEN_MIN && ny.minutes < SESSION_CLOSE_MIN;
}

// c current, d/dp change vs pc (previous close), o/h/l today's session
// open/high/low, t last trade (unix seconds).
type FinnhubQuote = { c: number; d: number | null; dp: number | null; pc: number; o: number; h: number; l: number; t: number };
type FinnhubProfile = { name?: string; currency?: string; logo?: string };
type FinnhubMarketStatus = { isOpen: boolean; session: string | null };

function finnhub<T>(path: string): Promise<T> {
  // Token in a header rather than ?token= so it never lands in a logged URL.
  return fetchJson<T>(`${API}${path}`, { headers: { "X-Finnhub-Token": API_KEY ?? "" }, cache: "no-store" });
}

// TSX quotes are stored in the same FinnhubQuote shape (see sampleTsx), so
// recording, saving and the snapshot treat both exchanges alike.
type SymbolState = {
  quote: FinnhubQuote | null;
  // Trading date the slots belong to - a sample from a newer session date
  // clears them.
  sessionDate: string | null;
  slots: (number | null)[];
  error: string | null;
  // TSX only: name/currency from TMX's quote (Finnhub's come from profile()).
  // Saved, so a restart while TMX is down still shows the right name.
  meta: Pick<FinnhubProfile, "name" | "currency"> | null;
};

// Samples are saved to disk after every tick and reloaded at startup, so a
// restart mid-session (deploy, power cut, dev server restart) keeps the
// line drawn so far instead of starting blank - Finnhub's free tier has no
// intraday history to backfill from (/stock/candle is 403 on it). In the
// container this must be on a volume: .env.local.production points it into
// the tokens volume, which the app already writes (Spotify's cache).
const HISTORY_PATH = process.env.STOCKS_HISTORY_PATH || path.join(process.cwd(), "data", "stocks-history.json");

type SavedState = Pick<SymbolState, "quote" | "sessionDate" | "slots" | "meta">;

// Read once at startup, synchronously - it's a few KB, and the store below
// needs it before the first sample. A missing/corrupt file just means an
// empty start; a file from another SESSION_SLOTS layout is ignored per symbol.
function loadSaved(): Map<string, SymbolState> {
  try {
    const saved = JSON.parse(readFileSync(HISTORY_PATH, "utf-8")) as Record<string, SavedState>;
    return new Map(
      Object.entries(saved)
        .filter(([, s]) => Array.isArray(s?.slots) && s.slots.length === SESSION_SLOTS)
        .map(([symbol, s]) => [
          symbol,
          { quote: s.quote ?? null, sessionDate: s.sessionDate ?? null, slots: s.slots, error: null, meta: s.meta ?? null },
        ])
    );
  } catch {
    return new Map();
  }
}

// Temp file + rename so a crash mid-write can't leave a truncated file for
// the next startup to choke on.
async function save() {
  const out: Record<string, SavedState> = {};
  for (const [symbol, s] of store.state) out[symbol] = { quote: s.quote, sessionDate: s.sessionDate, slots: s.slots, meta: s.meta };
  try {
    await mkdir(path.dirname(HISTORY_PATH), { recursive: true });
    await writeFile(`${HISTORY_PATH}.tmp`, JSON.stringify(out));
    await rename(`${HISTORY_PATH}.tmp`, HISTORY_PATH);
  } catch (err) {
    console.error("[stocks-history] failed to save samples:", err);
  }
}

// All sampler state lives on globalThis, not in module variables. Next
// bundles instrumentation.ts and the API routes separately, so each gets its
// own copy of this module: the sampler runs in instrumentation's copy, the
// route reads from its own. With module-level state the route's copy never
// saw a single sample (every card read "Closed" with no price). globalThis
// is the one object both copies share.
type Store = {
  state: Map<string, SymbolState>;
  marketOpen: boolean;
  timer?: ReturnType<typeof setInterval>;
};
const g = globalThis as unknown as { __stocksHistory?: Store };
// `??=` only evaluates the right side when the store doesn't exist yet, so
// the saved file is read exactly once per process, by whichever module copy
// gets here first.
const store: Store = (g.__stocksHistory ??= createStore());

function createStore(): Store {
  const saved = loadSaved();
  return {
    state: new Map(SYMBOLS.map((s) => [s, saved.get(s) ?? emptyState()])),
    marketOpen: false,
  };
}

function emptyState(): SymbolState {
  return { quote: null, sessionDate: null, slots: Array(SESSION_SLOTS).fill(null), error: null, meta: null };
}

// Company name/currency barely ever change - one call per symbol per day.
// ETFs come back as {} on the free tier; the card then just shows the ticker.
async function profile(symbol: string): Promise<FinnhubProfile> {
  try {
    return await cachedFetch(`stocks:profile:${symbol}`, 24 * 3600, () =>
      finnhub<FinnhubProfile>(`/stock/profile2?symbol=${encodeURIComponent(symbol)}`)
    );
  } catch {
    return {};
  }
}

function record(s: SymbolState, q: FinnhubQuote) {
  s.quote = q;
  s.error = null;
  const ny = inNewYork(q.t * 1000);
  const slot = Math.floor((ny.minutes - SESSION_OPEN_MIN) / SLOT_MINUTES);
  // Only trades inside the regular session go on the line; the last
  // session's line stays up overnight/weekend until the next one starts.
  if (ny.weekend || slot < 0 || slot >= SESSION_SLOTS) return;
  if (s.sessionDate !== ny.date) {
    s.sessionDate = ny.date;
    s.slots = Array(SESSION_SLOTS).fill(null);
  }
  s.slots[slot] = q.c;
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

async function sampleUs() {
  if (!API_KEY || US_SYMBOLS.length === 0) return;

  try {
    const status = await finnhub<FinnhubMarketStatus>("/stock/market-status?exchange=US");
    store.marketOpen = status.isOpen && (status.session == null || status.session === "regular");
  } catch {
    store.marketOpen = sessionOpenByClock(Date.now());
  }

  await Promise.all(
    US_SYMBOLS.map(async (symbol) => {
      const s = store.state.get(symbol)!;
      try {
        const q = await finnhub<FinnhubQuote>(`/quote?symbol=${encodeURIComponent(symbol)}`);
        // Unknown/unsupported symbols aren't an HTTP error - just all zeros.
        if (!q.t || !q.c) {
          throw new Error(`no quote for ${symbol} (not a US ticker? Toronto ones need a ${TSX_SUFFIX} suffix)`);
        }
        record(s, q);
      } catch (err) {
        // Keep the last good quote and line; just flag the failure.
        s.error = errorMessage(err);
      }
    })
  );
}

// A TSX ticker's latest session line from TMX's 1-min history, cut into our
// 5-min slots (the last bar in a slot wins), plus that session's last trade
// time. Cached for one slot length: the per-minute quote below keeps the
// current slot fresh in between.
const TSX_LINE_TTL = SLOT_MINUTES * 60;

type TsxLine = { date: string; slots: (number | null)[]; lastTrade: number };

function tsxLine(symbol: string): Promise<TsxLine> {
  return cachedFetch(`stocks:tmx-line:${symbol}`, TSX_LINE_TTL, async () => {
    const bars = await tmxSeries(tmxSymbol(symbol));
    const last = bars.at(-1);
    if (!last) throw new Error(`tmx: no price history for ${symbol}`);
    const slots: (number | null)[] = Array(SESSION_SLOTS).fill(null);
    for (const b of bars) {
      const slot = Math.floor((b.minutes - SESSION_OPEN_MIN) / SLOT_MINUTES);
      if (b.date === last.date && slot >= 0 && slot < SESSION_SLOTS) slots[slot] = b.close;
    }
    return { date: last.date, slots, lastTrade: last.time };
  });
}

// "Open" for a TSX ticker: inside the 9:30-16:00 ET session by the clock and
// it has traded today. TMX has no market-status call, and the history is
// what knows about Canadian holidays (no bars today = closed) - so from 9:30
// until the first trade shows up (≤ TSX_LINE_TTL) it still reads closed.
function tsxOpen(s: SymbolState, now = Date.now()): boolean {
  return sessionOpenByClock(now) && s.sessionDate === inNewYork(now).date;
}

async function sampleTsx(symbol: string) {
  const s = store.state.get(symbol)!;
  try {
    const [q, line] = await Promise.all([tmxQuote(tmxSymbol(symbol)), tsxLine(symbol)]);
    s.meta = { name: q.name, currency: q.currency };
    // Fold TMX's history into the slots: a newer session replaces them, the
    // same session fills in around what we've recorded (copying - the line
    // object is shared with the cache).
    if (s.sessionDate === line.date) s.slots = s.slots.map((v, i) => line.slots[i] ?? v);
    else if (s.sessionDate == null || line.date > s.sessionDate) {
      s.sessionDate = line.date;
      s.slots = [...line.slots];
    }
    const now = Date.now();
    record(s, {
      c: q.price,
      d: q.priceChange,
      dp: q.percentChange,
      pc: q.prevClose,
      o: q.open ?? 0,
      h: q.high ?? 0,
      l: q.low ?? 0,
      // While trading, the quote is live; otherwise date it to the last
      // trade, so it lands in that slot and "Closed 16:00" shows the real
      // time (the quote has no trade time of its own - see lib/tmx.ts).
      t: tsxOpen(s, now) ? Math.floor(now / 1000) : line.lastTrade,
    });
  } catch (err) {
    s.error = errorMessage(err);
  }
}

async function sampleOnce() {
  await Promise.all([sampleUs(), ...TSX_SYMBOLS.map(sampleTsx)]);
  await save();
}

// The sampler has work if there are TSX tickers (no key needed) or US ones
// with a Finnhub key.
const CAN_SAMPLE = TSX_SYMBOLS.length > 0 || (API_KEY != null && US_SYMBOLS.length > 0);

// One timer for the whole process, whichever copy of this module gets here
// first - also keeps `next dev`'s HMR re-evaluations from stacking
// duplicate timers (see lib/vitals-history.ts). After an edit to this file
// in dev, the old timer keeps running the old code until a restart.
if (!store.timer && CAN_SAMPLE) {
  sampleOnce();
  store.timer = setInterval(sampleOnce, TICK_MS);
}

// Logo for tickers Finnhub's profile has none for - ETFs (the fund issuer's
// logo: Vanguard for VFV.TO, BMO for ZEQT.TO, SPDR for SPY) and every TSX
// ticker. Financial Modeling Prep serves these as plain public images, no
// key, and spells Toronto tickers with the same ".TO" suffix we use. The
// browser loads it directly; a ticker FMP doesn't know is a 404, which
// StockLogo turns into its empty box - so no need to check it here.
function fallbackLogo(symbol: string): string {
  return `https://financialmodelingprep.com/image-stock/${encodeURIComponent(symbol)}.png`;
}

// Multiplier from `from` to the portfolio currency - daily ECB reference
// rates via Frankfurter (free, keyless), cached 6h with api-cache's stale
// fallback, so an outage only matters if it's never been fetched. Null in
// that case: the position is then left out of totals (see Holding.fxRate)
// rather than added in the wrong currency.
async function fxRate(from: string): Promise<number | null> {
  if (from === PORTFOLIO_CURRENCY) return 1;
  try {
    return await cachedFetch(`stocks:fx:${from}:${PORTFOLIO_CURRENCY}`, 6 * 3600, async () => {
      const res = await fetchJson<{ rates?: Record<string, number> }>(
        `https://api.frankfurter.app/latest?from=${encodeURIComponent(from)}&to=${encodeURIComponent(PORTFOLIO_CURRENCY)}`,
        { cache: "no-store" }
      );
      const rate = res.rates?.[PORTFOLIO_CURRENCY];
      if (!rate) throw new Error(`no ${from}->${PORTFOLIO_CURRENCY} rate`);
      return rate;
    });
  } catch (err) {
    console.error("[stocks-history] exchange rate unavailable:", errorMessage(err));
    return null;
  }
}

export async function getStocksSnapshot(): Promise<StocksStatus> {
  if (SYMBOLS.length === 0) return { quotes: [], configured: false, hint: "Add tickers to STOCK_SYMBOLS in the env file." };
  // Only US tickers need the key; the dev fixture renders without one
  // (fully fake quotes) - handy offline.
  if (!API_KEY && US_SYMBOLS.length > 0 && !STOCKS_FIXTURE) {
    return { quotes: [], configured: false, hint: "Add a free Finnhub key as FINNHUB_API_KEY in the env file." };
  }

  const quotes = await Promise.all(
    SYMBOLS.map(async (symbol): Promise<StockQuote> => {
      const s = store.state.get(symbol)!;
      const tsx = isTsx(symbol);
      const { name, currency, logo }: FinnhubProfile = tsx ? (s.meta ?? {}) : API_KEY ? await profile(symbol) : {};
      const q = s.quote;
      const quote: StockQuote = {
        symbol,
        name: NAME_OVERRIDES.get(symbol) || name || symbol,
        logo: logo || fallbackLogo(symbol),
        price: q?.c ?? null,
        previousClose: q?.pc ?? null,
        change: q?.d ?? null,
        changePercent: q?.dp == null ? null : Math.round(q.dp * 100) / 100,
        // `||` not `??`: Finnhub reports 0 (not null) for "no value yet",
        // and quotes saved before these fields existed have none at all.
        open: q?.o || null,
        high: q?.h || null,
        low: q?.l || null,
        currency: currency || (tsx ? "CAD" : "USD"),
        marketOpen: tsx ? tsxOpen(s) : store.marketOpen,
        updatedAt: q ? new Date(q.t * 1000).toISOString() : null,
        points: s.slots,
        holding: null,
        // Only surfaced while there's nothing to show; a failed refresh
        // over a good earlier quote just keeps showing that quote.
        ...(q == null && s.error ? { error: s.error } : {}),
      };
      // Holding last, after the fixture: with no key the fixture supplies
      // the price, and the position should be valued at that.
      const final = STOCKS_FIXTURE ? withFixture(quote, fixtureFillSlots(), inNewYork(Date.now()).date) : quote;
      const rate = HOLDINGS.has(symbol) ? await fxRate(final.currency ?? "USD") : null;
      return { ...final, holding: holdingFor(final, rate) };
    })
  );
  return { quotes, configured: true };
}

function holdingFor(q: StockQuote, fxRate: number | null): Holding | null {
  const h = HOLDINGS.get(q.symbol);
  if (!h || q.price == null) return null;
  const value = h.shares * q.price;
  const totalChange = h.shares * (q.price - h.avgCost);
  return {
    shares: h.shares,
    avgCost: h.avgCost,
    value,
    dayChange: q.previousClose != null ? h.shares * (q.price - q.previousClose) : 0,
    totalChange,
    totalChangePercent: (totalChange / (h.shares * h.avgCost)) * 100,
    fxRate,
    fxCurrency: PORTFOLIO_CURRENCY,
  };
}

// How far the dev fixture fills the line: up to the current slot while the
// session is running (so it still grows like real data), the whole session
// otherwise - a full-day line to test against on evenings and weekends.
function fixtureFillSlots(): number {
  if (!store.marketOpen) return SESSION_SLOTS;
  const slot = Math.floor((inNewYork(Date.now()).minutes - SESSION_OPEN_MIN) / SLOT_MINUTES);
  return Math.min(Math.max(slot + 1, 1), SESSION_SLOTS);
}
