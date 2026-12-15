import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { cachedFetch, fetchJson } from "@/lib/api-cache";
import { autoColorId } from "@/lib/calendar-colors";

// Ported from dashboard_server/flask_blueprints/calendar_bp.py.
//
// IMPORTANT: the original Flask code had a live Google OAuth client_id/secret
// hardcoded in source. Those now come from GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET
// env vars instead - see .env.example. Rotate the old credentials if this repo
// was ever pushed anywhere with them inline.

const TOKEN_PATH = process.env.GOOGLE_TOKEN_PATH ?? "/data/tokens/google_refresh_token.json";
const REVALIDATE_SECONDS = 3600; // 1 hour
// Google access tokens live 3600s - refresh a comfortable margin before that.
const TOKEN_TTL_SECONDS = 50 * 60;
const FUTURE_WINDOW_MS = 50 * 86400000;

// Extra (non-primary) calendars to merge in, each tagged with its own color.
const SHARED_CALENDAR_IDS = (process.env.GOOGLE_SHARED_CALENDAR_IDS ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);
const HOLIDAY_CALENDAR_ID = process.env.GOOGLE_HOLIDAY_CALENDAR_ID ?? "en.canadian#holiday@group.v.calendar.google.com";
// Fixed colorId for holidays (Peacock) - excluded from auto-assignment in
// lib/calendar-colors.ts so nothing else ever shares it.
const HOLIDAY_COLOR_ID = "7";

type EventTime = { dateTime?: string; date?: string };

type CalendarEvent = {
  id: string;
  created: string;
  start: EventTime;
  end?: EventTime;
  summary: string;
  recurringEventId?: string;
  colorId?: string | number;
  // Set by us (not Google) for events from non-primary calendars - see GET.
  calendarColor?: string;
};

// Cached and deduplicated like any upstream call, so a burst of requests
// shares one refresh, and requests served entirely from cache never need a
// token at all (every caller fetches it lazily, inside its own fetcher).
// staleSeconds: 0 - an expired access token is useless as a fallback.
function getAccessToken(): Promise<string> {
  return cachedFetch(
    "calendar:token",
    TOKEN_TTL_SECONDS,
    async () => {
      const { refresh_token } = JSON.parse(await readFile(TOKEN_PATH, "utf-8"));
      const json = await fetchJson<{ access_token: string }>("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: process.env.GOOGLE_CLIENT_ID ?? "",
          client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
          refresh_token,
          grant_type: "refresh_token",
        }),
      });
      return json.access_token;
    },
    { staleSeconds: 0 }
  );
}

function eventsUrl(calendarId: string) {
  return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
}

async function getEvents(calendarId: string, params: Record<string, string>): Promise<CalendarEvent[]> {
  // Keyed on calendar + limit, not the full query - timeMin/timeMax are
  // millisecond-precision "now" timestamps that differ on every call, which
  // would otherwise bust the cache every single request.
  return cachedFetch(`calendar:events:${calendarId}:${params.maxResults}`, REVALIDATE_SECONDS, async () => {
    const query = new URLSearchParams(params);
    const json = await fetchJson<{ items?: CalendarEvent[] }>(`${eventsUrl(calendarId)}?${query}`, {
      headers: { Authorization: `Bearer ${await getAccessToken()}` },
    });
    return json.items ?? [];
  });
}

// Events only carry a `colorId` when the user overrides an individual
// event's color - most events instead just inherit their calendar's own
// color, which the events.list response doesn't include at all. Without
// this, every event without a per-event override rendered as a flat grey
// "no color" placeholder instead of the color it actually shows as in
// Google Calendar's UI. A failure here only costs the color, not the events.
async function getCalendarColor(calendarId: string): Promise<string | undefined> {
  try {
    return await cachedFetch(`calendar:color:${calendarId}`, REVALIDATE_SECONDS, async () => {
      const json = await fetchJson<{ backgroundColor?: string }>(
        `https://www.googleapis.com/calendar/v3/users/me/calendarList/${encodeURIComponent(calendarId)}`,
        { headers: { Authorization: `Bearer ${await getAccessToken()}` } }
      );
      return json.backgroundColor;
    });
  } catch (err) {
    console.warn(`[calendar] color lookup failed for ${calendarId}:`, err instanceof Error ? err.message : err);
    return undefined;
  }
}

