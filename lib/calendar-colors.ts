import { hslToHex } from "@/lib/color";

// Google Calendar's fixed event color palette, keyed by the `colorId`
// events.list returns for a per-event color override (see
// app/api/calendar/route.ts). Approximated by hand rather than fetched live
// from the Colors API - the palette is effectively static, so hardcoding it
// avoids an extra network dependency.
//
// Google's real values span wildly different saturation/lightness per color
// (e.g. Peacock #039BE5 at 97% saturation next to Grape #9544ab at 43%),
// which reads as inconsistent when used as flat dots/accents here. Only the
// hue of each is kept below; saturation/lightness are shared constants so
// overall intensity is one number to tune instead of eleven hand-picked hex
// values.
const EVENT_SATURATION = 0.90;
const EVENT_LIGHTNESS = 0.5;

// Hue (0-360) per colorId, in Google's naming order.
const EVENT_HUES: Record<string, number> = {
  "1": 230, // Lavender
  "2": 152, // Sage
  "3": 287, // Grape
  "4": 5, // Flamingo
  "5": 44, // Banana
  "6": 14, // Tangerine
  "7": 200, // Peacock
  "9": 231, // Blueberry
  "10": 149, // Basil
  "11": 0, // Tomato
};

export const EVENT_COLORS: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(EVENT_HUES).map(([id, hue]) => [id, hslToHex(hue, EVENT_SATURATION, EVENT_LIGHTNESS)]),
  ),
  // Graphite: a true neutral gray, not a hue - excluded from EVENT_HUES so
  // EVENT_SATURATION doesn't invent a tint for it.
  "8": "#616161",
};

// colorIds eligible for auto-assignment to events with no color of their own.
// Leaves out Graphite (8, reads as "disabled" on the dark theme), Peacock (7,
// reserved for holidays in app/api/calendar/route.ts), and Blueberry (9, a
// 1-degree hue neighbour of Lavender, so it would just look like a duplicate).
const AUTO_COLOR_IDS = ["1", "2", "3", "4", "5", "6", "10", "11"];

// Deterministic "random" colorId for an event, from a hash of a stable key.
// Real randomness would reshuffle every colour on each refresh/poll; hashing
// keeps each event on the same colour for as long as it exists. FNV-1a: tiny,
// and spreads similar Google event ids well enough for an 8-bucket pick.
export function autoColorId(key: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return AUTO_COLOR_IDS[(hash >>> 0) % AUTO_COLOR_IDS.length];
}
