/**
 * What the mascot does, as pure functions of time and what the form is doing.
 * No DOM here: AuthMascot reads the page into `MascotSignals`, steps the
 * smoothed values once per frame and draws `poseAt(...)`.
 *
 * - first: a greeting wave that always finishes; anything that happens during it is answered after
 * - idle: breathes, blinks, the headband tails flutter (something moves every second)
 * - text field: eyes follow the caret, a small nod on every keystroke
 * - password: both hands over the eyes; password shown: the right hand drops and one eye peeks
 * - submit button (hover or focus): a grin
 * - busy: looks up, hand to chin, thinking
 * - new error: a head-shake, then a worried face until the next keystroke
 * - success: a jump with both arms up, then happy
 * Reduced motion: no breathing, flutter, nods, shakes or jumps, and no blinking;
 * expressions and hand positions change at once.
 */
import { REST_L, REST_R, restPose, type MascotPose, type P } from './ballMascot';

export type MascotFocus = 'none' | 'text' | 'password' | 'peek' | 'submit';

export type MascotSignals = {
  focus: MascotFocus;
  /** Where to look: a direction from the face, in CSS pixels. Null when there is nothing to look at. */
  target: P | null;
  /** Seconds since mount of the last keystroke in a field. */
  keyAt: number;
  /** Seconds since mount when a new error appeared. */
  errorAt: number;
  busy: boolean;
  /** Seconds since mount of a success, or -Infinity. */
  cheerAt: number;
};

export const quietSignals = (): MascotSignals => ({ focus: 'none', target: null, keyAt: -Infinity, errorAt: -Infinity, busy: false, cheerAt: -Infinity });

/** Values that ease toward their targets instead of jumping. */
export type MascotSmooth = { lookX: number; lookY: number; cover: number; peek: number; up: number; chin: number };
export const restSmooth = (): MascotSmooth => ({ lookX: 0, lookY: 0, cover: 0, peek: 0, up: 0, chin: 0 });

/** How far the eyes travel inside the face, units. */
const LOOK_MAX = 7;
/** The greeting wave after the mascot appears, seconds. */
export const WAVE_FOR = 2.4;
const SHAKE_FOR = 0.75;
const NOD_FOR = 0.2;
const JUMP_FOR = 0.6;

const tri = (u: number) => (u < 0.5 ? u * 2 : 2 - u * 2);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerpP = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** The direction the eyes should point, units, for a pixel direction from the face. */
export function lookFor(dir: P | null): P {
  if (!dir) return [0, 0];
  const d = Math.hypot(dir[0], dir[1]);
  if (d < 1e-6) return [0, 0];
  const k = (LOOK_MAX * Math.tanh(d / 160)) / d;
  return [dir[0] * k, dir[1] * k];
}

/**
 * The greeting always plays to the end. While it runs the mascot answers
 * nothing; whatever happened meanwhile (a field focused, the button hovered,
 * typing, an error, even a success) is answered as soon as it ends. Under
 * reduced motion there is no greeting, so nothing waits.
 */
export function afterGreeting(t: number, s: MascotSignals, reduced: boolean): MascotSignals {
  if (reduced) return s;
  if (t < WAVE_FOR) return quietSignals();
  // a one-shot that fell inside the greeting plays right after it (an error only if no keystroke has answered it yet)
  const errorAt = Number.isFinite(s.errorAt) && s.errorAt < WAVE_FOR && s.errorAt > s.keyAt ? WAVE_FOR : s.errorAt;
  const cheerAt = Number.isFinite(s.cheerAt) && s.cheerAt < WAVE_FOR ? WAVE_FOR : s.cheerAt;
  return { ...s, errorAt, cheerAt };
}

/** The right hand `u` seconds into a greeting wave: up, a few waves, back down by WAVE_FOR. */
export function waveHand(u: number): P {
  if (u <= 0 || u >= WAVE_FOR) return [...REST_R];
  const w = Math.sin((Math.PI * u) / WAVE_FOR) ** 0.6;
  const swing = 0.35 * Math.sin(u * 9);
  return lerpP(REST_R, [128 + 34 * Math.sin(swing), -78 - 10 * Math.cos(swing)], w);
}

/** Idle wander when there is nothing to look at. */
const wander = (t: number): P => [3 * Math.sin(t * 0.5), 2 * Math.sin(t * 0.37 + 1)];

const targets = (t: number, s: MascotSignals) => {
  const cheering = Number.isFinite(s.cheerAt) && t >= s.cheerAt;
  const cover = !cheering && (s.focus === 'password' || s.focus === 'peek') ? 1 : 0;
  const peek = !cheering && s.focus === 'peek' ? 1 : 0;
  let look: P = s.target ? lookFor(s.target) : wander(t);
  if (s.busy && !cheering) look = [2, -LOOK_MAX];
  if (cheering) look = [0, -2];
  if (cover && !peek) look = [0, 0];
  return { look, cover, peek, up: cheering ? 1 : 0, chin: s.busy && !cheering ? 1 : 0 };
};

