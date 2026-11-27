'use client';

import { useEffect, useRef } from 'react';

import { useTheme } from '@/theme/ThemeProvider';
import { cn } from '@/ui/cn';
import { useReducedMotion } from '@/ui/useReducedMotion';

import { COURT_PALETTES, drawCourtSketch } from './courtDrawing';

/** How long the court takes to draw itself, and the wait for the hero copy to rise first. */
const DRAW_MS = 3200;
const DELAY_MS = 350;

/**
 * The landing hero's padel court, drawing itself once when it first comes into
 * view (about 3 seconds), then resting as a finished picture. Under reduced
 * motion it shows the finished picture at once. Decorative: hidden from
 * assistive tech. Without canvas support it stays empty.
 */
export function CourtSketch({ className }: { className?: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { scheme } = useTheme();
  const reduced = useReducedMotion();
  /** Once drawn, a theme change or resize repaints the finished court instead of drawing it again. */
  const finished = useRef(false);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas || typeof ResizeObserver === 'undefined') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const palette = COURT_PALETTES[scheme === 'dark' ? 'dark' : 'light'];
    let progress = reduced || finished.current ? 1 : 0;
    let started = 0;
    let raf = 0;
    let w = 0;
    let h = 0;
    let dpr = 1;

    const paint = () => {
      if (!w || !h) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawCourtSketch(ctx, w, h, progress, palette);
    };
    const frame = (now: number) => {
      raf = 0;
      if (!started) started = now;
      progress = Math.min(1, Math.max(0, (now - started - DELAY_MS) / DRAW_MS));
      paint();
      if (progress < 1) raf = requestAnimationFrame(frame);
      else finished.current = true;
    };
    const size = () => {
      const r = host.getBoundingClientRect();
      if (!r.width || !r.height) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = r.width;
      h = r.height;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      paint();
    };

    const ro = new ResizeObserver(size);
    ro.observe(host);
    size();
    // start drawing the first time the court is on screen
    const io =
      progress < 1 && typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            ([entry]) => {
              if (!entry.isIntersecting || raf || progress >= 1) return;
              raf = requestAnimationFrame(frame);
              io?.disconnect();
            },
            { threshold: 0.3 },
          )
        : null;
    io?.observe(host);
    if (progress < 1 && !io) raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      if (progress >= 1) finished.current = true;
      ro.disconnect();
      io?.disconnect();
    };
  }, [scheme, reduced]);

  return (
    <div ref={hostRef} aria-hidden className={cn('pointer-events-none', className)}>
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
