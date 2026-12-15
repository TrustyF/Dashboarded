"use client";

import { formatPercentChange, formatPrice, moveColor } from "@/lib/stocks";
import StatCardShell from "@/components/stats/StatCardShell";
import { StockLogo, Tappable, TrendLine, type LayoutProps } from "./shared";
import styles from "./Watchlist.module.sass";

// "Watchlist": one row per ticker in a single panel, like a phone's stocks
// app - logo, name, the day's line, price, % chip. Every row puts the same thing
// in the same column, so the eye reads straight down a column (all the
// prices, all the moves) instead of hunting around a grid of cards.
export default function Watchlist({ quotes, onOpen }: LayoutProps) {
  return (
    <StatCardShell className={styles.list}>
      {quotes.map((q) => {
        const color = moveColor(q.changePercent);
        return (
          <Tappable key={q.symbol} className={styles.row} onTap={() => onOpen(q.symbol)}>
            {/* Logo and name share one column, so the logo sits snug against
                its name instead of a full column gap away. */}
            <div className={styles.who}>
              <StockLogo quote={q} size="2.2em" />
              <div className={styles.ident}>
                <span className={styles.name}>{q.name}</span>
                {/* The ticker under the name - skipped when there's no name
                    and the ticker already is the name. */}
                {q.name !== q.symbol && <span className={styles.symbol}>{q.symbol}</span>}
              </div>
            </div>
            <div className={styles.trend}>
              <TrendLine quote={q} />
            </div>
            {q.price != null ? (
              <>
                <span className={styles.price}>
                  {formatPrice(q.price)}
                  <span className={styles.currency}>{q.currency}</span>
                </span>
                {q.changePercent != null ? (
                  <span className={styles.chip} style={{ "--move": color } as React.CSSProperties}>
                    {formatPercentChange(q.changePercent)}
                  </span>
                ) : (
                  <span />
                )}
              </>
            ) : (
              <span className={styles.error}>{q.error ?? "No data"}</span>
            )}
          </Tappable>
        );
      })}
    </StatCardShell>
  );
}
