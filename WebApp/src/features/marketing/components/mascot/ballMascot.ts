/**
 * SportVenue's mascot: a padel/tennis ball in a brand-green headband, wristbands
 * and sneakers, drawn flat (brand fills, one shade crescent, no outline).
 *
 * Pure drawing: the same pose and palette always paint the same pixels. Units
 * are "mascot units" with the feet at (0, 0) and the ball (radius 100) centred
 * at (0, -190) at rest; the caller sets the canvas transform.
 */

export type P = [number, number];
export type Eyes = 'open' | 'shut' | 'happy';
export type Mouth = 'smile' | 'grin' | 'o' | 'flat' | 'wobble';
export type Brows = 'neutral' | 'up' | 'worried';

export type MascotPose = {
  /** Whole figure up (a jump), units. */
  lift: number;
  /** Vertical squash about the feet, <= 1. */
  squash: number;
  /** Ball and arms up or down (breathing, a nod), units. */
  bob: number;
  /** Ball sideways (a head-shake), units. */
  sway: number;
  /** Ball rotation, radians. */
  tilt: number;
  /** Eyes inside the face, units (about 7 at most). */
  look: P;
  /** 0 open .. 1 closed, for open eyes only. */
  blink: number;
  eyes: Eyes;
  /** The right eye, when it differs (a peek). */
  eyeR?: Eyes;
  brows: Brows;
  mouth: Mouth;
  blush: number;
  /** Hand centres relative to the ball centre, units. */
  handL: P;
  handR: P;
  /** Headband tails, radians of flutter. */
  tails: number;
};

export type MascotPalette = {
  ball: string;
  ballShade: string;
  ballLight: string;
  seam: string;
  band: string;
  bandDark: string;
  bandStripe: string;
  limb: string;
  hand: string;
  handShade: string;
  /** A hairline round the hands, for light backgrounds where a white mitten would vanish. */
  handEdge?: string;
  shoe: string;
  sole: string;
  face: string;
  mouthIn: string;
  cheek: string;
  shadow: string;
};

const BALL_Y = -190;
const R = 100;
export const FACE_Y = BALL_Y + 12;

/** Hands at rest, hanging by the hips (relative to the ball centre). */
export const REST_L: P = [-122, 110];
export const REST_R: P = [122, 110];

export const restPose = (): MascotPose => ({
  lift: 0,
  squash: 1,
  bob: 0,
  sway: 0,
  tilt: 0,
  look: [0, 0],
  blink: 0,
  eyes: 'open',
  brows: 'neutral',
  mouth: 'smile',
  blush: 0.6,
  handL: [...REST_L],
  handR: [...REST_R],
  tails: 0,
});

const oval = (cx: number, cy: number, rx: number, ry: number, n = 24): P[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
  });
const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 8): P[] =>
  Array.from({ length: n }, (_, i) => {
    const a = a0 + (i / (n - 1)) * (a1 - a0);
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
  });

// Ball-local geometry (ball centre at the origin).
const BAND: P[] = [
  ...Array.from({ length: 13 }, (_, i): P => {
    const x = -82 + (i * 164) / 12;
    return [x, -56 + 7 * (1 - (x / 83) ** 2)];
  }),
  ...Array.from({ length: 13 }, (_, i): P => {
    const x = 95 - (i * 190) / 12;
    return [x, -30 + 9 * (1 - (x / 95) ** 2)];
  }),
];
const KNOT: P = [92, -42];
const TAIL1: P[] = [
  [90, -48],
  [122, -68],
  [154, -62],
  [128, -48],
  [96, -40],
];
const TAIL2: P[] = [
  [92, -36],
  [128, -34],
  [152, -14],
  [120, -22],
  [94, -30],
];
const SEAM_L = arc(-150, 0, 98, 98, -0.229 * Math.PI, 0.229 * Math.PI, 10);
const SEAM_R = arc(150, 0, 98, 98, 0.771 * Math.PI, 1.229 * Math.PI, 10);
const SHOULDER_L: P = [-88, 40];
const SHOULDER_R: P = [88, 40];
const HIP_L: P = [-34, 90];
const HIP_R: P = [34, 90];
const SHOE: P[] = [
  [-24, -4],
  [-20, -17],
  [-4, -23],
  [10, -19],
  [24, -12],
  [32, -4],
  [30, 4],
  [-24, 4],
];
const SOLE: P[] = [
  [-25, -1],
  [31, -2],
  [32, 2],
  [30, 5],
  [-24, 5],
];

