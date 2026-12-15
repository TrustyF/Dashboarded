import { NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

// Ported from dashboard_server/flask_blueprints/settings_bp.py's ToggleBrightness.
//
// GET reads the current level, POST steps it to the next preset. The level
// is read back from the hardware (`brightnessctl -m`) every time rather than
// tracked in memory - the in-memory version assumed 100% at startup and
// silently disagreed with the real screen after any container restart.
//
// brightnessctl isn't available off-Pi in dev, and may fail on-Pi if the
// container can't write /sys/class/backlight - both report 503 rather than
// crashing the route.

const execFileAsync = promisify(execFile);
const BRIGHTNESS_STEPS = [5, 30, 50, 100];

// `brightnessctl -m` prints one machine-readable line:
// "<device>,<class>,<current>,<percent>%,<max>".
async function readBrightness(): Promise<number> {
  const { stdout } = await execFileAsync("brightnessctl", ["-m"]);
  const percent = Number(stdout.trim().split(",")[3]?.replace("%", ""));
  if (!Number.isFinite(percent)) throw new Error(`unexpected brightnessctl output: ${stdout}`);
  return percent;
}

// Next preset strictly above the current level, wrapping to the dimmest -
// works from whatever the screen is actually at, even a value that isn't
// one of the presets (e.g. set by hand over SSH).
function nextStep(current: number): number {
  return BRIGHTNESS_STEPS.find((step) => step > current) ?? BRIGHTNESS_STEPS[0];
}

function unavailable(err: unknown) {
  return NextResponse.json({ error: "brightnessctl unavailable", detail: String(err) }, { status: 503 });
}

export async function GET() {
  try {
    return NextResponse.json({ brightness: await readBrightness() });
  } catch (err) {
    return unavailable(err);
  }
}

export async function POST() {
  try {
    const target = nextStep(await readBrightness());
    await execFileAsync("brightnessctl", ["set", `${target}%`]);
    return NextResponse.json({ brightness: target });
  } catch (err) {
    return unavailable(err);
  }
}
