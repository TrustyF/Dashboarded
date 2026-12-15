"use client";

import { useState } from "react";
import { useBrightness } from "@/lib/hooks";
import { HOME_STOCK_WIDGET_LABELS, cycleHomeStockWidget, useHomeStockWidget } from "@/lib/home-stock-widget";
import { STOCKS_LAYOUT_LABELS, cycleStocksLayout, useStocksLayout } from "@/lib/stocks-layout";
import styles from "./SettingsView.module.sass";

// Kiosk-local settings - screen brightness (via the brightnessctl-backed
// /api/settings/brightness route) and display preferences stored in the
// kiosk browser (lib/local-setting.ts). Structured as a list of setting
// rows so more can be added later without reshaping the page.

export default function SettingsView() {
  const { data, mutate } = useBrightness();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const stockWidget = useHomeStockWidget();
  const stocksLayout = useStocksLayout();

  async function cycleBrightness() {
    setPending(true);
    setError(false);
    try {
      const res = await fetch("/api/settings/brightness", { method: "POST" });
      if (!res.ok) throw new Error();
      // The POST answers with the new level - use it directly instead of
      // a second round trip to re-read it.
      await mutate(await res.json(), { revalidate: false });
    } catch {
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.wrapper}>
      <h1 className={styles.title}>Settings</h1>

      <div className={styles.row}>
        <i className={`bi bi-brightness-high ${styles.rowIcon}`} />
        <div className={styles.rowLabel}>Screen brightness</div>
        <button className={styles.rowAction} onClick={cycleBrightness} disabled={pending}>
          {data?.brightness != null ? `${data.brightness}%` : "—"}
        </button>
      </div>
      {error && <p className={styles.error}>Couldn&apos;t change brightness - is brightnessctl available?</p>}

      {/* Which design Home's Steps/Stocks box uses for stocks - tap to
          cycle while comparing them on the real screen. */}
      <div className={styles.row}>
        <i className={`bi bi-graph-up-arrow ${styles.rowIcon}`} />
        <div className={styles.rowLabel}>Home stock widget</div>
        <button className={styles.rowAction} onClick={cycleHomeStockWidget}>
          {HOME_STOCK_WIDGET_LABELS[stockWidget]}
        </button>
      </div>

      {/* Same idea for the Stocks page itself (app/stocks/layouts/). */}
      <div className={styles.row}>
        <i className={`bi bi-layout-wtf ${styles.rowIcon}`} />
        <div className={styles.rowLabel}>Stocks page layout</div>
        <button className={styles.rowAction} onClick={cycleStocksLayout}>
          {STOCKS_LAYOUT_LABELS[stocksLayout]}
        </button>
      </div>
    </div>
  );
}
