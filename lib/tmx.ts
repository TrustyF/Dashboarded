// Toronto Stock Exchange quotes from TMX Money's own site API - unofficial
// and keyless, the same trade-off as the Kick/YouTube scraping in
// app/api/stream/route.ts: money.tmx.com's pages load their data from this
// GraphQL endpoint, so it may change or start refusing us without notice.
// Used because no official free API covers the TSX (Finnhub's free tier
// 403s .TO symbols; Twelve Data sells Canadian data as a paid add-on;
// Alpha Vantage's free tier is end-of-day only).
//
// Verified working from Node with plain requests - no browser headers
// needed (unlike Yahoo, which 429'd Node outright).

const ENDPOINT = "https://app-money.tmx.com/graphql";

export type TmxQuote = {
  name: string;
  currency: string;
  price: number;
  prevClose: number;
  priceChange: number;
  percentChange: number;
  open: number | null;
  high: number | null;
  low: number | null;
  // No trade time here on purpose: the quote's `datetime` is when TMX
  // answered (it tracks the clock to the second, even for an ETF that
  // hasn't traded in minutes) - the latest tmxSeries() bar is the real
  // last-trade time.
};

// One minute bar of the intraday series: New York wall-clock date/minutes
// taken straight from TMX's "2026-12-15T14:50:00-05:00" timestamps (they're
// already in Eastern time - the TSX keeps the same 9:30-16:00 ET session).
// `time` is the same moment as unix seconds.
export type TmxBar = { date: string; minutes: number; time: number; close: number };

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });
  // Apollo explains a 400 (e.g. a variable type mismatch after a schema
  // change) in the JSON body, so read it before giving up on the status.
  const json = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] };
  // An unknown symbol is a GraphQL error ("Sorry, we couldn't find any
  // results for ..."), not an HTTP one.
  if (json.errors?.length) throw new Error(`tmx: ${json.errors[0].message}`);
  if (!res.ok) throw new Error(`tmx ${res.status}`);
  if (!json.data) throw new Error("tmx: empty response");
  return json.data;
}

export async function tmxQuote(symbol: string): Promise<TmxQuote> {
  const data = await gql<{
    getQuoteBySymbol: {
      name: string;
      currency: string | null;
      price: number | null;
      prevClose: number | null;
      priceChange: number | null;
      percentChange: number | null;
      openPrice: number | null;
      dayHigh: number | null;
      dayLow: number | null;
    } | null;
  }>(
    `query q($symbol: String, $locale: String) {
      getQuoteBySymbol(symbol: $symbol, locale: $locale) {
        name currency price prevClose priceChange percentChange openPrice dayHigh dayLow
      }
    }`,
    { symbol, locale: "en" }
  );
  const q = data.getQuoteBySymbol;
  if (!q || q.price == null || q.prevClose == null) throw new Error(`tmx: no quote for ${symbol}`);
  return {
    name: q.name,
    currency: q.currency || "CAD",
    price: q.price,
    prevClose: q.prevClose,
    priceChange: q.priceChange ?? q.price - q.prevClose,
    percentChange: q.percentChange ?? ((q.price - q.prevClose) / q.prevClose) * 100,
    open: q.openPrice || null,
    high: q.dayHigh || null,
    low: q.dayLow || null,
  };
}

// About a week of 1-minute bars (only minutes that traded), newest first
// from upstream - returned oldest first.
export async function tmxSeries(symbol: string): Promise<TmxBar[]> {
  const data = await gql<{ getTimeSeriesData: { dateTime: string; close: number | null }[] | null }>(
    // String! - unlike getQuoteBySymbol, this argument is declared
    // non-null, and a plain String variable is rejected with a 400.
    `query s($symbol: String!) { getTimeSeriesData(symbol: $symbol) { dateTime close } }`,
    { symbol }
  );
  return (data.getTimeSeriesData ?? [])
    .filter((b): b is { dateTime: string; close: number } => b.close != null && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(b.dateTime))
    .map((b) => ({
      date: b.dateTime.slice(0, 10),
      minutes: Number(b.dateTime.slice(11, 13)) * 60 + Number(b.dateTime.slice(14, 16)),
      time: Math.floor(Date.parse(b.dateTime) / 1000),
      close: b.close,
    }))
    .sort((a, b) => (a.date === b.date ? a.minutes - b.minutes : a.date < b.date ? -1 : 1));
}

// One trading day's close, "2026-12-15" (exchange date).
export type TmxDailyClose = { date: string; close: number };

// TMX answers at most this many rows per call, whatever `limit` says: the
// newest DAILY_PAGE trading days on or before `end`. Callers page backwards
// (lib/stocks-daily.ts).
export const DAILY_PAGE = 25;

// Daily closes between `start` and `end` (inclusive, "YYYY-MM-DD"), oldest
// first - at most DAILY_PAGE of them, the newest ones. Adjusted for splits
// and distributions, so a long line has no fake cliffs. US tickers work too,
// spelled "AAPL:US" (TSX ones bare, "VFV"). Goes back many years.
export async function tmxDailyCloses(symbol: string, start: string, end: string): Promise<TmxDailyClose[]> {
  const data = await gql<{ getCompanyPriceHistory: { datetime: string; closePrice: number | null }[] | null }>(
    `query h($symbol: String!, $start: String, $end: String, $adjusted: Boolean, $unadjusted: Boolean) {
      getCompanyPriceHistory(symbol: $symbol, start: $start, end: $end, adjusted: $adjusted, unadjusted: $unadjusted) {
        datetime closePrice
      }
    }`,
    { symbol, start, end, adjusted: true, unadjusted: false }
  );
  return (data.getCompanyPriceHistory ?? [])
    .filter((r): r is { datetime: string; closePrice: number } => r.closePrice != null && /^\d{4}-\d{2}-\d{2}/.test(r.datetime))
    .map((r) => ({ date: r.datetime.slice(0, 10), close: r.closePrice }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