/** Ease the smoothed values toward this moment's targets. Reduced motion snaps. */
export function stepSmooth(m: MascotSmooth, t: number, dt: number, signals: MascotSignals, reduced: boolean): MascotSmooth {
  const g = targets(t, afterGreeting(t, signals, reduced));
  const ease = (rate: number) => (reduced ? 1 : 1 - Math.exp(-Math.max(0, dt) * rate));
  const e = (from: number, to: number, rate: number) => from + (to - from) * ease(rate);
  return {
    lookX: e(m.lookX, g.look[0], 14),
    lookY: e(m.lookY, g.look[1], 14),
    cover: e(m.cover, g.cover, 9),
    peek: e(m.peek, g.peek, 9),
    up: e(m.up, g.up, 10),
    chin: e(m.chin, g.chin, 8),
  };
}

/** The pose at time `t` (seconds since mount). */
export function poseAt(t: number, signals: MascotSignals, m: MascotSmooth, reduced: boolean): MascotPose {
  const s = afterGreeting(t, signals, reduced);
  const p = restPose();
  const cheering = Number.isFinite(s.cheerAt) && t >= s.cheerAt;
  const worried = !cheering && s.errorAt > s.keyAt && s.errorAt > -Infinity;

  // breathing, the tails, blinking: the idle that never stops
  if (!reduced) {
    p.bob = 2.5 * Math.sin((2 * Math.PI * t) / 2.8);
    p.tails = 0.16 * Math.sin((2 * Math.PI * t) / (s.busy ? 0.6 : 1.4));
    const bt = t % 3.7;
    const blink = bt < 0.14 ? tri(bt / 0.14) : 0;
    const second = Math.floor(t / 3.7) % 3 === 2 && bt >= 0.24 && bt < 0.38 ? tri((bt - 0.24) / 0.14) : 0;
    p.blink = Math.max(blink, second);
  }
  p.look = [m.lookX, m.lookY];

  // hands: rest, a greeting wave, chin, over the eyes, a peek, arms up
  let hl: P = [...REST_L];
  let hr: P = [...REST_R];
  if (!reduced && t < WAVE_FOR) hr = waveHand(t);
  hr = lerpP(hr, [36, 66], m.chin);
  hl = lerpP(hl, [-30, 10], m.cover);
  hr = lerpP(hr, [32, 12], m.cover);
  hr = lerpP(hr, [52, 58], m.peek);
  const wobble = reduced ? 0 : 6 * Math.sin(t * 7);
  hl = lerpP(hl, [-124, -112 + wobble], m.up);
  hr = lerpP(hr, [124, -112 - wobble], m.up);
  p.handL = hl;
  p.handR = hr;

  // expression
  if (s.focus === 'text') p.brows = 'up';
  if (s.focus === 'submit') {
    p.brows = 'up';
    p.mouth = 'grin';
  }
  if (m.cover > 0.5) {
    p.eyes = 'shut';
    p.brows = 'worried';
    p.mouth = 'o';
    p.blush = 1;
    p.blink = 0;
    if (m.peek > 0.5) {
      p.eyeR = 'open';
      p.brows = 'up';
    }
  }
  if (s.busy && !cheering) {
    p.mouth = 'o';
    p.brows = 'up';
  }
  if (worried) {
    p.brows = 'worried';
    p.mouth = 'wobble';
    p.blush = 0.4;
  }
  if (cheering) {
    p.eyes = 'happy';
    p.eyeR = undefined;
    p.mouth = 'grin';
    p.brows = 'up';
    p.blush = 1;
    p.blink = 0;
  }

  if (reduced) return p;

  // one-shot moves
  const sinceKey = t - s.keyAt;
  if (sinceKey >= 0 && sinceKey < NOD_FOR) p.bob += 3.5 * tri(sinceKey / NOD_FOR);
  const sinceErr = t - s.errorAt;
  if (!cheering && sinceErr >= 0 && sinceErr < SHAKE_FOR) {
    const amp = 1 - sinceErr / SHAKE_FOR;
    p.sway = 9 * Math.sin(2 * Math.PI * sinceErr * 5) * amp;
    p.tilt = -0.06 * Math.sin(2 * Math.PI * sinceErr * 5) * amp;
  }
  if (s.focus === 'text' || s.focus === 'submit') p.tilt += clamp01(Math.abs(m.lookX) / 7) * 0.05 * Math.sign(m.lookX);
  if (s.busy && !cheering) p.bob += 2 * Math.sin(t * 6);
  const sinceCheer = t - s.cheerAt;
  if (cheering) {
    // crouch, jump, land, then a small happy bounce every 1.6 s
    const u = sinceCheer;
    if (u < 0.12) p.squash = 1 - 0.06 * (u / 0.12);
    else if (u < 0.12 + JUMP_FOR) p.lift = 46 * Math.sin((Math.PI * (u - 0.12)) / JUMP_FOR);
    else if (u < 0.12 + JUMP_FOR + 0.14) p.squash = 1 - 0.06 * tri((u - 0.12 - JUMP_FOR) / 0.14);
    else p.lift = 8 * Math.max(0, Math.sin((2 * Math.PI * (u - 0.86)) / 1.6)) ** 2;
  }
  return p;
}
