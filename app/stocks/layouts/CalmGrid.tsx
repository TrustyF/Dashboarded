"use client";

import { formatPercentChange, formatPrice, moveColor } from "@/lib/stocks";
import StatCardShell from "@/components/stats/StatCardShell";
import NumberUnit from "@/components/common/NumberUnit";
import { columnsFor, StockLogo, Tappable, TrendLine, type LayoutProps } from "./shared";
import styles from "./CalmGrid.module.sass";

// "Calm cards": the original grid, cut down to the three things a glance is
// for - which stock, where it is, which way it went - plus the day's line.
// Market status, absolute change and the position line are gone (the
// page header and the detail view carry those), and the % is plain colored
// text instead of a pill, so each card has one strong number instead of
// four competing ones.
export default function CalmGrid({ quotes, onOpen }: LayoutProps) {
  return (
    <div className={styles.grid} style={{ "--columns": columnsFor(quotes.length) } as React.CSSProperties}>
      {quotes.map((q) => (
        <Tappable key={q.symbol} className={styles.cell} onTap={() => onOpen(q.symbol)}>
          <StatCardShell className={styles.card}>
            <div className={styles.header}>
              <StockLogo quote={q} size="1.6em" />
              <span className={styles.name}>{q.name}</span>
            </div>
            {q.price != null ? (
              <div className={styles.figures}>
                <NumberUnit value={formatPrice(q.price)} unit={q.currency} unitRatio={0.4} muted />
                {q.changePercent != null && (
                  <span className={styles.change} style={{ color: moveColor(q.changePercent) }}>
                    {formatPercentChange(q.changePercent)}
                  </span>
                )}
              </div>
            ) : (
              <p className={styles.error}>{q.error ?? "No data"}</p>
            )}
            <div className={styles.trend}>
              <TrendLine quote={q} />
            </div>
          </StatCardShell>
        </Tappable>
      ))}
    </div>
  );
}
