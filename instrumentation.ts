// Next.js calls register() once when the server process starts. Used to
// start lib/vitals-history.ts's background sampler at boot - otherwise it
// only began on the first /api/vitals/history request, so the System page's
// charts were missing everything from before anyone first opened it.
export async function register() {
  // Node-only (reads sysfs, uses setInterval) - skip the edge runtime.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./lib/vitals-history");
    // Same reason: the Stocks page's intraday line is built from this
    // sampler's own readings, so it should record from boot.
    await import("./lib/stocks-history");
    // Daily closes for the detail view's long ranges - backfilled once,
    // then topped up daily, so they're ready before the view is opened.
    await import("./lib/stocks-daily");
  }
}
