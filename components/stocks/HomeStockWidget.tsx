"use client";

import dynamic from "next/dynamic";
import type { HomeStockWidget as Variant } from "@/lib/home-stock-widget";
import {
  formatMoney,
  formatMoneyChange,
  formatPercentChange,
  formatPrice,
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

type Props = {
  variant: Variant;
  quotes: StockQuote[];
  className?: string;
};

// The stock side of Home's Steps/Stocks box (see HomeView). Three designs,
// picked on the Settings page while they're compared on the real screen:
// - tickers:   a row of mini tiles, one per ticker (compact Stocks page)
// - portfolio: total value + today's gain/loss, with the combined line
// - featured:  the first ticker in STOCK_SYMBOLS, larger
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