// Timed events convert to a real UTC instant. All-day events only have a
// bare calendar date ("2026-08-22") with no timezone - running that through
// `new Date(...).toISOString()` parses it as UTC midnight, which rolls back
// to the previous day once the frontend re-zeroes it in local time for any
// timezone behind UTC. Appending a bare time (no "Z"/offset) makes the Date
// constructor parse it as local midnight instead, matching what the
// frontend expects. (An all-day event's end date is exclusive - local
// midnight of the day after - which is exactly the instant it stops being
// "today".)
function toClientDate(t: EventTime | undefined): string | null {
  if (t?.dateTime) return new Date(t.dateTime).toISOString();
  if (t?.date) return `${t.date}T00:00:00`;
  return null;
}

export async function GET(req: NextRequest) {
  const limit = String(Number(req.nextUrl.searchParams.get("limit") ?? 20) || 20);
  const now = new Date();
  const timeMin = now.toISOString();
  const timeMax = new Date(now.getTime() + FUTURE_WINDOW_MS).toISOString();
  const listParams = { maxResults: limit, singleEvents: "true", timeMin, timeMax, orderBy: "startTime" };

  let events: CalendarEvent[];
  let primaryColor: string | undefined;
  try {
    // Every lookup is independent - fetch them all at once rather than one
    // after another (five-plus serial round trips on a cold cache).
    const [primary, holidays, shared, colorOfPrimary] = await Promise.all([
      getEvents("primary", listParams),
      getEvents(HOLIDAY_CALENDAR_ID, { maxResults: limit, timeMin, timeMax }),
      Promise.all(
        SHARED_CALENDAR_IDS.map(async (id) => {
          const [items, color] = await Promise.all([getEvents(id, listParams), getCalendarColor(id)]);
          // Tagged with the shared calendar's own color up front - the
          // fallback in `formatted` below only knows the primary's.
          return items.map((e) => ({ ...e, calendarColor: color }));
        })
      ),
      getCalendarColor("primary"),
    ]);
    primaryColor = colorOfPrimary;
    events = [...primary, ...holidays.map((e) => ({ ...e, colorId: HOLIDAY_COLOR_ID })), ...shared.flat()];
  } catch (err) {
    console.error("[calendar] upstream failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "upstream-error" }, { status: 502 });
  }

  events.sort((a, b) => (a.start.dateTime ?? a.start.date ?? "").localeCompare(b.start.dateTime ?? b.start.date ?? ""));

  const seenRecurring = new Set<string>();
  const formatted = [];

  for (const e of events) {
    const isRecurring = Boolean(e.recurringEventId);

    if (isRecurring) {
      if (seenRecurring.has(e.recurringEventId!)) continue;
      seenRecurring.add(e.recurringEventId!);
    }

    formatted.push({
      id: e.id,
      created: e.created,
      date: toClientDate(e.start)!,
      // When the event stops being current - lets the client drop events
      // that have already finished instead of showing them as "Now" until
      // the next (hourly) refetch.
      end: toClientDate(e.end),
      // No dateTime means Google only gave us a calendar date (an all-day
      // event) - there's no real clock time to show for these.
      allDay: !e.start.dateTime,
      name: e.summary,
      recurring: isRecurring,
      // Events left on their calendar's default color all render identically,
      // so each gets a stable auto-picked palette color instead (keyed on the
      // series id for recurring events, so the color doesn't change when the
      // next instance becomes the first one shown). Explicit per-event colors
      // and holidays' hardcoded colorId win.
      colorId: e.colorId ?? autoColorId(e.recurringEventId ?? e.id),
      // Holiday events already carry their own hardcoded colorId (see above)
      // and take priority over this on the frontend - only events without an
      // override fall back to it. Shared events carry their own calendar's
      // color; everything else falls back to the primary calendar's.
      calendarColor: e.calendarColor ?? primaryColor,
    });
  }

  return NextResponse.json(formatted);
}
