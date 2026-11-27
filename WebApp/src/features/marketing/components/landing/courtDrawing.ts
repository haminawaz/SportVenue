/**
 * A padel court that draws itself, flat vector: each pen path is drawn, its
 * fill lands when the path closes, and the path line goes. Pure: the same size,
 * progress and palette always paint the same pixels.
 *
 * Court to the rules: 20 x 10 m, net at 10 m (0.88 m in the middle, 0.92 m at
 * the posts), service lines 6.95 m from the net, the centre line running 0.2 m
 * past them; back walls 3 m of glass under 1 m of mesh; side walls glass 2 m
 * long at 3 m then 2 m at 2 m from each end, mesh in between. Projected by hand
 * through a pinhole from behind one corner.
 */

type V3 = [number, number, number];
type P = [number, number];

export type CourtSketchPalette = {
  apron: string;
  turf: string;
  turfShade: string;
  line: string;
  netMesh: string;
  netBand: string;
  glass: string;
  glassNear: string;
  post: string;
  mesh: string;
  pen: string;
  glint: string;
};

export const COURT_PALETTES: Record<'light' | 'dark', CourtSketchPalette> = {
  light: {
    apron: '#e6e1d8',
    turf: '#23a063',
    turfShade: 'rgba(11,80,48,0.22)',
    line: '#ffffff',
    netMesh: 'rgba(20,20,19,0.2)',
    netBand: '#ffffff',
    glass: 'rgba(120,170,190,0.3)',
    glassNear: 'rgba(120,170,190,0.13)',
    post: '#141413',
    mesh: 'rgba(20,20,19,0.3)',
    pen: '#0b7a4b',
    glint: 'rgba(255,255,255,0.85)',
  },
  dark: {
    apron: '#201f1c',
    turf: '#1f8f58',
    turfShade: 'rgba(0,0,0,0.22)',
    line: '#f3f1ee',
    netMesh: 'rgba(243,241,238,0.18)',
    netBand: '#f3f1ee',
    glass: 'rgba(140,190,210,0.17)',
    glassNear: 'rgba(140,190,210,0.08)',
    post: '#e9e6df',
    mesh: 'rgba(243,241,238,0.28)',
    pen: '#3dd68c',
    glint: 'rgba(255,255,255,0.5)',
  },
};

// ---------------------------------------------------------------- projection
const YAW = -0.5;
const DIST = 25;
const CAM_H = 10;
const cY = Math.cos(YAW);
const sY = Math.sin(YAW);
const raw = ([x, y, z]: V3): P => {
  const dx = x - 5;
  const dy = y - 10;
  const X = cY * dx - sY * dy;
  const D = sY * dx + cY * dy + DIST;
  return [X / D, (CAM_H - z) / D];
};
const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const segment = (a: V3, b: V3, n = 2): V3[] => Array.from({ length: n }, (_, i) => lerp3(a, b, i / (n - 1)));
const loop = (corners: V3[]): V3[] => [...corners, corners[0]];

// ---------------------------------------------------------------- the court
type Panel = { a: [number, number]; b: [number, number]; bot: number; top: number; glass: boolean; near: boolean };
const side = (x: number, near: boolean): Panel[] => [
  { a: [x, 0], b: [x, 2], bot: 0, top: 3, glass: true, near },
  { a: [x, 2], b: [x, 4], bot: 0, top: 2, glass: true, near },
  { a: [x, 4], b: [x, 16], bot: 0, top: 3, glass: false, near },
  { a: [x, 16], b: [x, 18], bot: 0, top: 2, glass: true, near },
  { a: [x, 18], b: [x, 20], bot: 0, top: 3, glass: true, near },
];
const back = (y: number, near: boolean): Panel[] => [
  { a: [0, y], b: [10, y], bot: 0, top: 3, glass: true, near },
  { a: [0, y], b: [10, y], bot: 3, top: 4, glass: false, near },
];
const FAR = [...back(20, false), ...side(0, false)];
const NEAR = [...back(0, true), ...side(10, true)];
const at = (pn: Panel, t: number, z: number): V3 => [pn.a[0] + (pn.b[0] - pn.a[0]) * t, pn.a[1] + (pn.b[1] - pn.a[1]) * t, z];
const lengthOf = (pn: Panel) => Math.hypot(pn.b[0] - pn.a[0], pn.b[1] - pn.a[1]);
const panelShape = (pn: Panel): V3[] => [at(pn, 0, pn.bot), at(pn, 1, pn.bot), at(pn, 1, pn.top), at(pn, 0, pn.top)];
const meshLines = (pn: Panel, step: number): [V3, V3][] => {
  const L = lengthOf(pn);
  const h = pn.top - pn.bot;
  const out: [V3, V3][] = [];
  for (let u = -h; u < L; u += step)
    for (const d of [1, -1]) {
      const s0 = d > 0 ? u : u + h;
      const ds = d > 0 ? h : -h;
      const tA = (0 - s0) / ds;
      const tB = (L - s0) / ds;
      const t0 = Math.max(0, Math.min(tA, tB));
      const t1 = Math.min(1, Math.max(tA, tB));
      if (t1 - t0 < 0.03) continue;
      out.push([at(pn, (s0 + ds * t0) / L, pn.bot + h * t0), at(pn, (s0 + ds * t1) / L, pn.bot + h * t1)]);
    }
  return out;
};
const posts = (panels: Panel[]): [V3, V3][] =>
  panels.flatMap((pn) => {
    const L = lengthOf(pn);
    const out: [V3, V3][] = [];
    for (let d = 0; d <= L + 1e-6; d += 2) out.push([at(pn, d / L, pn.bot), at(pn, d / L, pn.top)]);
    return out;
  });
