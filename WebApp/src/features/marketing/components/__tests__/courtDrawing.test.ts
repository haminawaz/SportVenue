import { COURT_PALETTES, drawCourtSketch, fitCourt, MARKS, markShown } from '../landing/courtDrawing';

/** A 2D context stand-in that counts what gets painted. */
function recorder() {
  const log = { fills: 0, strokes: 0, points: [] as [number, number][] };
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    beginPath() {},
    closePath() {},
    moveTo(x: number, y: number) {
      log.points.push([x, y]);
    },
    lineTo(x: number, y: number) {
      log.points.push([x, y]);
    },
    fill() {
      log.fills++;
    },
    stroke() {
      log.strokes++;
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log };
}

const paintAt = (progress: number, w = 560, h = 280) => {
  const { ctx, log } = recorder();
  drawCourtSketch(ctx, w, h, progress, COURT_PALETTES.light);
  return log;
};

describe('court drawing', () => {
  it('starts empty and builds up as it draws', () => {
    expect(paintAt(0).fills + paintAt(0).strokes).toBe(0);
    let before = 0;
    for (const p of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      const log = paintAt(p);
      const fills = log.fills;
      expect(fills).toBeGreaterThanOrEqual(before);
      before = fills;
    }
    expect(paintAt(1).fills).toBeGreaterThan(paintAt(0.5).fills);
  });

  it('lands a fill only when its path is closed, and then takes the pen path away', () => {
    const turfOutline = MARKS.find((m) => m.kind === 'line' && m.colour === 'pen' && m.from === 0.08);
    const turf = MARKS.find((m) => m.kind === 'fill' && m.colour === 'turf');
    expect(turfOutline && turf).toBeTruthy();
    if (!turfOutline || turfOutline.kind !== 'line' || !turf || turf.kind !== 'fill') return;
    expect(turf.at).toBe(turfOutline.to);
    expect(markShown(turf, turf.at - 0.01)).toBe(0);
    expect(markShown(turf, turf.at)).toBe(1);
    expect(markShown(turfOutline, (turfOutline.from + turfOutline.to) / 2)).toBeCloseTo(0.5);
    expect(markShown(turfOutline, 1)).toBe(0);
  });

  it('has every mark finished at 1 and no pen paths left', () => {
    for (const m of MARKS) {
      const shown = markShown(m, 1);
      if (m.kind === 'line' && m.colour === 'pen') expect(shown).toBe(0);
      else expect(shown).toBe(1);
    }
  });

  it('keeps the finished court inside the area it is given', () => {
    for (const [w, h] of [
      [320, 160],
      [560, 280],
      [900, 300],
    ]) {
      const log = paintAt(1, w, h);
      for (const [x, y] of log.points) {
        expect(x).toBeGreaterThanOrEqual(-0.5);
        expect(x).toBeLessThanOrEqual(w + 0.5);
        expect(y).toBeGreaterThanOrEqual(-0.5);
        expect(y).toBeLessThanOrEqual(h + 0.5);
      }
      expect(fitCourt(w, h).k).toBeGreaterThan(0);
    }
  });
});
