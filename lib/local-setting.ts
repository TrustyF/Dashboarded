"use client";

import { useSyncExternalStore } from "react";

// A display preference picked on the Settings page from a fixed list of
// options (e.g. which Stocks page layout to use), stored in the kiosk
// browser's localStorage so it survives reloads and restarts, and shared
// live through a tiny external store: every view stays mounted at once
// (ViewHost), so a change on Settings must reach the other view without a
// reload.
export function createLocalSetting<T extends string>(storageKey: string, options: readonly T[], fallback: T) {
  const listeners = new Set<() => void>();
  // In-memory copy: read once from storage, then the source of truth for
  // this page load - so a change still applies if storage is unavailable.
  let current: T | null = null;

  function read(): T {
    if (current) return current;
    try {
      const v = localStorage.getItem(storageKey);
      current = (options as readonly string[]).includes(v ?? "") ? (v as T) : fallback;
    } catch {
      current = fallback;
    }
    return current;
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function set(value: T) {
    current = value;
    try {
      localStorage.setItem(storageKey, value);
    } catch {
      // Storage unavailable - the change still applies until the next reload.
    }
    listeners.forEach((l) => l());
  }

  // Next option in the list, wrapping - what a Settings "tap to cycle"
  // button wants.
  function cycle() {
    set(options[(options.indexOf(read()) + 1) % options.length]);
  }

  function useValue(): T {
    // Server snapshot = fallback, so SSR and the first client render agree.
    return useSyncExternalStore(subscribe, read, () => fallback);
  }

  return { useValue, set, cycle };
}
