"use client";

import ReactEChartsCore from "echarts-for-react/lib/core";
import {
  EASE_OUT_ANIMATION,
  echarts,
  NO_INTERACTION,
  THEME_NAME,
  useChartMountSettled,
  withEaseOutAnimation,
  withNoInteraction,
} from "@/lib/echarts-setup";
import { formatPrice, priceRange, type DailyClose } from "@/lib/stocks";

type Props = {
  // Oldest first, already cut to the range (lib/stocks.ts closesForRange).
  rows: DailyClose[];
  // Range length in days - picks the axis labelling.
  days: number;
  color: string;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Detail-view chart for the 1M-5Y ranges: one point per trading day, same
// look as StockDetailChart's intraday line. A category axis (not a time
// axis) on purpose - weekends and holidays then take no space, so the line
// has no flat gaps, as on any broker's chart.
//
// Labels go on calendar boundaries rather than ECharts' even spacing, which
// on trading days lands on arbitrary dates: each month's first trading day
// for 6M/1Y, each year's for 5Y, roughly weekly for 1M.
export default function StockHistoryChart({ rows, days, color }: Props) {
  const settled = useChartMountSettled();
  if (!settled) return null;

  const points = rows.map((r) => r.close);
  const range = priceRange(points);
  const byYear = days > 400;
  const byMonth = days > 40;

  // "2026-12-15" -> period key for the boundary test.
  const period = (date: string) => (byYear ? date.slice(0, 4) : byMonth ? date.slice(0, 7) : null);
  const isBoundary = (i: number) => {
    if (i === 0) return false;
    const p = period(rows[i].date);
    return p == null ? i % 5 === 0 : p !== period(rows[i - 1].date);
  };
  const label = (date: string) => {
    const month = MONTHS[Number(date.slice(5, 7)) - 1];
    if (byYear) return date.slice(0, 4);
    // January gets its year, so a 1Y axis says where the year turns.
    if (byMonth) return month === "Jan" ? date.slice(0, 4) : month;
    return `${month} ${Number(date.slice(8, 10))}`;
  };

  return (
    <ReactEChartsCore
      echarts={echarts}
      theme={THEME_NAME}
      style={{ height: "100%", width: "100%" }}
      option={{
        ...NO_INTERACTION,
        ...EASE_OUT_ANIMATION,
        grid: { left: 8, right: 64, top: 16, bottom: 28 },
        xAxis: {
          type: "category",
          boundaryGap: false,
          data: rows.map((r) => r.date),
          axisTick: { show: true, interval: isBoundary, lineStyle: { color: "#23272c" } },
          axisLabel: { interval: isBoundary, formatter: label },
        },
        yAxis: {
          type: "value",
          position: "right",
          scale: range.min == null,
          min: range.min,
          max: range.max,
          splitNumber: 4,
          axisLabel: { formatter: (v: number) => formatPrice(v) },
        },
        series: withEaseOutAnimation(
          withNoInteraction([
            {
              type: "line",
              data: points,
              showSymbol: points.length < 2,
              symbolSize: 6,
              itemStyle: { color },
              // Straight segments: smoothing over hundreds of daily points
              // overshoots the real highs/lows.
              smooth: false,
              lineStyle: { width: 2, color },
              areaStyle: { color, opacity: 0.12 },
            },
          ])
        ),
      }}
    />
  );
}
