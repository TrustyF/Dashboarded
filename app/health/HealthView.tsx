"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { FetchError, useFitbit } from "@/lib/hooks";
import { avgDiff, goalProgressPercent, lastValue } from "@/lib/fitbit-metrics";
import StatCard from "@/components/stats/StatCard";
import StepRings, { STEPS_GOAL } from "@/components/stats/StepRings";
import RangeSelector from "@/components/health/RangeSelector";
import { STAT_COLORS } from "@/lib/stat-colors";
import styles from "./HealthView.module.sass";

// ECharts is a ~650KB chunk - loading it eagerly blocks hydration (and so
// the SWR fetch that clears the "Loading…" state) behind that download+parse
// on top of the page's own JS. Deferring it keeps the shell interactive and
// the data fetch running while the chart chunk loads in the background.
const WeightChart = dynamic(() => import("@/components/charts/WeightChart"), { ssr: false });

// Google Fit/Health Connect style overview: quick-glance stat tiles up top,
// the detailed trend chart underneath.
// Only shown when there's no data at all to fall back on - once anything has
// loaded, a failed refresh just leaves the last good values on screen.
function errorMessage(error: unknown): string {
  const code = error instanceof FetchError ? error.info?.error : undefined;
  if (code === "invalid-credentials") return "Google Health credentials are invalid or expired - re-run the token bootstrap.";
  if (code === "rate-limited") return "Google Health is rate-limiting requests right now - try again in a bit.";
  return "Couldn't reach Google Health right now - retrying.";
}

export default function HealthView() {
  const [days, setDays] = useState(29);
  const { data, error, isLoading } = useFitbit(days);

  return (
    <div className={styles.wrapper}>
      {!data && isLoading ? (
        <p>Loading…</p>
      ) : !data && error ? (
        <p>{errorMessage(error)}</p>
      ) : !data?.weight?.length ? (
        <p>No weight data for this range.</p>
      ) : (
        <>
          <div className={styles.statGrid}>
            <StatCard
              label="Weight"
              value={lastValue(data.weight)}
              unit="kg"
              diff={avgDiff(data.weight)}
              color={STAT_COLORS.weight}
              sparkline={data.weight.map((p: { value: number | null }) => p.value)}
              className={styles.statShrink}
            />
            <StatCard
              label="Body fat"
              value={lastValue(data.fat)}
              unit="%"
              diff={avgDiff(data.fat)}
              color={STAT_COLORS.bodyFat}
              sparkline={data.fat.map((p: { value: number | null }) => p.value)}
              className={styles.statShrink}
            />
            <StatCard
              label="Steps (this week)"
              value={goalProgressPercent(data.steps, STEPS_GOAL)}
              unit="%"
              diff={avgDiff(data.steps)}
              diffUnit=""
              color={STAT_COLORS.steps}
              sparkline={data.steps.map((p: { value: number | null }) => p.value)}
              goodDirection="up"
              visual={<StepRings days={data.steps} color={STAT_COLORS.steps} />}
              className={styles.statGrow}
            />
          </div>

          <div className={styles.trendCard}>
            <div className={styles.trendHeaderRow}>
              <div className={styles.trendHeader}>Weight &amp; body fat trend</div>
              <RangeSelector value={days} onChange={setDays} />
            </div>
            <div className={styles.trendChart}>
              <WeightChart weight={data.weight} fat={data.fat} steps={data.stepsHistory} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
