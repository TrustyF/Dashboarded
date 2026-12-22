import { NextResponse, type NextRequest } from "next/server";
import { getDailyCloses } from "@/lib/stocks-daily";

// Daily closes for one ticker (?symbol=AAPL), for the Stocks detail view's
// 1M-5Y ranges. Kept out of /api/stocks on purpose: that one is polled every
// minute by every screen, and years of closes for every ticker would make it
// ~100x bigger for data that changes once a day. Only reads memory - the
// fetching lives in lib/stocks-daily.ts.
export async function GET(req: NextRequest) {
  const symbol = (req.nextUrl.searchParams.get("symbol") ?? "").toUpperCase();
  const closes = getDailyCloses(symbol);
  if (!closes) return NextResponse.json({ error: "unknown symbol" }, { status: 404 });
  return NextResponse.json({ symbol, closes });
}