type Ctx = CanvasRenderingContext2D;

const path = (c: Ctx, pts: P[], close = true) => {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  if (close) c.closePath();
};
const fill = (c: Ctx, pts: P[], color: string, alpha = 1) => {
  c.globalAlpha = alpha;
  c.fillStyle = color;
  path(c, pts);
  c.fill();
  c.globalAlpha = 1;
};
const stroke = (c: Ctx, pts: P[], width: number, color: string, alpha = 1) => {
  c.globalAlpha = alpha;
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  path(c, pts, false);
  c.stroke();
  c.globalAlpha = 1;
};
/** A noodle limb from a to b, its elbow pushed away from `away` so it bends outward. */
const noodle = (a: P, b: P, away: P, bend: number): P[] => {
  const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const dx = m[0] - away[0];
  const dy = m[1] - away[1];
  const l = Math.hypot(dx, dy) || 1;
  const k = Math.hypot(b[0] - a[0], b[1] - a[1]) * bend;
  const e: P = [m[0] + (dx / l) * k, m[1] + (dy / l) * k];
  // a quadratic through the elbow, sampled
  return Array.from({ length: 9 }, (_, i): P => {
    const t = i / 8;
    const u = 1 - t;
    return [u * u * a[0] + 2 * u * t * (2 * e[0] - (a[0] + b[0]) / 2) + t * t * b[0], u * u * a[1] + 2 * u * t * (2 * e[1] - (a[1] + b[1]) / 2) + t * t * b[1]];
  });
};
const along = (pts: P[], t: number): P => {
  const n = (pts.length - 1) * t;
  const i = Math.min(pts.length - 2, Math.floor(n));
  const f = n - i;
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
};
const turn = (pts: P[], o: P, a: number): P[] => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return pts.map(([x, y]) => [o[0] + (x - o[0]) * c - (y - o[1]) * s, o[1] + (x - o[0]) * s + (y - o[1]) * c]);
};

function drawEye(c: Ctx, at: P, kind: Eyes, blink: number, look: P, pal: MascotPalette, side: number) {
  const [x, y] = at;
  if (kind === 'open') {
    const k = 1 - Math.min(1, Math.max(0, blink)) * 0.92;
    if (k < 0.2) {
      stroke(c, arc(x, y - 2, 10, 5, 0.1 * Math.PI, 0.9 * Math.PI, 7), 4.5, pal.face);
      return;
    }
    fill(c, oval(x + look[0], y + look[1], 10, 14 * k, 20), pal.face);
    if (k > 0.5) fill(c, oval(x + look[0] - 3, y + look[1] - 5 * k, 3.6, 3.6, 10), '#ffffff');
  } else if (kind === 'happy') {
    stroke(c, arc(x, y + 4, 11, 10, 1.1 * Math.PI, 1.9 * Math.PI, 8), 5, pal.face);
  } else {
    // squeezed tight: a chevron pointing at the nose
    stroke(
      c,
      [
        [x - side * 9, y - 9],
        [x + side * 7, y],
        [x - side * 9, y + 8],
      ],
      5,
      pal.face,
    );
  }
}