const TURF: V3[] = [
  [0, 0, 0],
  [10, 0, 0],
  [10, 20, 0],
  [0, 20, 0],
];
const APRON: V3[] = [
  [-0.8, -0.8, 0],
  [10.8, -0.8, 0],
  [10.8, 20.8, 0],
  [-0.8, 20.8, 0],
];
const NET_TOP: V3[] = [
  [0, 10, 0.92],
  [2.5, 10, 0.89],
  [5, 10, 0.88],
  [7.5, 10, 0.89],
  [10, 10, 0.92],
];
const LINES: [V3, V3][] = [
  [
    [0, 3.05, 0],
    [10, 3.05, 0],
  ],
  [
    [0, 16.95, 0],
    [10, 16.95, 0],
  ],
  [
    [5, 2.85, 0],
    [5, 17.15, 0],
  ],
];

// ---------------------------------------------------------------- the marks, in paint order, each with its moment
type Colour = keyof CourtSketchPalette;
export type Mark =
  /** A fill that lands at `at` (0..1 of the drawing). */
  | { kind: 'fill'; pts: V3[]; colour: Colour; at: number }
  /** A line drawn from `from` to `to`; `until` takes it away again (a pen path once its fill has landed). */
  | { kind: 'line'; pts: V3[]; colour: Colour; width: number; from: number; to: number; until?: number };

const staggered = <T>(items: T[], from: number, to: number, each: number, make: (item: T, a: number, b: number) => Mark): Mark[] =>
  items.map((it, i) => {
    const a = from + ((to - from - each) * i) / Math.max(1, items.length - 1);
    return make(it, a, a + each);
  });

const outline = (shape: V3[], from: number, to: number, width = 1.4): Mark => ({ kind: 'line', pts: loop(shape), colour: 'pen', width, from, to, until: to + 0.05 });
const glints = (panels: Panel[], from: number, to: number): Mark[] =>
  staggered(
    panels.filter((p) => p.glass),
    from,
    to,
    0.02,
    (pn, a, b) => ({ kind: 'line', pts: [at(pn, 0.2, pn.bot + (pn.top - pn.bot) * 0.3), at(pn, 0.34, pn.bot + (pn.top - pn.bot) * 0.85)], colour: 'glint', width: pn.near ? 2.2 : 1.4, from: a, to: b }),
  );

