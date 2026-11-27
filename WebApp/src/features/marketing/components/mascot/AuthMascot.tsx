'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

import { cn } from '@/ui/cn';
import { useReducedMotion } from '@/ui/useReducedMotion';

import { drawBallMascot, FACE_Y, MASCOT_BOUNDS, PALETTES, type P } from './ballMascot';
import { poseAt, quietSignals, restSmooth, stepSmooth, type MascotFocus, type MascotSignals } from './mascotPose';

export type MascotTone = 'ink' | 'light' | 'dark';

type AuthMascotProps = {
  /** The background it stands on: the ink brand panel, or the page in light or dark. */
  tone: MascotTone;
  /** The element that holds the form the mascot reacts to. */
  watch: RefObject<HTMLElement | null>;
  /** The form went through: cheer. */
  cheer?: boolean;
  className?: string;
};

const isField = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
const isPassword = (el: HTMLInputElement | HTMLTextAreaElement) => el.type === 'password' || /password/i.test(el.getAttribute('autocomplete') ?? '');

/** What has the user's attention inside the form. */
function classify(el: Element | null, root: HTMLElement): MascotFocus {
  if (!el || !root.contains(el)) return 'none';
  if (isField(el)) {
    if (isPassword(el)) return el.type === 'password' ? 'password' : 'peek';
    return 'text';
  }
  if (el instanceof HTMLButtonElement) {
    // the show/hide toggle sits next to its password input
    if (/password/i.test(el.getAttribute('aria-label') ?? '')) {
      const input = el.parentElement?.querySelector('input');
      return input && input.type !== 'password' ? 'peek' : 'password';
    }
    if (el.type === 'submit') return 'submit';
  }
  return 'none';
}

const centreOf = (el: Element): P => {
  const r = el.getBoundingClientRect();
  return [r.left + r.width / 2, r.top + r.height / 2];
};

/**
 * The SportVenue ball mascot keeping the signed-out forms company (see
 * mascotPose.ts for what it does). It reads only which field is focused, the
 * caret index and the form's error and busy states, never what is typed.
 * Drawing pauses off screen and in hidden tabs; under reduced motion it holds
 * still and only changes expression. Decorative: hidden from assistive tech.
 * Without canvas support it stays empty.
 */
export function AuthMascot({ tone, watch, cheer, className }: AuthMascotProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const [ready, setReady] = useState(false);
  const live = useRef<{ signals: MascotSignals; now: () => number; kick: () => void } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    const root = watch.current;
    if (!host || !canvas || !root || typeof ResizeObserver === 'undefined') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const palette = PALETTES[tone];
    const start = performance.now();
    const now = () => (performance.now() - start) / 1000;
    const signals = quietSignals();
    let smooth = restSmooth();
    let last = 0;
    let raf = 0;
    let visible = true;
    let dpr = 1;
    let fit = { s: 1, ox: 0, oy: 0 };
    let pointer: P | null = null;
    let hovered: HTMLElement | null = null;
    const alerts = () => root.querySelectorAll('[role="alert"]').length;
    let alertCount = alerts();

    const draw = (t: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr * fit.s, 0, 0, dpr * fit.s, dpr * fit.ox, dpr * fit.oy);
      drawBallMascot(ctx, poseAt(t, signals, smooth, reduced), palette);
    };

    // where to look: the caret in a field, the focused or hovered control, else the pointer
    const aim = () => {
      const el = document.activeElement;
      let point: P | null = null;
      if (isField(el) && root.contains(el)) {
        const r = el.getBoundingClientRect();
        const caret = el.selectionStart ?? el.value.length;
        point = [r.left + 12 + Math.min(Math.max(0, r.width - 24), caret * 8), r.top + r.height / 2];
      } else if (el instanceof HTMLElement && el !== document.body && root.contains(el)) point = centreOf(el);
      else if (hovered) point = centreOf(hovered);
      else if (!reduced) point = pointer;
      if (!point) {
        signals.target = null;
        return;
      }
      const c = canvas.getBoundingClientRect();
      signals.target = [point[0] - (c.left + fit.ox), point[1] - (c.top + fit.oy + FACE_Y * fit.s)];
    };
    const readFocus = () => {
      const f = classify(document.activeElement, root);
      signals.focus = f === 'none' && hovered ? 'submit' : f;
    };

    const frame = () => {
      raf = 0;
      if (!visible || document.hidden) return;
      const t = now();
      readFocus();
      aim();
      smooth = stepSmooth(smooth, t, Math.min(0.1, t - last), signals, reduced);
      last = t;
      draw(t);
      if (!reduced) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    const size = () => {
      const r = host.getBoundingClientRect();
      if (!r.width || !r.height) return;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      const b = MASCOT_BOUNDS;
      const bw = b.x1 - b.x0;
      const bh = b.y1 - b.y0;
      const s = Math.min(r.width / bw, r.height / bh, 1.3) * 0.94;
      fit = { s, ox: r.width / 2 - ((b.x0 + b.x1) / 2) * s, oy: (r.height - bh * s) / 2 - b.y0 * s };
      draw(now());
      kick();
    };

    const onMutation = () => {
      const n = alerts();
      if (n > alertCount) signals.errorAt = now();
      alertCount = n;
      signals.busy = !!root.querySelector('[aria-busy="true"]');
      kick();
    };
    const onInput = () => {
      signals.keyAt = now();
      kick();
    };
    const onOver = (e: PointerEvent) => {
      hovered = (e.target as Element | null)?.closest?.('button[type="submit"]') ?? null;
      kick();
    };
    const onMove = (e: PointerEvent) => {
      pointer = [e.clientX, e.clientY];
    };
    const onLeave = () => {
      pointer = null;
    };

    const mo = new MutationObserver(onMutation);
    mo.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-busy', 'type', 'role'] });
    const ro = new ResizeObserver(size);
    ro.observe(host);
    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            if (visible) kick();
          })
        : null;
    io?.observe(host);
    const onVisibility = () => !document.hidden && kick();
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('focusin', kick);
    document.addEventListener('focusout', kick);
    document.addEventListener('selectionchange', kick);
    root.addEventListener('input', onInput);
    root.addEventListener('pointerover', onOver);
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);

    live.current = { signals, now, kick };
    size();
    setReady(true);

    return () => {
      cancelAnimationFrame(raf);
      mo.disconnect();
      ro.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('focusin', kick);
      document.removeEventListener('focusout', kick);
      document.removeEventListener('selectionchange', kick);
      root.removeEventListener('input', onInput);
      root.removeEventListener('pointerover', onOver);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      live.current = null;
    };
  }, [tone, watch, reduced]);

  // success arrives as a prop change, not a remount
  useEffect(() => {
    const l = live.current;
    if (!l) return;
    l.signals.cheerAt = cheer ? l.now() : -Infinity;
    l.kick();
  }, [cheer, ready, tone, watch, reduced]);

  return (
    <div ref={hostRef} aria-hidden className={cn('pointer-events-none relative transition-opacity duration-700', ready ? 'opacity-100' : 'opacity-0', className)}>
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />
    </div>
  );
}
