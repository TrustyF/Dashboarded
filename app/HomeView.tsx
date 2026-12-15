"use client";

import {useEffect, useState} from "react";
import {useCalendar, useLiveStreamCard, useFitbit, useSensorHistory, useStocks, useWeather} from "@/lib/hooks";
import {useHomeStockWidget} from "@/lib/home-stock-widget";
import {useTap} from "@/lib/use-tap";
import HomeStockWidget from "@/components/stocks/HomeStockWidget";
import {netChange, uvCategory, uvIcon} from "@/lib/weather-metrics";
import Clock from "@/components/clock/Clock";
import WeatherSummary from "@/components/weather/WeatherSummary";
import CalendarTimeline from "@/components/calendar/CalendarTimeline";
import CalendarGrid from "@/components/calendar/CalendarGrid";
import StatCard from "@/components/stats/StatCard";
import StatCardShell from "@/components/stats/StatCardShell";
import StepRings from "@/components/stats/StepRings";
import {STAT_COLORS} from "@/lib/stat-colors";
import {formatLiveDuration} from "@/lib/stream";
import {movingAverageNullable} from "@/lib/moving-average";
import styles from "./HomeView.module.sass";

// Smooths out sensor noise without smearing out real swings, at poll.py's
// 10s poll interval.
const SENSOR_SMOOTHING_WINDOW_READINGS = 10;

// Smallest vertical range (°C) the indoor sparkline will show. Auto-scaling
// to the data's own min/max blew sensor noise up to fill the whole chart
// (the history is only ~15 min of readings, which jitter by ±1-2°). No room
// really swings 10° in that window, so in practice this is a fixed-height
// scale that follows the current temperature.
const INDOOR_SPARKLINE_MIN_SPAN_C = 10;

// y-axis bounds covering `values`, widened symmetrically around their
// midpoint to at least `minSpan`. Undefined (-> Sparkline's own auto-scale)
// when there's no data yet.
function minSpanRange(values: (number | null)[], minSpan: number): {min?: number; max?: number} {
    const nums = values.filter((v): v is number => v != null);
    if (nums.length === 0) return {};
    const lo = Math.min(...nums);
    const hi = Math.max(...nums);
    const mid = (lo + hi) / 2;
    const half = Math.max(minSpan, hi - lo) / 2;
    return {min: mid - half, max: mid + half};
}

// Home screen, restyled onto the same stat-tile/shell layout as
// app/weather/WeatherView.tsx instead of the original bespoke clock/weather/calendar
// arrangement.

