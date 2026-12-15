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
import { formatPrice, priceRange, slotTime } from "@/lib/stocks";

type Props = {
  // The session's 5-min slots (lib/stocks.ts) - null = no sample.
  points: (number | null)[];
  color: string;
};

// Full-size intraday chart for the Stocks detail view: same series as the
// card's sparkline, plus the axes the sparkline leaves out - session time
// along the bottom (New York market hours, hourly ticks) and price on the
// right, where the eye lands after reading the line left-to-right.
export default function StockDetailChart({ points, color }: Props) {
  // Mount once layout has settled - see lib/echarts-setup.ts.
  const settled = useChartMountSettled();
  if (!settled) return null;

  const range = priceRange(points);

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
          data: points.map((_, i) => slotTime(i)),
          // Hourly ticks/labels: slot i is 9:30 + 5i min, on the hour when
          // (30 + 5i) is a multiple of 60.
          axisTick: { show: true, interval: (i: number) => (30 + i * 5) % 60 === 0, lineStyle: { color: "#23272c" } },
          axisLabel: { interval: (i: number) => (30 + i * 5) % 60 === 0 },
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
              showSymbol: points.filter((p) => p != null).length < 2,
              symbolSize: 6,
              itemStyle: { color },
              smooth: 0.2,
              connectNulls: true,
              lineStyle: { width: 2.5, color },
              areaStyle: { color, opacity: 0.12 },
            },
          ])
        ),
      }}
    />
  );
}
