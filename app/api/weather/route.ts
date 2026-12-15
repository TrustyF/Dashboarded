import { NextResponse } from "next/server";
import { cachedFetch, fetchJson } from "@/lib/api-cache";

// Ported from dashboard_server/flask_blueprints/weather_bp.py.
// Flask used @cache.cached(timeout=1800) via flask_caching; cachedFetch gives
// the same "shared, time-boxed cache" behavior without an extra dependency.

const LAT = process.env.WEATHER_LAT ?? "49.2497";
const LON = process.env.WEATHER_LON ?? "-123.1193";
const REVALIDATE_SECONDS = 10 * 60; // 10 mins
// Days of forecast shown in the daily chart (Open-Meteo caps this at 16).
const FORECAST_DAYS = 4;

type HourlyBlock = { time?: string[]; precipitation?: number[]; temperature_2m?: number[] };

type DailyBlock = {
  time: string[];
  temperature_2m_min: number[];
  temperature_2m_max: number[];
  temperature_2m?: number[];
  precipitation_sum?: number[];
  precipitation_hourly?: number[];
  precipitation_hourly_times?: string[];
  temperature_hourly?: number[];
  [key: string]: unknown;
};

type Forecast = { current: unknown; hourly: unknown; daily: DailyBlock };

const forecastUrl =
  `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&timezone=auto&forecast_days=${FORECAST_DAYS}` +
  `&current=temperature_2m,apparent_temperature,precipitation,rain,showers,snowfall,weather_code,cloud_cover,uv_index` +
  `&hourly=temperature_2m,apparent_temperature,precipitation_probability,weather_code,cloud_cover,` +
  `sunshine_duration,precipitation,uv_index,shortwave_radiation&forecast_hours=12` +
  `&daily=weather_code,precipitation_sum,temperature_2m_max,temperature_2m_min,precipitation_probability_mean,` +
  `uv_index_max,sunset,sunrise,shortwave_radiation_sum,sunshine_duration,daylight_duration`;

// Separate request (rather than widening the main `hourly` block's
// forecast_hours=12 window) so the daily chart's hour-by-hour rain bands
// and temp line can cover the full forecast without inflating every other
// hourly series the rest of the app only ever reads the next 12h of.
const weekPrecipUrl =
  `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&timezone=auto` +
  `&forecast_days=${FORECAST_DAYS}&hourly=precipitation,temperature_2m`;

export async function GET() {
  try {
    const [forecast, weekPrecip] = await Promise.all([
      cachedFetch("weather:forecast", REVALIDATE_SECONDS, () => fetchJson<Forecast>(forecastUrl)),
      cachedFetch("weather:week-precip", REVALIDATE_SECONDS, () => fetchJson<{ hourly?: HourlyBlock }>(weekPrecipUrl)),
    ]);

    // Copy rather than mutate: `forecast` is the cached object itself, so
    // writing derived fields into it would persist them across requests.
    const daily: DailyBlock = {
      ...forecast.daily,
      temperature_2m: forecast.daily.temperature_2m_min.map((min, i) => (min + forecast.daily.temperature_2m_max[i]) / 2),
      precipitation_hourly: weekPrecip.hourly?.precipitation,
      precipitation_hourly_times: weekPrecip.hourly?.time,
      temperature_hourly: weekPrecip.hourly?.temperature_2m,
    };

    return NextResponse.json({ current: forecast.current, hourly: forecast.hourly, daily });
  } catch (err) {
    console.error("[weather] upstream failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "upstream-error" }, { status: 502 });
  }
}
