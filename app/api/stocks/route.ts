import { NextResponse } from "next/server";
import { getStocksSnapshot } from "@/lib/stocks-history";

// Quotes for the Stocks page. The Finnhub polling and the intraday line live
// in lib/stocks-history.ts (a background sampler started at boot from
// instrumentation.ts) - this route only reads its in-memory snapshot, so
// it's cheap to poll and adds no upstream calls. Importing it here also
// starts the sampler if instrumentation hasn't (it's a guarded singleton).
export async function GET() {
  return NextResponse.json(await getStocksSnapshot());
}