function drawFace(c: Ctx, p: MascotPose, pal: MascotPalette) {
  const lx = p.look[0];
  const ly = p.look[1];
  [-1, 1].forEach((s) => fill(c, oval(s * 58 + lx * 0.4, 38 + ly * 0.3, 13, 7, 16), pal.cheek, 0.5 * p.blush));
  const eye = (s: number): P => [s * 32 + lx * 0.45, 12 + ly * 0.35];
  drawEye(c, eye(-1), p.eyes, p.blink, [lx * 0.55, ly * 0.65], pal, -1);
  drawEye(c, eye(1), p.eyeR ?? p.eyes, p.blink, [lx * 0.55, ly * 0.65], pal, 1);
  [-1, 1].forEach((s) => {
    const [x, y] = eye(s);
    if (p.brows === 'up') stroke(c, arc(x, y - 16, 12, 9, 1.2 * Math.PI, 1.8 * Math.PI, 6), 4.5, pal.face);
    else if (p.brows === 'worried')
      // inner ends raised
      stroke(
        c,
        [
          [x - s * 13, y - 27],
          [x + s * 9, y - 19],
        ],
        4.5,
        pal.face,
      );
    else stroke(c, arc(x, y - 12, 11, 7, 1.25 * Math.PI, 1.75 * Math.PI, 6), 4.5, pal.face, 0.9);
  });
  const mx = lx * 0.5;
  const my = 40 + ly * 0.4;
  if (p.mouth === 'smile') stroke(c, arc(mx, my - 6, 18, 12, 0.12 * Math.PI, 0.88 * Math.PI, 8), 5, pal.face);
  else if (p.mouth === 'grin') {
    const d: P[] = [...arc(mx, my - 8, 22, 18, 0, Math.PI, 12)];
    fill(c, d, pal.mouthIn);
    fill(c, oval(mx, my + 5, 9, 4, 12), '#e0796b');
    stroke(c, [...d, d[0]], 3, pal.face);
  } else if (p.mouth === 'o') fill(c, oval(mx, my + 2, 7, 9, 14), pal.mouthIn);
  else if (p.mouth === 'flat')
    stroke(
      c,
      [
        [mx - 10, my + 2],
        [mx + 10, my + 2],
      ],
      5,
      pal.face,
    );
  else
    stroke(
      c,
      Array.from({ length: 9 }, (_, i): P => [mx - 16 + i * 4, my + 2 + Math.sin(i * 1.4) * 3]),
      4.5,
      pal.face,
    );
}

function drawMitten(c: Ctx, h: P, toward: P, pal: MascotPalette) {
  const a = Math.atan2(toward[1] - h[1], toward[0] - h[0]);
  const thumb: P = [h[0] + Math.cos(a + 1.3) * 18, h[1] + Math.sin(a + 1.3) * 18];
  const shape = oval(h[0], h[1], 18, 17, 22);
  fill(c, shape, pal.handShade);
  fill(c, oval(thumb[0], thumb[1], 7, 7, 10), pal.handShade);
  c.save();
  path(c, shape);
  c.clip();
  fill(c, oval(h[0] - 4, h[1] - 5, 18, 17, 22), pal.hand);
  c.restore();
  fill(c, oval(thumb[0] - 1.5, thumb[1] - 1.5, 5.5, 5.5, 10), pal.hand);
  if (pal.handEdge) {
    stroke(c, [...shape, shape[0]], 1.6, pal.handEdge, 0.8);
  }
}

