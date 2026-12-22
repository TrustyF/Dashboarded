import { STAT_COLORS } from "./stat-colors";

// Shape returned by app/api/stocks/route.ts, plus the pure display helpers
// every stocks surface shares (Stocks page cards, the detail view, Home's
// Steps/Stocks widget) - so a threshold or format change lands everywhere at once.

// Your position in one ticker, from STOCK_HOLDINGS. Computed server-side so
// the raw holdings never leave the env file except as these figures. Money
// amounts are in the quote's own currency (CAD for a .TO ticker), as a
// broker shows them; fxRate converts them for portfolio totals.
export type Holding = {
  shares: number;
  // Average buy price per share, in the quote's currency.
  avgCost: number;
  // shares * current price.
  value: number;
  // Today's gain/loss on the position: shares * (price - previous close).
  // Overstates it for shares bought today, which never saw that close.
  dayChange: number;
  // shares * (price - avgCost), and as a % of what was paid.
  totalChange: number;
  totalChangePercent: number;
  // Multiply this position's amounts by fxRate to get fxCurrency (the
  // portfolio currency, STOCK_PORTFOLIO_CURRENCY) - 1 when they already
  // match. Null if no exchange rate could be fetched yet; such a position
  // still shows on its card but is left out of portfolio totals.
  fxRate: number | null;
  fxCurrency: string;
};

export type StockQuote = {
  // Ticker as configured in STOCK_SYMBOLS (uppercased), e.g. "AAPL", "SPY",
  // or "VFV.TO" for the Toronto exchange (quoted from TMX, not Finnhub).
  symbol: string;
  // Display name: STOCK_SYMBOLS' "SPY:S&P 500" override if given, else the
  // name from Finnhub's profile / TMX's quote, else the ticker (US ETFs
  // have no free-tier Finnhub profile).
  name: string;
  // Square company logo (full-bleed tile with its own background, so it
  // reads on the dark theme as-is) from Finnhub's profile - null for ETFs
  // and anything else without a free-tier profile (TSX tickers too) get
  // Financial Modeling Prep's image instead, which may 404 for tickers it
  // doesn't know (StockLogo then shows an empty box).
  logo: string | null;
  price: number | null;
  // Previous session's close - what `change`/`changePercent` are against.
  previousClose: number | null;
  change: number | null;
  changePercent: number | null;
  // Today's session open/high/low (null before the first quote).
  open: number | null;
  high: number | null;
  low: number | null;
  currency: string | null;
  // Inside the regular trading session right now (pre/post market = false).
  marketOpen: boolean;
  // When `price` was last traded, ISO UTC.
  updatedAt: string | null;
  // The current/last regular session in fixed 5-min slots (null = no sample
  // yet), always the full session length so the sparkline fills
  // left-to-right through the day.
  points: (number | null)[];
  // Null when STOCK_HOLDINGS has no entry for this ticker (or no price yet).
  holding: Holding | null;
  // Set only when fetching failed and there's no earlier quote to show.
  error?: string;
  // Dev-only: some or all of this quote is lib/fake-stock-data.ts's
  // fixture (STOCKS_FIXTURE=1), so the card can say so.
  fixture?: boolean;
};

export type StocksStatus = {
  quotes: StockQuote[];
  // False when STOCK_SYMBOLS is unset, or it lists US tickers but
  // FINNHUB_API_KEY is unset - the page shows `hint` instead.
  configured: boolean;
  hint?: string;
};

// Regular-session layout the `points` slots follow: 9:30-16:00 New York
// time in 5-min slots. Lives here (not only in lib/stocks-history.ts) so the
// detail chart can label its time axis without importing server code.
export const SESSION_OPEN_MINUTES = 9 * 60 + 30;
export const SLOT_MINUTES = 5;

