"use client";

import { useEffect, useState } from "react";
import { useStocks } from "@/lib/hooks";
import { useActiveView } from "@/lib/active-view";
import { useStocksLayout, type StocksLayout } from "@/lib/stocks-layout";
import {
  formatMoney,
  formatMoneyChange,
  formatPercentChange,
  portfolioTotals,
  type PortfolioTotals,
  type StockQuote,
} from "@/lib/stocks";
import CalmGrid from "./layouts/CalmGrid";
import Watchlist from "./layouts/Watchlist";
import HeatTiles from "./layouts/HeatTiles";
import type { LayoutProps } from "./layouts/shared";
import StockDetail from "./StockDetail";
import styles from "./StocksView.module.sass";

// One entry per ticker in STOCK_SYMBOLS, in whichever of three layouts is
// picked on the Settings page (lib/stocks-layout.ts, app/stocks/layouts/) -
// all three tap through to the same detail view. What's the same for every
// ticker (market open/closed) and what's about all of them (the portfolio)
// is said once, in the header line above, instead of on every card.

const STOCKS_HREF = "/stocks";

const LAYOUTS: Record<StocksLayout, React.ComponentType<LayoutProps>> = {
  calm: CalmGrid,
  watchlist: Watchlist,
  tiles: HeatTiles,
};

// Quiet one-line header: market state left, portfolio totals right (only
// when STOCK_HOLDINGS has a ticker that's on the page).
function StocksHeader({ quotes, totals }: { quotes: StockQuote[]; totals: PortfolioTotals | null }) {
  // US and TSX share session hours, so they're open together except on one
  // exchange's holiday - "open" if any ticker is trading.
  const open = quotes.some((q) => q.marketOpen);
  const fixture = quotes.some((q) => q.fixture);
  const cls = (n: number) => (n >= 0 ? styles.good : styles.bad);
  return (
    <div className={styles.header}>
      <span className={styles.market}>
        <span className={open ? `${styles.dot} ${styles.dotOpen}` : styles.dot} />
        {open ? "Markets open" : "Markets closed"}
        {/* Dev only (STOCKS_FIXTURE=1) - fake numbers are never mistaken
            for real ones while testing. */}
        {fixture && <span className={styles.fixture}>Fixture data</span>}
      </span>
      {totals && (
        <div className={styles.totals}>
          <span className={styles.stat}>
            <span className={styles.label}>Portfolio</span>
            <span className={styles.value}>{formatMoney(totals.value, totals.currency)}</span>
          </span>
          <span className={styles.stat}>
            <span className={styles.label}>Today</span>
            <span className={cls(totals.dayChange)}>
              {formatMoneyChange(totals.dayChange, totals.currency)} ({formatPercentChange(totals.dayChangePercent)})
            </span>
          </span>
          <span className={styles.stat}>
            <span className={styles.label}>Total</span>
            <span className={cls(totals.totalChange)}>
              {formatMoneyChange(totals.totalChange, totals.currency)} ({formatPercentChange(totals.totalChangePercent)})
            </span>
          </span>
        </div>
      )}
    </div>
  );
}

export default function StocksView() {
  const { data, error, isLoading } = useStocks();
  const { activeHref } = useActiveView();
  const Layout = LAYOUTS[useStocksLayout()];
  // By symbol, not a quote snapshot, so the open detail keeps updating
  // with each poll.
  const [selected, setSelected] = useState<string | null>(null);
  const selectedQuote = data?.quotes.find((q) => q.symbol === selected) ?? null;

  // The detail is portaled outside this view's container, so hiding the view
  // wouldn't hide it - close it whenever Stocks stops being the active view
  // (swipe/nav to another page, or the idle return to Home).
  useEffect(() => {
    if (activeHref !== STOCKS_HREF) setSelected(null);
  }, [activeHref]);

  let content: React.ReactNode;
  if (isLoading && !data) {
    content = <p className={styles.message}>Loading quotes…</p>;
  } else if (!data) {
    content = <p className={styles.message}>Couldn&apos;t load quotes{error ? ` (${error.message})` : ""}.</p>;
  } else if (!data.configured) {
    content = <p className={styles.message}>{data.hint ?? "Stocks aren't configured."}</p>;
  } else {
    content = (
      <>
        <StocksHeader quotes={data.quotes} totals={portfolioTotals(data.quotes)} />
        <Layout quotes={data.quotes} onOpen={setSelected} />
      </>
    );
  }

  return (
    <div className={styles.wrapper}>
      {content}
      {selectedQuote && <StockDetail quote={selectedQuote} onClose={() => setSelected(null)} />}
    </div>
  );
}