/** Paint the mascot in its pose. The context's transform maps mascot units to pixels. */
export function drawBallMascot(c: Ctx, p: MascotPose, pal: MascotPalette) {
  c.save();
  // squash about the feet, then the jump
  c.translate(0, -p.lift);
  c.scale(1, p.squash);
  const centre: P = [p.sway, BALL_Y + p.bob];
  const toWorld = (pts: P[]): P[] =>
    turn(
      pts.map(([x, y]) => [x + centre[0], y + centre[1]]),
      centre,
      p.tilt,
    );
  const at = (pt: P): P => toWorld([pt])[0];

  // ground shadow (it stays on the ground and shrinks as the ball rises)
  c.save();
  c.scale(1, 1 / p.squash);
  c.translate(0, p.lift);
  const k = Math.max(0.5, 1 - p.lift / 160);
  fill(c, oval(0, 3, 84 * k, 11 * k, 28), pal.shadow);
  c.restore();

  // legs and sneakers
  const footL: P = [-42, -18];
  const footR: P = [42, -18];
  stroke(c, noodle(at(HIP_L), footL, [0, -60], 0.04), 11, pal.limb);
  stroke(c, noodle(at(HIP_R), footR, [0, -60], 0.04), 11, pal.limb);
  [
    [footL, -1],
    [footR, 1],
  ].forEach(([f, dir]) => {
    const foot = f as P;
    const shoe = SHOE.map(([x, y]): P => [foot[0] + x * (dir as number), foot[1] + 14 + y]);
    fill(c, shoe, pal.shoe);
    fill(c, SOLE.map(([x, y]): P => [foot[0] + x * (dir as number), foot[1] + 14 + y]), pal.sole);
  });

  // the ball: shade first, the lit colour pushed toward the light, a lifted highlight
  const ball = toWorld(oval(0, 0, R, R, 56));
  fill(c, ball, pal.ballShade);
  c.save();
  path(c, ball);
  c.clip();
  fill(c, oval(centre[0] - 16, centre[1] - 18, R, R, 56), pal.ball);
  fill(c, oval(centre[0] - 42, centre[1] - 50, 30, 18, 20), pal.ballLight, 0.9);
  c.restore();
  stroke(c, toWorld(SEAM_L), 6, pal.seam);
  stroke(c, toWorld(SEAM_R), 6, pal.seam);

  // headband: the tails flutter about the knot, behind the band
  const knot = KNOT;
  fill(c, toWorld(turn(TAIL2, knot, p.tails * 0.8)), pal.bandDark);
  fill(c, toWorld(turn(TAIL1, knot, -p.tails)), pal.band);
  fill(c, toWorld(BAND), pal.band);
  stroke(c, toWorld(BAND.slice(2, 11).map(([x, y]): P => [x, y + 13])), 3, pal.bandStripe, 0.8);

  // face, on the ball
  c.save();
  c.translate(centre[0], centre[1]);
  c.rotate(p.tilt);
  drawFace(c, p, pal);
  c.restore();

  // arms in front, wristbands, mittens
  (
    [
      [SHOULDER_L, p.handL],
      [SHOULDER_R, p.handR],
    ] as [P, P][]
  ).forEach(([sh, hand]) => {
    const a = at(sh);
    const h = at(hand);
    const arm = noodle(a, h, centre, 0.16);
    stroke(c, arm, 9, pal.limb);
    stroke(c, [along(arm, 0.74), along(arm, 0.9)], 15, pal.band);
    drawMitten(c, h, along(arm, 0.7), pal);
  });
  c.restore();
}

/** Bounds of every pose, in mascot units, for fitting the figure to a canvas. */
export const MASCOT_BOUNDS = { x0: -180, x1: 180, y0: -330, y1: 14 };

export const PALETTES: Record<'ink' | 'light' | 'dark', MascotPalette> = {
  ink: {
    ball: '#d9e84f',
    ballShade: '#b3c53b',
    ballLight: '#f0f6ad',
    seam: '#fbfaf3',
    band: '#2fbf71',
    bandDark: '#178a50',
    bandStripe: '#ffffff',
    limb: '#e6e1d4',
    hand: '#f3f1ee',
    handShade: '#d2ccbe',
    shoe: '#2fbf71',
    sole: '#f3f1ee',
    face: '#141413',
    mouthIn: '#3a1e1a',
    cheek: '#f2a48a',
    shadow: 'rgba(0,0,0,0.38)',
  },
  light: {
    ball: '#d4e443',
    ballShade: '#a9bb31',
    ballLight: '#eef5a4',
    seam: '#ffffff',
    band: '#1f9d5f',
    bandDark: '#0b7a4b',
    bandStripe: '#ffffff',
    limb: '#3b3934',
    hand: '#ffffff',
    handShade: '#ddd7ca',
    handEdge: '#b9b2a3',
    shoe: '#1f9d5f',
    sole: '#ffffff',
    face: '#141413',
    mouthIn: '#3a1e1a',
    cheek: '#f2a48a',
    shadow: 'rgba(20,20,19,0.13)',
  },
  dark: {
    ball: '#d9e84f',
    ballShade: '#b3c53b',
    ballLight: '#f0f6ad',
    seam: '#fbfaf3',
    band: '#3dd68c',
    bandDark: '#1f9d5f',
    bandStripe: '#ffffff',
    limb: '#e6e1d4',
    hand: '#f3f1ee',
    handShade: '#d2ccbe',
    shoe: '#3dd68c',
    sole: '#f3f1ee',
    face: '#141413',
    mouthIn: '#3a1e1a',
    cheek: '#f2a48a',
    shadow: 'rgba(0,0,0,0.45)',
  },
};