export const MARKS: Mark[] = [
  // the ground
  { kind: 'fill', pts: APRON, colour: 'apron', at: 0.1 },
  // far walls: glass and mesh behind the court
  ...FAR.filter((p) => p.glass).map((pn): Mark => ({ kind: 'fill', pts: panelShape(pn), colour: 'glass', at: 0.76 })),
  ...staggered(
    FAR.filter((p) => !p.glass).flatMap((p) => meshLines(p, 0.7)),
    0.7,
    0.84,
    0.02,
    ([a, b], f, t): Mark => ({ kind: 'line', pts: [a, b], colour: 'mesh', width: 0.9, from: f, to: t }),
  ),
  ...staggered(posts(FAR), 0.54, 0.7, 0.04, ([a, b], f, t): Mark => ({ kind: 'line', pts: [a, b], colour: 'post', width: 1.8, from: f, to: t })),
  ...staggered(FAR, 0.64, 0.76, 0.05, (pn, f, t): Mark => ({ kind: 'line', pts: segment(at(pn, 0, pn.top), at(pn, 1, pn.top)), colour: 'post', width: 1.8, from: f, to: t })),
  // the turf, its far half in the walls' shade, the lines
  { kind: 'fill', pts: TURF, colour: 'turf', at: 0.26 },
  {
    kind: 'fill',
    pts: [
      [0, 10.6, 0],
      [10, 10.6, 0],
      [10, 20, 0],
      [0, 20, 0],
    ],
    colour: 'turfShade',
    at: 0.3,
  },
  ...LINES.map(([a, b], i): Mark => ({ kind: 'line', pts: [a, b], colour: 'line', width: 3, from: 0.3 + i * 0.06, to: 0.36 + i * 0.06 })),
  // the net
  {
    kind: 'fill',
    pts: [[0, 10, 0], [10, 10, 0], ...[...NET_TOP].reverse()],
    colour: 'netMesh',
    at: 0.54,
  },
  ...[0, 10].map((x, i): Mark => ({ kind: 'line', pts: [[x, 10, 0], [x, 10, 1]], colour: 'post', width: 2.4, from: 0.46 + i * 0.01, to: 0.48 + i * 0.01 })),
  { kind: 'line', pts: NET_TOP, colour: 'netBand', width: 3, from: 0.48, to: 0.54 },
  // near walls: lighter glass between us and the court
  ...NEAR.filter((p) => p.glass).map((pn): Mark => ({ kind: 'fill', pts: panelShape(pn), colour: 'glassNear', at: 0.95 })),
  ...staggered(
    NEAR.filter((p) => !p.glass).flatMap((p) => meshLines(p, 0.7)),
    0.9,
    0.99,
    0.02,
    ([a, b], f, t): Mark => ({ kind: 'line', pts: [a, b], colour: 'mesh', width: 0.8, from: f, to: t }),
  ),
  ...staggered(posts(NEAR), 0.8, 0.9, 0.04, ([a, b], f, t): Mark => ({ kind: 'line', pts: [a, b], colour: 'post', width: 2.4, from: f, to: t })),
  ...staggered(NEAR, 0.86, 0.95, 0.04, (pn, f, t): Mark => ({ kind: 'line', pts: segment(at(pn, 0, pn.top), at(pn, 1, pn.top)), colour: 'post', width: 2.4, from: f, to: t })),
  // light on the far glass only: on the near glass it would cross the turf like a stray line
  ...glints(FAR, 0.95, 1),
  // pen paths, on top while they are being drawn
  outline(APRON, 0, 0.1, 1.2),
  outline(TURF, 0.08, 0.26),
];

// ---------------------------------------------------------------- painting
type Fit = { k: number; ox: number; oy: number; unit: number };
const FIT_POINTS: V3[] = [...APRON, ...TURF.map(([x, y]): V3 => [x, y, 4])];
export function fitCourt(w: number, h: number): Fit {
  const pts = FIT_POINTS.map(raw);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const k = Math.min(w / (x1 - x0), h / (y1 - y0)) * 0.96;
  return { k, ox: (w - (x1 - x0) * k) / 2 - x0 * k, oy: (h - (y1 - y0) * k) / 2 - y0 * k, unit: Math.max(0.6, Math.min(1.6, ((x1 - x0) * k) / 620)) };
}
const project = (f: Fit, v: V3): P => {
  const [a, b] = raw(v);
  return [a * f.k + f.ox, b * f.k + f.oy];
};

/** The first part of a polyline, `t` of its length. */
function partial(pts: P[], t: number): P[] {
  if (t >= 1) return pts;
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  let left = lens.reduce((a, b) => a + b, 0) * t;
  const out: P[] = [pts[0]];
  for (let i = 0; i < lens.length; i++) {
    if (left >= lens[i]) {
      out.push(pts[i + 1]);
      left -= lens[i];
      continue;
    }
    const u = lens[i] ? left / lens[i] : 0;
    out.push([pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u]);
    break;
  }
  return out;
}

/** How much of a mark shows at this progress: 0 none, 1 all. */
export function markShown(m: Mark, progress: number): number {
  if (m.kind === 'fill') return progress >= m.at ? 1 : 0;
  if (m.until !== undefined && progress >= m.until) return 0;
  if (progress <= m.from) return 0;
  return Math.min(1, (progress - m.from) / Math.max(1e-6, m.to - m.from));
}

/** Paint the court at `progress` (0..1) into a w x h area; the context's transform maps CSS pixels. */
export function drawCourtSketch(c: CanvasRenderingContext2D, w: number, h: number, progress: number, pal: CourtSketchPalette) {
  const f = fitCourt(w, h);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const m of MARKS) {
    const shown = markShown(m, progress);
    if (shown <= 0) continue;
    const pts = m.pts.map((v) => project(f, v));
    if (m.kind === 'fill') {
      c.fillStyle = pal[m.colour];
      c.beginPath();
      pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
      c.fill();
    } else {
      const line = partial(pts, shown);
      c.strokeStyle = pal[m.colour];
      c.lineWidth = m.width * f.unit;
      c.beginPath();
      line.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.stroke();
    }
  }
}
