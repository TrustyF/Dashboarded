"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { createPortal } from "react-dom";
import {
  CHART_RANGES,
  closesForRange,
  formatMoney,
  formatMoneyChange,
  formatPercentChange,
  formatPrice,
  isSmallMove,
  marketStatusLabel,
  moveColor,
  rangeChangePercent,
  type StockQuote,
} from "@/lib/stocks";
import { useStockHistory } from "@/lib/hooks";
import RangeSelector from "@/components/health/RangeSelector";
import DiffPill from "@/components/stats/DiffPill";
import NumberUnit from "@/components/common/NumberUnit";
import styles from "./StockDetail.module.sass";

// ECharts is client-only - see components/stats/StatCard.tsx.
const StockDetailChart = dynamic(() => import("@/components/charts/StockDetailChart"), { ssr: false });
const StockHistoryChart = dynamic(() => import("@/components/charts/StockHistoryChart"), { ssr: false });

type Props = {
  quote: StockQuote;
  onClose: () => void;
};

// Full-screen detail for one ticker, opened by tapping its card: the day's
// line at full size with axes (or, from the range chips, up to 5 years of
// daily closes - lib/stocks-daily.ts), the session stats the card has no room for
// (open/high/low/previous close), and the position breakdown when the
// ticker is in STOCK_HOLDINGS. Tap the backdrop or ✕ to close; StocksView
// also closes it whenever the Stocks page stops being the active view.
//
// Portaled to document.body: ViewHost/PageTransition wrap each view in
// containers that may carry a transform, which would make position:fixed
// relative to that container instead of the screen.
export default function StockDetail({ quote, onClose }: Props) {
  const [days, setDays] = useState(1);
  const intraday = days === 1;
  // Fetched on first switch to a long range, then cached by SWR for the
  // other ranges (they're all cut from the same 5 years).
  const { data: history, isLoading } = useStockHistory(intraday ? null : quote.symbol);
  const rows = history ? closesForRange(history.closes, days, quote) : [];
  const rangeChange = intraday ? null : rangeChangePercent(rows);
  const rangeLabel = CHART_RANGES.find((r) => r.days === days)?.label;
  // The line's color follows what it shows: today's move on 1D, the move
  // over the whole range otherwise.
  const color = moveColor(intraday ? quote.changePercent : rangeChange);
  const h = quote.holding;
  const signClass = (n: number) => (n >= 0 ? styles.good : styles.bad);

  return createPortal(
    <div className={styles.backdrop} onClick={onClose}>
      <div className={styles.panel} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          {quote.logo && (
            <img
              className={styles.logo}
              src={quote.logo}
              alt=""
              referrerPolicy="no-referrer"
              onError={(e) => (e.currentTarget.style.display = "none")}
            />
          )}
          <div className={styles.title}>
            <span className={styles.name}>{quote.name}</span>
            <span className={styles.meta}>
              {quote.symbol} · {marketStatusLabel(quote)}
            </span>
          </div>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            <i className="bi bi-x-lg" />
          </button>
        </div>

        {quote.price != null && (
          <div className={styles.priceRow}>
            <NumberUnit value={formatPrice(quote.price)} unit={quote.currency} size={1.6} unitRatio={0.4} muted />
            <DiffPill
              value={quote.changePercent}
              unit="%"
              goodDirection={isSmallMove(quote.changePercent) ? "neutral" : "up"}
            />
            {quote.change != null && (
              <span className={styles.changeAbs}>
                {quote.change >= 0 ? "+" : "−"}
                {formatPrice(Math.abs(quote.change))} today
              </span>
            )}
            {rangeChange != null && (
              <span className={styles.changeAbs}>
                · {formatPercentChange(rangeChange)} over {rangeLabel}
              </span>
            )}
            <div className={styles.ranges}>
              <RangeSelector value={days} onChange={setDays} ranges={CHART_RANGES} />
            </div>
          </div>
        )}

        <div className={styles.chart}>
          {intraday ? (
            <StockDetailChart points={quote.points} color={color} />
          ) : rows.length >= 2 ? (
            // Keyed by range so switching replays the entrance animation
            // instead of morphing one line's points into another's.
            <StockHistoryChart key={days} rows={rows} days={days} color={color} />
          ) : (
            <div className={styles.chartEmpty}>
              {isLoading ? "Loading history…" : "No history yet - it's fetched in the background at startup."}
            </div>
          )}
        </div>

        <div className={styles.stats}>
          <Stat label="Open" value={quote.open} />
          <Stat label="High" value={quote.high} />
          <Stat label="Low" value={quote.low} />
          <Stat label="Prev close" value={quote.previousClose} />
        </div>

        {h && (
          <div className={styles.stats}>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Position</span>
              <span>
                {h.shares} × {formatPrice(h.avgCost)}
              </span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Value</span>
              <span>{formatMoney(h.value, quote.currency ?? "USD")}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Today</span>
              <span className={signClass(h.dayChange)}>{formatMoneyChange(h.dayChange, quote.currency ?? "USD")}</span>
            </div>
            <div className={styles.stat}>
              <span className={styles.statLabel}>Total</span>
              <span className={signClass(h.totalChange)}>
                {formatMoneyChange(h.totalChange, quote.currency ?? "USD")} ({formatPercentChange(h.totalChangePercent)})
              </span>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

function Stat({ label, value }: { label: string; value: number | null }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statLabel}>{label}</span>
      <span>{value != null ? formatPrice(value) : "—"}</span>
    </div>
  );
}