// "9:30", "9:35", ... for slot i.
export function slotTime(i: number): string {
  const m = SESSION_OPEN_MINUTES + i * SLOT_MINUTES;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

// One trading day's close (app/api/stocks/history), exchange date
// "2026-12-15". Same shape as lib/tmx.ts's TmxDailyClose, restated here so
// client code doesn't import the server module.
export type DailyClose = { date: string; close: number };

// Detail view chart ranges. 1D is the intraday `points` line; the rest are
// daily closes going back `days` calendar days.
export const CHART_RANGES = [
  { label: "1D", days: 1 },
  { label: "1M", days: 31 },
  { label: "6M", days: 183 },
  { label: "1Y", days: 365 },
  { label: "5Y", days: 1827 },
] as const;

const nyDate = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });

// The closes inside the last `days` days, with the live price as the final
// point: replacing today's row (TMX's may be from mid-session) or appended
// when today has none yet - so the long line ends where the card's price is
// instead of at yesterday's close.
export function closesForRange(closes: DailyClose[], days: number, quote: StockQuote): DailyClose[] {
  const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  const rows = closes.filter((c) => c.date >= cutoff);
  if (quote.price != null && quote.updatedAt) {
    const today = nyDate(quote.updatedAt);
    const last = rows.at(-1);
    if (last && last.date === today) rows[rows.length - 1] = { date: today, close: quote.price };
    else if (!last || last.date < today) rows.push({ date: today, close: quote.price });
  }
  return rows;
}

// % change from the range's first close to its last - null under two points.
export function rangeChangePercent(rows: DailyClose[]): number | null {
  if (rows.length < 2) return null;
  return ((rows.at(-1)!.close - rows[0].close) / rows[0].close) * 100;
}

// Daily moves smaller than this (either way) are drawn grey - pill and line
// alike. A -0.1% day isn't news, and green/red on it makes a flat market
// look busy. Big index days are ~1%+, so 0.5% separates "moved" from "noise".
export const SMALL_MOVE_PERCENT = 0.5;

export function isSmallMove(changePercent: number | null): boolean {
  return Math.abs(changePercent ?? 0) < SMALL_MOVE_PERCENT;
}

// Line color for a day's move: grey when small, else green/red.
export function moveColor(changePercent: number | null): string {
  if (isSmallMove(changePercent)) return STAT_COLORS.stockFlat;
  return (changePercent ?? 0) >= 0 ? STAT_COLORS.stockUp : STAT_COLORS.stockDown;
}

// "Heat" tint strength for a move - the % of its moveColor mixed into a
// tile's background (Stocks page heat tiles, Home's heat widget): none on
// small days, HEAT_MIN once a move clears SMALL_MOVE_PERCENT, deepening to
// HEAT_MAX at a HEAT_FULL_AT% move - a 3% day is a big day for an index fund.
const HEAT_MIN = 14;
const HEAT_MAX = 38;
const HEAT_FULL_AT = 3;

export function heatStrength(changePercent: number | null): number {
  if (isSmallMove(changePercent)) return 0;
  const t = Math.min(Math.abs(changePercent ?? 0) / HEAT_FULL_AT, 1);
  return Math.round(HEAT_MIN + t * (HEAT_MAX - HEAT_MIN));
}