export default function HomeView() {
    const {data: weather} = useWeather();
    const {data: events} = useCalendar();
    const {data: sensor} = useSensorHistory();
    const {data: fitbit} = useFitbit();
    const liveCard = useLiveStreamCard();

    const smoothIndoorTemp = movingAverageNullable(sensor?.temp ?? [], SENSOR_SMOOTHING_WINDOW_READINGS);
    const smoothIndoorTempLatest = smoothIndoorTemp.at(-1);
    // Averaging readings that are already rounded to 1 decimal can produce a
    // long trailing decimal (e.g. 22.343333) - round back down for display.
    const indoorTempValue = smoothIndoorTempLatest != null ? Math.round(smoothIndoorTempLatest * 10) / 10 : null;
    const indoorSparklineRange = minSpanRange(smoothIndoorTemp, INDOOR_SPARKLINE_MIN_SPAN_C);

    const current = weather?.current;
    const hourly = weather?.hourly;
    const daily = weather?.daily;

    // Same "nearest 4 hours of forecast" window as the weather page's stat
    // cards - see app/weather/WeatherView.tsx for why this isn't a history window.
    const nextFourHours = <T, >(arr: T[] | undefined) => (arr ?? []).slice(0, 5);

    const uvIndex = current?.uv_index != null ? Math.round(current.uv_index) : null;

    // Same "negligible" threshold as WeatherView's daily-chart precipitation
    // line - below this it's float noise, not weather. When nothing's
    // falling now or in the next 4h, the precipitation card is dead space,
    // so show cloud cover instead.
    const upcomingPrecipitation = nextFourHours<number | null>(hourly?.precipitation);
    const hasPrecipitation =
        (current?.precipitation ?? 0) > 0.1 ||
        upcomingPrecipitation.some((v: number | null) => v != null && v > 0.1);

    // daily.* is index-0-is-today, same convention app/weather/WeatherView.tsx's
    // DailyTempChart relies on.
    const todayHigh = daily?.temperature_2m_max?.[0];
    const todayCode = daily?.weather_code?.[0];

    // Steps/Stocks box: Stocks while the US market is open, Steps otherwise.
    // A tap flips it and that choice holds until the market next opens or
    // closes, then the automatic choice takes over again. Never switches to
    // Stocks when there's nothing to show (unconfigured, no quotes yet).
    const {data: stocks} = useStocks();
    const stockWidget = useHomeStockWidget();
    const stocksAvailable = !!stocks?.configured && stocks.quotes.some((q) => q.price != null);
    const marketOpen = stocks?.quotes.some((q) => q.marketOpen) ?? false;
    const [override, setOverride] = useState<{ show: "steps" | "stocks"; marketOpen: boolean } | null>(null);
    // Drop the override at every open/close. The marketOpen comparison below
    // already ignores a stale one in the render before this effect runs -
    // clearing it also stops it reviving when the state flips back tomorrow.
    useEffect(() => setOverride(null), [marketOpen]);
    const automatic = marketOpen ? "stocks" : "steps";
    const showing = !stocksAvailable
        ? "steps"
        : override && override.marketOpen === marketOpen ? override.show : automatic;
    const slotTap = useTap(() => {
        if (stocksAvailable) setOverride({show: showing === "stocks" ? "steps" : "stocks", marketOpen});
    });

    return (
        <div className={styles.wrapper}>
            <div className={styles.statGrid}>

                <StatCardShell className={styles.clockCard}>
                    <Clock size={1}/>
                </StatCardShell>

                <StatCardShell className={styles.weatherCard}>
                    <WeatherSummary
                        size={0.9}
                        temperature={todayHigh != null ? Math.round(todayHigh) : 0}
                        weatherCode={todayCode}
                    />
                </StatCardShell>

                {/* Steps/Stocks share this box (see the slot logic above).
                    Both faces stay rendered in one grid cell - the hidden
                    one invisible, not removed - so the row never jumps on a
                    switch, and the hidden face's chart stays measured at its
                    real size, ready to fade in. The box's height comes from
                    the Steps face only: the stock face is size-contained
                    (.stockFace) and fills whatever that leaves. */}
                <div className={styles.stepsSlot} {...slotTap}>
                    <StatCard
                        className={showing === "steps" ? styles.slotFace : `${styles.slotFace} ${styles.slotHidden}`}
                        label="Steps"
                        value={null}
                        valueSize={1}
                        unit="%"
                        diff={null}
                        color={STAT_COLORS.steps}
                        sparkline={fitbit?.steps?.map((p: { value: number | null }) => p.value) ?? []}
                        goodDirection="up"
                        visual={fitbit?.steps && <StepRings days={fitbit.steps} color={STAT_COLORS.stepsRing}/>}
                    />
                    {stocksAvailable && (
                        <HomeStockWidget
                            className={[styles.slotFace, styles.stockFace, showing === "stocks" ? "" : styles.slotHidden].filter(Boolean).join(" ")}
                            variant={stockWidget}
                            quotes={stocks!.quotes}
                        />
                    )}
                </div>
            </div>

            <div className={styles.footer}>
                <div className={styles.subGrid}>
                    <StatCard
                        label="Temperature"
                        value={current?.temperature_2m != null ? Math.round(current.temperature_2m) : null}
                        valueSize={1.5}
                        unit="°"
                        diff={netChange(nextFourHours(hourly?.temperature_2m))}
                        color={STAT_COLORS.temperature}
                        sparkline={nextFourHours(hourly?.temperature_2m)}
                        goodDirection="neutral"
                    />

                    <StatCard
                        label="Indoor"
                        value={indoorTempValue}
                        valueSize={1.5}
                        unit="°"
                        diff={netChange(smoothIndoorTemp)}
                        color={STAT_COLORS.indoor}
                        sparkline={smoothIndoorTemp}
                        sparklineMin={indoorSparklineRange.min}
                        sparklineMax={indoorSparklineRange.max}
                        goodDirection="neutral"
                    />
                    {/* Bottom row: while anyone is live (see
                        useLiveStreamCard) the live card takes over both
                        columns; otherwise UV Index + precipitation (when
                        any is falling/forecast) or cloud cover. */}
                    {liveCard.show ? (
                        <StatCardShell className={styles.liveCard}>
                            <ul className={styles.liveList}>
                                {liveCard.live.map((c) => {
                                    const meta = formatLiveDuration(c.startedAt, liveCard.now);
                                    return (
                                        <li key={c.key} className={styles.liveItem}>
                                            {c.avatar && (
                                                // Plain <img>, not next/image - remote Kick CDN
                                                // URL, and the kiosk gains nothing from the
                                                // optimizer. Hidden if it fails to load so a
                                                // broken-image glyph never shows on the Pi.
                                                <img
                                                    className={styles.liveAvatar}
                                                    src={c.avatar}
                                                    alt=""
                                                    referrerPolicy="no-referrer"
                                                    onError={(e) => (e.currentTarget.style.display = "none")}
                                                />
                                            )}
                                            <div className={styles.liveText}>
                                                <div className={styles.liveName}>
                                                    <span className={styles.liveNameText}>{c.name}</span>
                                                    {meta && <span className={styles.liveDuration}>{meta}</span>}
                                                </div>
                                                {c.title && <div className={styles.liveTitle}>{c.title}</div>}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        </StatCardShell>
                    ) : (
                        <>
                            <StatCard
                                label="UV Index"
                                value={uvIndex}
                                valueSize={1.5}
                                diffUnit=""
                                diff={netChange(nextFourHours(hourly?.uv_index))}
                                color={STAT_COLORS.uvIndex}
                                sparkline={nextFourHours(hourly?.uv_index)}
                                goodDirection="neutral"
                                icon={uvIcon(uvIndex)}
                                iconAlt={uvCategory(uvIndex)}
                            />
                            {hasPrecipitation ? (
                                <StatCard
                                    label="Precipitation"
                                    value={current?.precipitation ?? null}
                                    valueSize={1.5}
                                    unit="mm"
                                    diff={netChange(upcomingPrecipitation)}
                                    color={STAT_COLORS.precipitation}
                                    sparkline={upcomingPrecipitation}
                                    goodDirection="neutral"
                                />
                            ) : (
                                <StatCard
                                    label="Cloud Cover"
                                    value={current?.cloud_cover != null ? Math.round(current.cloud_cover) : null}
                                    valueSize={1.5}
                                    unit="%"
                                    diff={netChange(nextFourHours(hourly?.cloud_cover))}
                                    color={STAT_COLORS.cloudCover}
                                    sparkline={nextFourHours(hourly?.cloud_cover)}
                                    goodDirection="neutral"
                                />
                            )}
                        </>
                    )}
                </div>

                <StatCardShell label="Calendar" className={styles.calendarShell}>
                    <div className={styles.calendarContent}>
                        <CalendarGrid events={events ?? []}/>
                        <CalendarTimeline events={events ?? []}/>
                    </div>
                </StatCardShell>
            </div>
        </div>
    );
}
