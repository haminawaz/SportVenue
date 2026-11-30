'use client';

import { useEffect, useRef } from 'react';

import { drawBallMascot, PALETTES, restPose, type P } from '@/features/marketing/components/mascot/ballMascot';
import { WAVE_FOR } from '@/features/marketing/components/mascot/mascotPose';
import { useReducedMotion } from '@/ui/useReducedMotion';

/** The part of the mascot that shows: the ball, its headband and hands (mascot units, a square). */
const BOX = { x0: -140, y0: -330, size: 280 };
/** Seconds between blinks, and how long one lasts. */
const BLINK_EVERY = 4.5;
const BLINK_FOR = 0.16;

const tri = (u: number) => (u < 0.5 ? u * 2 : 2 - u * 2);

/** A wave that stays inside the round frame: the right hand up beside the head, swinging. */
function waveHand(u: number): P {
  const rest = restPose().handR;
  const w = Math.sin((Math.PI * u) / WAVE_FOR) ** 0.6;
  const swing = Math.sin(u * 9);
  const up: P = [92 + 12 * swing, -62 - 6 * Math.abs(swing)];
  return [rest[0] + (up[0] - rest[0]) * w, rest[1] + (up[1] - rest[1]) * w];
}

/**
 * The help assistant's face: the login screen's ball mascot, drawn on its
 * circle (`tone` is what it sits on: ink, or a light background). It holds
 * still apart from a blink every few seconds and a wave when it first appears
 * and each time `waveKey` changes, so it draws only during those moments.
 * Under reduced motion it never moves. Decorative.
 */
export function HelpMascot({
  size,
  waveKey = 0,
  still = false,
  tone = 'ink',
  className,
}: {
  size: number;
  waveKey?: number;
  still?: boolean;
  tone?: 'ink' | 'light';
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const kick = useRef<(() => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    // like the other canvas pieces: no ResizeObserver means a very old browser or a test runner, so skip drawing
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const calm = reduced || still;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    const k = (size / BOX.size) * dpr;
    const start = performance.now();
    const now = () => (performance.now() - start) / 1000;
    // wave hello shortly after appearing
    let waveAt = calm ? -Infinity : 0.5;
    let raf = 0;
    let blinkTimer = 0;
    let blinkAt = -Infinity;

    const draw = (t: number) => {
      const p = restPose();
      p.look = [2.5, -1];
      const u = t - waveAt;
      const waving = u >= 0 && u < WAVE_FOR;
      if (waving) {
        p.handR = waveHand(u);
        p.mouth = 'grin';
        p.brows = 'up';
      }
      const b = t - blinkAt;
      if (b >= 0 && b < BLINK_FOR) p.blink = tri(b / BLINK_FOR);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(k, 0, 0, k, -BOX.x0 * k, -BOX.y0 * k);
      drawBallMascot(ctx, p, PALETTES[tone]);
      return waving || (b >= 0 && b < BLINK_FOR);
    };
    const frame = () => {
      raf = 0;
      if (draw(now()) && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const run = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const blink = () => {
      blinkAt = now();
      run();
      blinkTimer = window.setTimeout(blink, BLINK_EVERY * 1000 * (0.8 + Math.random() * 0.4));
    };

    draw(0);
    if (!calm) {
      run();
      blinkTimer = window.setTimeout(blink, BLINK_EVERY * 1000);
    }
    kick.current = calm
      ? null
      : () => {
          const t = now();
          if (t - waveAt >= WAVE_FOR) waveAt = t;
          run();
        };
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(blinkTimer);
      kick.current = null;
    };
  }, [size, reduced, still, tone]);

  // a new waveKey: wave again (unless already waving)
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    kick.current?.();
  }, [waveKey]);

  return <canvas ref={canvasRef} aria-hidden className={className} style={{ width: size, height: size }} />;
}
