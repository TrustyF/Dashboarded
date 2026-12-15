"use client";

import { formatPercentChange, formatPrice, isSmallMove, moveColor } from "@/lib/stocks";
import { columnsFor, StockLogo, Tappable, type LayoutProps } from "./shared";
import styles from "./HeatTiles.module.sass";

// "Heat tiles": no charts at all. Each tile is tinted by its move - deeper
// the bigger the move, plain on small days - with the % large enough to read
// from across the room; the price is secondary. Answers "how's the market
// doing?" at a glance; the detail view (tap) has the line.

// Tint strength (% of the move's color mixed into the card background):
// starts at MIN once a move clears the small-move threshold, reaching MAX
// at a FULL_AT% move - a 3% day is a big day for an index fund.
const TINT_MIN = 14;
const TINT_MAX = 38;
const FULL_AT = 3;

function tintStrength(changePercent: number | null): number {
  if (isSmallMove(changePercent)) return 0;
  const t = Math.min(Math.abs(changePercent ?? 0) / FULL_AT, 1);
  return Math.round(TINT_MIN + t * (TINT_MAX - TINT_MIN));
}

export default function HeatTiles({ quotes, onOpen }: LayoutProps) {
  return (
    <div className={styles.grid} style={{ "--columns": columnsFor(quotes.length) } as React.CSSProperties}>
      {quotes.map((q) => (
        <Tappable
          key={q.symbol}
          className={styles.tile}
          onTap={() => onOpen(q.symbol)}
          style={
            { "--move": moveColor(q.changePercent), "--strength": `${tintStrength(q.changePercent)}%` } as React.CSSProperties
          }
        >
          <div className={styles.header}>
            <StockLogo quote={q} size="1.8em" />
            <span className={styles.name}>{q.name}</span>
          </div>
          {q.price != null ? (
            <div className={styles.figures}>
              <span className={styles.change}>
                {q.changePercent != null ? formatPercentChange(q.changePercent) : "—"}
              </span>
              <span className={styles.price}>
                {formatPrice(q.price)} <span className={styles.currency}>{q.currency}</span>
              </span>
            </div>
          ) : (
            <p className={styles.error}>{q.error ?? "No data"}</p>
          )}
        </Tappable>
      ))}
    </div>
  );
}
