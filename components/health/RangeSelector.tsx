import styles from "./RangeSelector.module.sass";

// Health page's ranges - the default. Other pages pass their own (the
// Stocks detail view: lib/stocks.ts CHART_RANGES).
const RANGES: readonly { label: string; days: number }[] = [
  { label: "7D", days: 7 },
  { label: "30D", days: 29 },
  { label: "90D", days: 90 },
  { label: "1Y", days: 365 },
];

type Props = {
  value: number;
  onChange: (days: number) => void;
  ranges?: readonly { label: string; days: number }[];
};

export default function RangeSelector({ value, onChange, ranges = RANGES }: Props) {
  return (
    <div className={styles.wrapper}>
      {ranges.map((r) => (
        <button
          key={r.days}
          className={`${styles.chip} ${value === r.days ? styles.active : ""}`}
          onClick={() => onChange(r.days)}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}
