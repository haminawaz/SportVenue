'use client';

import { useEffect, useSyncExternalStore, type RefObject } from 'react';

/*
 * Bars stuck to the bottom of the screen (a form's save bar) report their
 * height here while they are mounted, so a floating button in a bottom corner
 * (the help assistant) can sit above them instead of covering them.
 */
const heights = new Map<object, number>();
const listeners = new Set<() => void>();
let tallest = 0;

const emit = () => {
  tallest = heights.size ? Math.max(...heights.values()) : 0;
  listeners.forEach((l) => l());
};

/** Report this bar's height for as long as it is mounted. */
export function useBottomBar(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const key = {};
    const measure = () => {
      heights.set(key, el.offsetHeight);
      emit();
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      heights.delete(key);
      emit();
    };
  }, [ref]);
}

/** The height of the tallest bar stuck to the bottom of the screen right now, in CSS pixels (0 when none). */
export function useBottomBarHeight() {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
    () => tallest,
    () => 0,
  );
}
