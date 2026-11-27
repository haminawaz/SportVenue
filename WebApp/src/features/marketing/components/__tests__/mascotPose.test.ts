import { REST_L, REST_R } from '../mascot/ballMascot';
import { lookFor, poseAt, quietSignals, restSmooth, stepSmooth, WAVE_FOR, type MascotSignals, type MascotSmooth } from '../mascot/mascotPose';

/** Run the smoothing for `seconds` at 60 fps with fixed signals, starting at `from`. */
function settle(signals: MascotSignals, from: number, seconds: number, reduced = false, m: MascotSmooth = restSmooth()) {
  let s = m;
  for (let t = from; t < from + seconds; t += 1 / 60) s = stepSmooth(s, t, 1 / 60, signals, reduced);
  return s;
}

describe('mascot pose', () => {
  it('idles with something moving every second', () => {
    const sig = quietSignals();
    const m = restSmooth();
    for (let t = 5; t < 15; t += 1) {
      const a = poseAt(t, sig, m, false);
      const b = poseAt(t + 0.5, sig, m, false);
      expect(a.bob !== b.bob || a.tails !== b.tails || a.blink !== b.blink).toBe(true);
    }
  });

  it('waves hello right after it appears, then lowers the hand', () => {
    const sig = quietSignals();
    const m = restSmooth();
    expect(poseAt(WAVE_FOR / 2, sig, m, false).handR[1]).toBeLessThan(REST_R[1] - 100);
    expect(poseAt(WAVE_FOR + 0.5, sig, m, false).handR).toEqual(REST_R);
  });

  it('finishes its greeting when a field is focused or the button hovered, then answers', () => {
    for (const focus of ['password', 'submit', 'text', 'peek'] as const) {
      const sig: MascotSignals = { ...quietSignals(), focus, target: [300, 0], keyAt: 0.8 };
      const t = WAVE_FOR * 0.5;
      const mid = poseAt(t, sig, settle(sig, 0, t), false);
      expect(mid.handR[1]).toBeLessThan(REST_R[1] - 100);
      expect(mid.handL).toEqual(REST_L);
      expect(mid.eyes).toBe('open');
      expect(mid.mouth).toBe('smile');
    }
    const pw: MascotSignals = { ...quietSignals(), focus: 'password' };
    expect(poseAt(WAVE_FOR + 1, pw, settle(pw, 0, WAVE_FOR + 1), false).eyes).toBe('shut');
  });

  it('plays an error or a success that came during the greeting right after it', () => {
    const err: MascotSignals = { ...quietSignals(), errorAt: 1 };
    expect(poseAt(1.2, err, restSmooth(), false).sway).toBe(0);
    const sways = [0.05, 0.15, 0.25, 0.35].map((d) => poseAt(WAVE_FOR + d, err, restSmooth(), false).sway);
    expect(Math.max(...sways) - Math.min(...sways)).toBeGreaterThan(6);

    const won: MascotSignals = { ...quietSignals(), cheerAt: 1 };
    expect(poseAt(1.5, won, settle(won, 0, 1.5), false).eyes).toBe('open');
    expect(poseAt(WAVE_FOR + 0.4, won, settle(won, 0, WAVE_FOR + 0.4), false).lift).toBeGreaterThan(30);
  });

  it('covers its eyes for the password, and peeks when the password is shown', () => {
    const pw: MascotSignals = { ...quietSignals(), focus: 'password' };
    const m = settle(pw, 3, 1);
    const p = poseAt(4, pw, m, false);
    expect(p.eyes).toBe('shut');
    expect(p.eyeR).toBeUndefined();
    expect(Math.abs(p.handL[0] - -30)).toBeLessThan(2);
    expect(Math.abs(p.handR[1] - 12)).toBeLessThan(2);

    const peek: MascotSignals = { ...pw, focus: 'peek' };
    const m2 = settle(peek, 4, 1, false, m);
    const q = poseAt(5, peek, m2, false);
    expect(q.eyes).toBe('shut');
    expect(q.eyeR).toBe('open');
    expect(q.handR[1]).toBeGreaterThan(p.handR[1] + 30);
  });

  it('looks toward the caret, within the face', () => {
    const typing: MascotSignals = { ...quietSignals(), focus: 'text', target: [400, 40] };
    const m = settle(typing, 3, 1);
    const p = poseAt(4, typing, m, false);
    expect(p.look[0]).toBeGreaterThan(5);
    expect(Math.hypot(...p.look)).toBeLessThanOrEqual(7.01);
    expect(p.brows).toBe('up');
    expect(lookFor(null)).toEqual([0, 0]);
  });

  it('nods on a keystroke', () => {
    const sig: MascotSignals = { ...quietSignals(), focus: 'text', keyAt: 10 };
    const m = restSmooth();
    const during = poseAt(10.1, sig, m, false).bob;
    const without = poseAt(10.1, { ...sig, keyAt: -Infinity }, m, false).bob;
    expect(during - without).toBeGreaterThan(2);
  });

  it('shakes its head at a new error and stays worried until the next keystroke', () => {
    const sig: MascotSignals = { ...quietSignals(), focus: 'none', keyAt: 4, errorAt: 5 };
    const m = restSmooth();
    const sways = [5.05, 5.15, 5.25, 5.35].map((t) => poseAt(t, sig, m, false).sway);
    expect(Math.max(...sways) - Math.min(...sways)).toBeGreaterThan(6);
    const after = poseAt(7, sig, m, false);
    expect(after.sway).toBe(0);
    expect(after.mouth).toBe('wobble');
    expect(poseAt(8, { ...sig, keyAt: 7.5 }, m, false).mouth).not.toBe('wobble');
  });

  it('thinks while the form is busy, and cheers on success', () => {
    const busy: MascotSignals = { ...quietSignals(), busy: true };
    const m = settle(busy, 3, 1);
    const p = poseAt(4, busy, m, false);
    expect(p.mouth).toBe('o');
    expect(p.look[1]).toBeLessThan(-5);

    const won: MascotSignals = { ...quietSignals(), cheerAt: 6 };
    const m2 = settle(won, 6, 1);
    expect(poseAt(6.4, won, m2, false).lift).toBeGreaterThan(30);
    const happy = poseAt(9, won, m2, false);
    expect(happy.eyes).toBe('happy');
    expect(happy.handL[1]).toBeLessThan(-90);
  });

  it('holds still under reduced motion and snaps to the new pose', () => {
    const quiet = quietSignals();
    const m = restSmooth();
    const a = poseAt(5, quiet, m, true);
    const b = poseAt(5.5, quiet, m, true);
    expect(a).toEqual(b);
    expect(a.handR).toEqual(REST_R);
    expect(a.handL).toEqual(REST_L);

    const err: MascotSignals = { ...quiet, errorAt: 5 };
    expect(poseAt(5.1, err, m, true).sway).toBe(0);

    const pw: MascotSignals = { ...quiet, focus: 'password' };
    const snapped = stepSmooth(m, 5, 1 / 60, pw, true);
    expect(snapped.cover).toBe(1);
    expect(poseAt(5, pw, snapped, true).eyes).toBe('shut');
  });
});
