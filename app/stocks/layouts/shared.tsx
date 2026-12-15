"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useTap } from "@/lib/use-tap";
import { moveColor, priceRange, type StockQuote } from "@/lib/stocks";
import styles from "./shared.module.sass";

// Pieces every Stocks page layout shares (see StocksView.tsx for how one is
// picked).

// See components/stats/StatCard.tsx - ECharts is client-only.
const Sparkline = dynamic(() => import("@/components/charts/Sparkline"), { ssr: false });

export type LayoutProps = {
  quotes: StockQuote[];
  // Opens the detail view for this ticker.
  onOpen: (symbol: string) => void;
};

// Up to 4 tickers sit in one row; more wrap into two balanced rows - the
// kiosk is a fixed 1280x720 with no scrolling, so everything must fit.
export function columnsFor(count: number): number {
  return count <= 4 ? count : Math.ceil(count / 2);
}

// A tap target (lib/use-tap.ts - ignores swipes, so Nav's page swipe still
// works across it). A component rather than a bare hook call so a layout
// can make one per ticker inside a .map().
export function Tappable({
  onTap,
  className,
  style,
  children,
}: {
  onTap: () => void;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) {
  const tap = useTap(onTap);
  return (
    <div className={className} style={style} {...tap}>
      {children}
    </div>
  );
}

// The company logo (Finnhub's profile - square tiles with their own
// background), `size` CSS length square. Tickers without one (ETFs, TSX)
// and logos that fail to load get an empty box of the same size instead,
// so names and figures line up the same across every ticker.
export function StockLogo({ quote, size }: { quote: StockQuote; size: string }) {
  const [failed, setFailed] = useState(false);
  const box = { width: size, height: size } as React.CSSProperties;
  if (!quote.logo || failed) return <span className={styles.logo} style={box} aria-hidden />;
  return (
    // Plain <img>, not next/image - same reasoning as HomeView's stream
    // avatars: remote CDN URL, nothing to gain from the optimizer on the
    // kiosk. A broken-image glyph never shows on the Pi: failure swaps in
    // the empty box.
    <img
      className={styles.logo}
      style={box}
      src={quote.logo}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

// The day's line, colored by the move (grey on small days) and scaled to its
// own range. A lone sample (right after a restart with nothing saved, or the
// first minutes of a session) has nothing to draw a line to, so it's shown
// as a dot until there are two. Fills its container's height.
export function TrendLine({ quote, area = false }: { quote: StockQuote; area?: boolean }) {
  if (quote.points.length === 0) return null;
  const range = priceRange(quote.points);
  return (
    <Sparkline
      data={quote.points}
      color={moveColor(quote.changePercent)}
      height="100%"
      min={range.min}
      max={range.max}
      area={area}
      showPoints={quote.points.filter((p) => p != null).length < 2}
    />
  );
}
