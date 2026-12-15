"use client";

import { useRef } from "react";

// Movement allowed between press and release for it to still count as a tap.
const TAP_SLOP_PX = 10;

// onClick handlers that ignore swipes. Nav.tsx switches pages on a
// horizontal swipe *anywhere* (document-level), and a swipe that starts and
// ends on the same element also fires a click on it - so a plain onClick on a
// card would open it and switch pages in the same gesture. Spread the result
// onto the tappable element: <div {...useTap(open)}>.
export function useTap(onTap: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      start.current = { x: e.clientX, y: e.clientY };
    },
    onClick: (e: React.MouseEvent) => {
      const s = start.current;
      start.current = null;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > TAP_SLOP_PX) return;
      onTap();
    },
  };
}