// Prices under 1 (penny stocks, some FX) need more than 2 decimals to move.
export function formatPrice(price: number): string {
  const digits = Math.abs(price) < 1 ? 4 : 2;
  return price.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

// "+$1,234" / "−$56" - money deltas for holdings (proper minus sign, so it
// lines up with the +).
export function formatMoneyChange(n: number, currency = "USD"): string {
  const abs = Math.abs(n).toLocaleString("en-US", { style: "currency", currency, maximumFractionDigits: 0 });
  return `${n >= 0 ? "+" : "−"}${abs}`;
}

export function formatMoney(n: number, currency = "USD"): string {
  return n.toLocaleString("en-US", { style: "currency", currency, maximumFractionDigits: 0 });
}

// Header status text: "Open", "Closed 16:00" (local time of the last
// trade), "Error"; the dev fixture prefixes "Fixture ·" so fake numbers are
// never mistaken for real ones while testing.
export function marketStatusLabel(q: StockQuote): string {
  const last = q.updatedAt
    ? new Date(q.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "";
  const status = q.error ? "Error" : q.marketOpen ? "Open" : `Closed ${last}`.trim();
  return q.fixture ? `Fixture · ${status}` : status;
}

// "+1.23%" / "−0.45%" (proper minus sign, so it lines up with the +).
// `digits` for tighter spots (Home's heat tiles use 1). A move that rounds
// to zero gets no sign - "−0.0%" would read as a loss that isn't there.
export function formatPercentChange(n: number, digits = 2): string {
  const abs = Math.abs(n).toFixed(digits);
  const sign = Number(abs) === 0 ? "" : n >= 0 ? "+" : "−";
  return `${sign}${abs}%`;
}

// Chart y-range covering the day's points, widened to at least 1% of price
// around the middle - the same min-span idea as HomeView's indoor sparkline:
// a flat 0.1% day shouldn't be stretched into dramatic-looking zigzags.
const MIN_SPAN_FRACTION = 0.01;

export function priceRange(points: (number | null)[]): { min?: number; max?: number } {
  const nums = points.filter((p): p is number => p != null);
  if (nums.length === 0) return {};
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  const mid = (lo + hi) / 2;
  // Plus 10% headroom so the line never touches the chart's edge.
  const half = (Math.max(hi - lo, mid * MIN_SPAN_FRACTION) / 2) * 1.1;
  return { min: mid - half, max: mid + half };
}

// Held positions that can be totalled: those with an exchange rate.
function heldInPortfolio(quotes: StockQuote[]) {
  return quotes.filter(
    (q): q is StockQuote & { holding: Holding & { fxRate: number } } => q.holding != null && q.holding.fxRate != null
  );
}

// The whole portfolio's value through the session, slot by slot: sum of
// shares * price * fxRate over every held ticker. A slot is null unless
// *every* held ticker has a sample there - a sum missing one position would
// read as a sudden crash. (Uses today's rate for the whole day - FX moves
// within a session are tiny next to the prices'.)
export function portfolioSeries(quotes: StockQuote[]): (number | null)[] {
  const held = heldInPortfolio(quotes);
  if (held.length === 0) return [];
  const slots = Math.max(...held.map((q) => q.points.length));
  return Array.from({ length: slots }, (_, i) => {
    let sum = 0;
    for (const q of held) {
      const p = q.points[i];
      if (p == null) return null;
      sum += p * q.holding.shares * q.holding.fxRate;
    }
    return sum;
  });
}

export type PortfolioTotals = {
  // The portfolio currency every figure below is in.
  currency: string;
  value: number;
  dayChange: number;
  dayChangePercent: number;
  totalChange: number;
  totalChangePercent: number;
};

// Sum of every ticker with a holding, each converted to the portfolio
// currency - null when there are none, so callers can skip the whole
// portfolio UI. The total cost is converted at today's rate too (not the
// rate on the day you bought), so "total" is the change in the stocks'
// value, not including what the exchange rate did since.
export function portfolioTotals(quotes: StockQuote[]): PortfolioTotals | null {
  const held = heldInPortfolio(quotes);
  if (held.length === 0) return null;
  const sum = (pick: (h: Holding) => number) => held.reduce((s, q) => s + pick(q.holding) * q.holding.fxRate, 0);
  const value = sum((h) => h.value);
  const dayChange = sum((h) => h.dayChange);
  const totalChange = sum((h) => h.totalChange);
  const cost = value - totalChange;
  const prevValue = value - dayChange;
  return {
    currency: held[0].holding.fxCurrency,
    value,
    dayChange,
    dayChangePercent: prevValue ? (dayChange / prevValue) * 100 : 0,
    totalChange,
    totalChangePercent: cost ? (totalChange / cost) * 100 : 0,
  };
}
