"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { HomeStockWidget as Variant } from "@/lib/home-stock-widget";
import {
  formatMoney,
  formatMoneyChange,
  formatPercentChange,
  formatPrice,
  heatStrength,
  isSmallMove,
  moveColor,
  portfolioSeries,
  portfolioTotals,
  priceRange,
  type StockQuote,
} from "@/lib/stocks";
import { movingAverageNullable } from "@/lib/moving-average";
import StatCardShell from "@/components/stats/StatCardShell";
import DiffPill from "@/components/stats/DiffPill";
import NumberUnit from "@/components/common/NumberUnit";
import styles from "./HomeStockWidget.module.sass";

// ECharts is client-only - see components/stats/StatCard.tsx.
const Sparkline = dynamic(() => import("@/components/charts/Sparkline"), { ssr: false });

// Most tiles the "tickers" design shows - past this they'd be too narrow
// to read in the Steps box's width.
const MAX_TICKER_TILES = 5;
// "heat" fits more: its tiles hold only a ticker and a %.
const MAX_HEAT_TILES = 8;

type Props = {
  variant: Variant;
  quotes: StockQuote[];
  className?: string;
};

// The stock side of Home's Steps/Stocks box (see HomeView). Four designs,
// picked on the Settings page while they're compared on the real screen:
// - tickers:   a row of mini tiles, one per ticker (compact Stocks page)
// - portfolio: total value + today's gain/loss, with the combined line
// - featured:  the first ticker in STOCK_SYMBOLS, larger
// - heat:      tiles tinted by each move, like the Stocks page's heat tiles
// No header (title or market status): the content speaks for itself, and
// the box only shows stocks during market hours unless tapped - so the
// whole card height goes to the body.
export default function HomeStockWidget({ variant, quotes, className }: Props) {
  const priced = quotes.filter((q) => q.price != null);
  const first = priced[0];

  return (
    <StatCardShell className={className}>
      {priced.length === 0 ? (
        <p className={styles.hint}>No quotes yet.</p>
      ) : variant === "portfolio" ? (
        <Portfolio quotes={priced} />
      ) : variant === "featured" ? (
        <Featured quote={first} />
      ) : variant === "heat" ? (
        <Heat quotes={priced.slice(0, MAX_HEAT_TILES)} />
      ) : (
        <Tickers quotes={priced.slice(0, MAX_TICKER_TILES)} />
      )}
    </StatCardShell>
  );
}

// The widget's lines are a glance at the day's shape, not a price record -
// so they're averaged before drawing. A bezier `smooth` alone still passes
// through every 5-min sample and keeps each wiggle as a kink (see
// lib/moving-average.ts); averaging is what actually flattens them. Nulls
// (slots not reached yet) stay null, so the line still ends at "now". The
// cost is that the line's tail lags the live price slightly - the price
// text next to it is always exact.
const SMOOTHING_SLOTS = 5; // 25 min
const CURVE_SMOOTHNESS = 0.6;

function Line({ points, color }: { points: (number | null)[]; color: string }) {
  const smoothed = movingAverageNullable(points, SMOOTHING_SLOTS);
  const range = priceRange(smoothed);
  return (
    <Sparkline
      data={smoothed}
      color={color}
      height="100%"
      min={range.min}
      max={range.max}
      smooth={CURVE_SMOOTHNESS}
      showPoints={smoothed.filter((p) => p != null).length < 2}
    />
  );
}

