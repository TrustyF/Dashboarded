"use client";

import { createLocalSetting } from "./local-setting";

// Which design Home's Steps/Stocks box uses for its stock side - picked on
// the Settings page while the three are being compared on the real screen.
// Stored in the kiosk browser (see lib/local-setting.ts).

export const HOME_STOCK_WIDGETS = ["tickers", "portfolio", "featured"] as const;
export type HomeStockWidget = (typeof HOME_STOCK_WIDGETS)[number];

export const HOME_STOCK_WIDGET_LABELS: Record<HomeStockWidget, string> = {
  tickers: "Mini tickers",
  portfolio: "Portfolio",
  featured: "Featured ticker",
};

const setting = createLocalSetting<HomeStockWidget>("home-stock-widget", HOME_STOCK_WIDGETS, "tickers");

export const useHomeStockWidget = setting.useValue;
export const setHomeStockWidget = setting.set;
export const cycleHomeStockWidget = setting.cycle;
