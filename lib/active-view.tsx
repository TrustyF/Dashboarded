"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { LINKS } from "@/lib/nav-links";

const HOME_HREF = LINKS[0].href;

// How long a non-Home view stays up with nobody touching the screen before
// the kiosk drifts back to Home - so checking the weather page and walking
// away doesn't leave it there for the rest of the day.
const IDLE_RETURN_MS = 3 * 60_000;

type ActiveViewContextValue = {
  activeHref: string;
  setActiveView: (href: string) => void;
  setIdleHold: (href: string, hold: boolean) => void;
  // Views currently left out of Nav's pill and swipe order (see useNavHidden).
  hiddenHrefs: ReadonlySet<string>;
  setNavHidden: (href: string, hidden: boolean) => void;
};

// Add/remove `href` in a Set state without a new Set (and re-render) when
// nothing changed - shared by the idle holds and the nav-hidden set.
function toggleIn(prev: ReadonlySet<string>, href: string, on: boolean): ReadonlySet<string> {
  if (prev.has(href) === on) return prev;
  const next = new Set(prev);
  if (on) next.add(href);
  else next.delete(href);
  return next;
}

const ActiveViewContext = createContext<ActiveViewContextValue | null>(null);

// Replaces next/navigation's router as the source of truth for "which view
// is showing" - this is a kiosk, not a multi-page site (see components/Nav.tsx
// and components/ViewHost.tsx), so there's no URL to keep in sync, just this
// bit of shared state.
export function ActiveViewProvider({ children }: { children: ReactNode }) {
  const [activeHref, setActiveView] = useState<string>(HOME_HREF);
  // Views that currently want to stay on screen even when idle (see
  // useIdleHold) - only consulted while that view is the active one.
  const [holds, setHolds] = useState<ReadonlySet<string>>(() => new Set());

  const setIdleHold = useCallback((href: string, hold: boolean) => {
    setHolds((prev) => toggleIn(prev, href, hold));
  }, []);

  const [hiddenHrefs, setHiddenHrefs] = useState<ReadonlySet<string>>(() => new Set());
  const setNavHidden = useCallback((href: string, hidden: boolean) => {
    setHiddenHrefs((prev) => toggleIn(prev, href, hidden));
  }, []);

  const held = holds.has(activeHref);

  // Idle timer: armed whenever a non-Home, un-held view is showing, and
  // re-armed by every touch. The re-arm happens straight in the listener
  // (no state update) so a tap doesn't re-render the whole app through this
  // context. A view change - by tap, swipe or an automatic switch like
  // Spotify's - re-runs the effect, which also counts as fresh activity.
  useEffect(() => {
    if (activeHref === HOME_HREF || held) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setActiveView(HOME_HREF), IDLE_RETURN_MS);
    };
    arm();
    document.addEventListener("pointerdown", arm, { passive: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", arm);
    };
  }, [activeHref, held]);

  // Memoized so consumers don't all re-render on every provider render.
  const value = useMemo(
    () => ({ activeHref, setActiveView, setIdleHold, hiddenHrefs, setNavHidden }),
    [activeHref, setIdleHold, hiddenHrefs, setNavHidden]
  );

  return <ActiveViewContext.Provider value={value}>{children}</ActiveViewContext.Provider>;
}

export function useActiveView() {
  const ctx = useContext(ActiveViewContext);
  if (!ctx) throw new Error("useActiveView must be used within ActiveViewProvider");
  return ctx;
}

// Lets a view opt out of the idle return-to-Home while `hold` is true - e.g.
// Spotify while a track is playing, which is meant to stay up unattended.
// Scoped to the view's own href, so it only applies while that view is the
// one showing: music playing in the background doesn't pin the Health page.
export function useIdleHold(href: string, hold: boolean) {
  const { setIdleHold } = useActiveView();
  useEffect(() => {
    setIdleHold(href, hold);
    return () => setIdleHold(href, false);
  }, [href, hold, setIdleHold]);
}

// Lets a view drop itself from Nav's pill and swipe order while `hidden` is
// true - e.g. Spotify while nothing is playing, when its page is just an
// empty "nothing playing" screen. Nav still lists a hidden view while it's
// the one showing, so you can always swipe away from it.
export function useNavHidden(href: string, hidden: boolean) {
  const { setNavHidden } = useActiveView();
  useEffect(() => {
    setNavHidden(href, hidden);
    return () => setNavHidden(href, false);
  }, [href, hidden, setNavHidden]);
}

// LINKS minus the hidden views, keeping the active one - the order both the
// nav pill and the swipe gesture step through.
export function useNavLinks() {
  const { activeHref, hiddenHrefs } = useActiveView();
  return useMemo(
    () => LINKS.filter((link) => link.href === activeHref || !hiddenHrefs.has(link.href)),
    [activeHref, hiddenHrefs]
  );
}