function Tickers({ quotes }: { quotes: StockQuote[] }) {
  return (
    <div className={styles.tickers}>
      {quotes.map((q) => (
        <div key={q.symbol} className={styles.tile}>
          <div className={styles.tileHeader}>
            {q.logo && <Logo src={q.logo} />}
            <span className={styles.symbol}>{q.symbol}</span>
          </div>
          <span className={styles.tilePrice}>{formatPrice(q.price!)}</span>
          {q.changePercent != null && (
            <span className={changeClass(q.changePercent)}>{formatPercentChange(q.changePercent)}</span>
          )}
          <div className={styles.line}>
            <Line points={q.points} color={moveColor(q.changePercent)} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Portfolio({ quotes }: { quotes: StockQuote[] }) {
  const totals = portfolioTotals(quotes);
  if (!totals) {
    return <p className={styles.hint}>Add your positions to STOCK_HOLDINGS in the env file to see your portfolio here.</p>;
  }
  const points = portfolioSeries(quotes);
  return (
    <div className={styles.body}>
      <div className={styles.headline}>
        <NumberUnit value={formatMoney(totals.value, totals.currency)} size={1.2} />
        <span className={changeClass(totals.dayChangePercent)}>
          {formatMoneyChange(totals.dayChange, totals.currency)} ({formatPercentChange(totals.dayChangePercent)}) today
        </span>
      </div>
      <span className={styles.sub}>
        Total{" "}
        <span className={totals.totalChange >= 0 ? styles.up : styles.down}>
          {formatMoneyChange(totals.totalChange, totals.currency)} ({formatPercentChange(totals.totalChangePercent)})
        </span>
      </span>
      <div className={styles.line}>
        <Line points={points} color={moveColor(totals.dayChangePercent)} />
      </div>
    </div>
  );
}

function Featured({ quote }: { quote: StockQuote }) {
  const color = moveColor(quote.changePercent);
  return (
    <div className={styles.body}>
      <div className={styles.headline}>
        {quote.logo && <Logo src={quote.logo} large />}
        <span className={styles.featuredName}>{quote.name}</span>
        <NumberUnit value={formatPrice(quote.price!)} unit={quote.currency} unitRatio={0.45} size={1.1} muted />
        <DiffPill value={quote.changePercent} unit="%" goodDirection={isSmallMove(quote.changePercent) ? "neutral" : "up"} />
      </div>
      <div className={styles.line}>
        <Line points={quote.points} color={color} />
      </div>
    </div>
  );
}

// Heat grid gap, px - set inline so bestColumns' math and the rendered gap
// can't disagree.
const HEAT_GAP_PX = 8;
// Smallest comfortable tile, in rem: the logo stacked over a readable %.
// Tiles can go below it (their contents then rearrange and scale - see the
// container queries in HomeStockWidget.module.sass); it's the yardstick
// bestColumns measures the candidate grids against. In rem, not px, because
// globals.sass scales the root font with the viewport (20px on the 1280x720
// kiosk) and the tile's contents scale with it.
const HEAT_TILE_MIN_REM = { width: 6.5, height: 3 };

function rootFontPx(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
}

// The column count whose tiles have the most room in a width x height box:
// each candidate is scored by how far its tiles clear HEAT_TILE_MIN in
// their *tighter* dimension, so the grid follows the box's shape - one long
// row in a wide, short box; 3x2 when there's height for it; a column when
// it's tall and narrow. Ties keep the fewer columns.
function bestColumns(count: number, width: number, height: number): number {
  const rem = rootFontPx();
  const minWidth = HEAT_TILE_MIN_REM.width * rem;
  const minHeight = HEAT_TILE_MIN_REM.height * rem;
  let best = 1;
  let bestScore = -Infinity;
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const tileWidth = (width - HEAT_GAP_PX * (columns - 1)) / columns;
    const tileHeight = (height - HEAT_GAP_PX * (rows - 1)) / rows;
    const score = Math.min(tileWidth / minWidth, tileHeight / minHeight);
    if (score > bestScore) {
      best = columns;
      bestScore = score;
    }
  }
  return best;
}

// The heat grid's rendered size, kept current by a ResizeObserver - same
// reasoning as CalendarGrid's useCellSize: it reacts to any cause of the
// box changing (the Steps card's height, the weather tile's width, font
// load), not just the ones a CSS trick happens to cover. The grid's size
// comes from the card (its rows are minmax(0, 1fr)), never from the tiles,
// so re-laying the tiles out can't feed back into the measurement.
function useBoxSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

// Tiles tinted by the move (lib/stocks.ts's heatStrength - plain on small
// days, deeper the bigger the move), each just the logo and a big %: the
// Home box is too small for names, prices and lines to read alongside, and
// the tint already says which way everything went.
function Heat({ quotes }: { quotes: StockQuote[] }) {
  const { ref, size } = useBoxSize();
  // Before the first measurement (one frame): the Stocks page grid's rule.
  const columns = size
    ? bestColumns(quotes.length, size.width, size.height)
    : quotes.length <= 4
      ? quotes.length
      : Math.ceil(quotes.length / 2);
  return (
    <div
      ref={ref}
      className={styles.heat}
      style={{ "--columns": columns, gap: HEAT_GAP_PX } as React.CSSProperties}
    >
      {quotes.map((q) => (
        <div
          key={q.symbol}
          className={styles.heatTile}
          style={{ "--move": moveColor(q.changePercent), "--strength": `${heatStrength(q.changePercent)}%` } as React.CSSProperties}
        >
          <div className={styles.heatBody}>
            <HeatIcon quote={q} />
            <span className={styles.heatChange}>
              {/* One decimal: the tint already carries the size of the
                  move, and it leaves the narrow tiles more room. */}
              {q.changePercent != null ? formatPercentChange(q.changePercent, 1) : "—"}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

// The tile's only label: the logo, or the ticker as text when there's no
// logo or it fails to load (FMP 404s tickers it doesn't know) - so a tile
// is never left unidentified.
function HeatIcon({ quote }: { quote: StockQuote }) {
  const [failed, setFailed] = useState(false);
  if (!quote.logo || failed) return <span className={styles.heatSymbol}>{quote.symbol}</span>;
  return (
    <img
      className={styles.heatLogo}
      src={quote.logo}
      alt={quote.symbol}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

function Logo({ src, large = false }: { src: string; large?: boolean }) {
  return (
    <img
      className={large ? `${styles.logo} ${styles.logoLarge}` : styles.logo}
      src={src}
      alt=""
      referrerPolicy="no-referrer"
      onError={(e) => (e.currentTarget.style.display = "none")}
    />
  );
}

function changeClass(pct: number): string {
  return isSmallMove(pct) ? styles.flat : pct >= 0 ? styles.up : styles.down;
}
