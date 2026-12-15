"use client";

import { createLocalSetting } from "./local-setting";

// Which layout the Stocks page uses - three calmer passes over the original
// card grid, picked on the Settings page while they're compared on the real
// screen (see app/stocks/layouts/). Stored in the kiosk browser (see
// lib/local-setting.ts).

export const STOCKS_LAYOUTS = ["calm", "watchlist", "tiles"] as const;
export type StocksLayout = (typeof STOCKS_LAYOUTS)[number];

export const STOCKS_LAYOUT_LABELS: Record<StocksLayout, string> = {
  calm: "Calm cards",
  watchlist: "Watchlist",
  tiles: "Heat tiles",
};

const setting = createLocalSetting<StocksLayout>("stocks-layout", STOCKS_LAYOUTS, "calm");

export const useStocksLayout = setting.useValue;
export const cycleStocksLayout = setting.cycle;
