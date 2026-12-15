import type { StockQuote } from "./stocks";

// Dev-only fixture for the Stocks page, same idea as lib/fake-sensor-data.ts:
// gives the UI something to render locally - here, a full intraday line,
// which real data only produces after a whole session of uninterrupted
// sampling (Finnhub's free tier has no history to backfill from).
//
// Unlike the sensor fixture it's opt-in (STOCKS_FIXTURE=1), because the real
// source *does* work in dev and silently mixing fake prices into it would
// make real behavior impossible to check. Never active in production,
// whatever the env says.
//
// Applied when the snapshot is read (lib/stocks-history.ts's
// getStocksSnapshot), never written into the sampler's state - so fixture
// points can't leak into the saved history file.
export const STOCKS_FIXTURE = process.env.NODE_ENV !== "production" && process.env.STOCKS_FIXTURE === "1";

// Std-dev of one 5-min step, as a fraction of price - ~1.3% over a full
// session, a typical day for a large-cap stock.
const STEP_VOLATILITY = 0.0015;

// FNV-1a string hash -> 32-bit seed.
function hash(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// mulberry32: tiny seeded PRNG. Seeded per symbol+day so the fake line is
// stable across the page's 1-min polls instead of redrawing every time.
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// Fills the gap before the first real sample (or, with no real samples,
// slots [0, fillSlots)) with a random walk from the previous close, bent
// into a Brownian bridge that lands exactly on the first real sample /
// current price - so fake and real join without a jump. A quote with no
// price at all (no API key, offline) gets fully fake numbers.
export function withFixture(q: StockQuote, fillSlots: number, dateKey: string): StockQuote {
  const rand = seeded(hash(`${q.symbol}:${dateKey}`));
  // Box-Muller: two uniforms -> one standard normal.
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

  const firstReal = q.points.findIndex((p) => p != null);
  const end = firstReal === -1 ? Math.min(fillSlots, q.points.length) : firstReal;
  // Nothing to fake (a full real line, e.g. a TSX ticker backfilled from
  // TMX's history): leave it as-is, so it isn't labelled "Fixture".
  if (end === 0 && q.price != null) return q;

  const base = q.previousClose ?? q.price ?? round2(20 + rand() * 480);
  const target = firstReal !== -1 ? q.points[firstReal]! : q.price ?? round2(base * (1 + gauss() * 0.012));

  let points = q.points;
  if (end > 0) {
    // With a real sample at `end`, the walk's step n lands on it; with none,
    // the last filled slot itself must equal the current price.
    const n = firstReal !== -1 ? end : end - 1;
    const walk = [base];
    for (let i = 1; i <= n; i++) walk.push(walk[i - 1] * (1 + gauss() * STEP_VOLATILITY));
    const miss = walk[n] - target;
    const fake = walk.slice(0, end).map((v, i) => round2(n === 0 ? target : v - (miss * i) / n));
    points = [...fake, ...q.points.slice(end)];
  }

  const price = q.price ?? target;
  const previousClose = q.previousClose ?? base;
  const change = price - previousClose;
  // Open/high/low from the (partly fake) line when upstream has none, so
  // the detail view's stats have something to show.
  const drawn = [...points.filter((p): p is number => p != null), price];
  return {
    ...q,
    price,
    previousClose,
    open: q.open ?? drawn[0],
    high: q.high ?? Math.max(...drawn),
    low: q.low ?? Math.min(...drawn),
    change: q.change ?? round2(change),
    changePercent: q.changePercent ?? round2((change / previousClose) * 100),
    currency: q.currency ?? "USD",
    updatedAt: q.updatedAt ?? new Date().toISOString(),
    points,
    error: undefined,
    fixture: true,
  };
}
