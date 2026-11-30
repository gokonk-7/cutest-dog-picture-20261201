// Cutest Dog Picture Showdown — entry generator.
// Concept: "Sunflower Nap" — a tiny fluffy puppy curled asleep inside a
// giant sunflower bloom. One clear subject, warm soft light, no text.
// Pure Node stdlib (node:fs, node:zlib). Deterministic: fixed seed, no
// randomness from the environment, no network, no file reads.
// Writes /output/entry.png (1024x1024, < 1 MiB).

import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

// ---------------------------------------------------------------------------
// Deterministic PRNG (mulberry32) — fixed seed so every run is identical.
// ---------------------------------------------------------------------------
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261201);

// ---------------------------------------------------------------------------
// Canvas: renders at 2x (2048) then box-downsamples to 1024 for smooth edges.
// ---------------------------------------------------------------------------
const SS = 2; // supersample factor
const W = 1024 * SS;
const H = 1024 * SS;
const buf = new Float32Array(W * H * 3); // linear-ish RGB, 0..255

type RGB = [number, number, number];

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

// Blend src colour over the pixel with coverage*alpha.
function blend(px: number, r: number, g: number, b: number, a: number): void {
  if (a <= 0) return;
  if (a > 1) a = 1;
  const i = px * 3;
  const inv = 1 - a;
  buf[i] = buf[i] * inv + r * a;
  buf[i + 1] = buf[i + 1] * inv + g * a;
  buf[i + 2] = buf[i + 2] * inv + b * a;
}

// Smoothstep helper.
function sstep(t: number): number {
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

// Filled ellipse (optionally rotated), with a soft edge of `soft` px.
// Colour may be a function of (x, y) for gradients.
function ellipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  color: RGB | ((x: number, y: number) => RGB),
  alpha: number,
  soft = 1.5,
): void {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const x0 = Math.max(0, Math.floor(cx - rx - soft - 2));
  const x1 = Math.min(W - 1, Math.ceil(cx + rx + soft + 2));
  const y0 = Math.max(0, Math.floor(cy - ry - soft - 2));
  const y1 = Math.min(H - 1, Math.ceil(cy + ry + soft + 2));
  // Bounding radius in the rotated frame is over-approximated by using the
  // larger of rx/ry for the box; the loop below tests the true ellipse.
  const bx0 = Math.max(0, Math.floor(cx - Math.max(rx, ry) - soft - 2));
  const bx1 = Math.min(W - 1, Math.ceil(cx + Math.max(rx, ry) + soft + 2));
  const by0 = Math.max(0, Math.floor(cy - Math.max(rx, ry) - soft - 2));
  const by1 = Math.min(H - 1, Math.ceil(cy + Math.max(rx, ry) + soft + 2));
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      const d = (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry);
      if (d > 1.05) continue;
      // Distance to the edge in pixels, approximated along the gradient.
      const edge = (1 - Math.sqrt(d)) * Math.min(rx, ry);
      const cov = sstep((edge + soft * 0.5) / soft);
      if (cov <= 0) continue;
      const c =
        typeof color === "function" ? color(x, y) : (color as RGB);
      blend(y * W + x, c[0], c[1], c[2], alpha * cov);
    }
  }
  void x0; void x1; void y0; void y1;
}

function circle(
  cx: number,
  cy: number,
  r: number,
  color: RGB | ((x: number, y: number) => RGB),
  alpha: number,
  soft = 1.5,
): void {
  ellipse(cx, cy, r, r, 0, color, alpha, soft);
}

// Axis-aligned rounded rectangle via four circles + two rects, approximated
// by many small ellipses is wasteful; use a distance-field fill instead.
function roundRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: RGB,
  alpha: number,
  soft = 1.5,
): void {
  const x0 = Math.max(0, Math.floor(x - soft - 1));
  const x1 = Math.min(W - 1, Math.ceil(x + w + soft + 1));
  const y0 = Math.max(0, Math.floor(y - soft - 1));
  const y1 = Math.min(H - 1, Math.ceil(y + h + soft + 1));
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const px = xx + 0.5;
      const py = yy + 0.5;
      const qx = Math.max(x + r - px, 0, px - (x + w - r));
      const qy = Math.max(y + r - py, 0, py - (y + h - r));
      const d = Math.hypot(qx, qy) - r;
      const cov = sstep((-d + soft * 0.5) / soft);
      if (cov <= 0) continue;
      blend(yy * W + xx, color[0], color[1], color[2], alpha * cov);
    }
  }
}

// A thick smooth stroke along an arc, drawn as a chain of small circles.
function arcStroke(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  width: number,
  color: RGB,
  alpha: number,
): void {
  const steps = Math.max(8, Math.ceil(Math.abs(a1 - a0) * r / (width * 0.45)));
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    circle(cx + Math.cos(a) * r, cy + Math.sin(a) * r, width / 2, color, alpha, 1.2);
  }
}

// A thick smooth stroke along a quadratic bezier.
function bezierStroke(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  width: number,
  color: RGB,
  alpha: number,
): void {
  const len = Math.hypot(p2[0] - p0[0], p2[1] - p0[1]) + Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const steps = Math.max(10, Math.ceil(len / (width * 0.4)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0];
    const y = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1];
    circle(x, y, width / 2, color, alpha, 1.2);
  }
}

// Linear interpolation between two colours.
function lerpColor(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// ---------------------------------------------------------------------------
// Palette (all values at 2x scale; coordinates below are in 1024-space * SS)
// ---------------------------------------------------------------------------
const S = SS; // scale helper: multiply 1024-space coords by S
const CREAM: RGB = [247, 227, 192];
const CREAM_LIGHT: RGB = [252, 240, 214];
const CREAM_SHADE: RGB = [232, 199, 149];
const CREAM_DEEP: RGB = [217, 168, 108];
const EAR_BROWN: RGB = [201, 138, 94];
const NOSE: RGB = [150, 74, 58];
const NOSE_DARK: RGB = [120, 56, 44];
const EYE_LINE: RGB = [74, 48, 32];
const BLUSH: RGB = [244, 168, 150];
const GOLD: RGB = [245, 166, 35];
const GOLD_LIGHT: RGB = [255, 201, 60];
const GOLD_DEEP: RGB = [232, 145, 45];
const DISC: RGB = [107, 66, 38];
const DISC_LIGHT: RGB = [138, 90, 51];
const DISC_DARK: RGB = [74, 44, 23];
const LEAF: RGB = [122, 168, 96];
const LEAF_DARK: RGB = [96, 140, 74];

// ---------------------------------------------------------------------------
// 1. Background: warm vertical gradient + soft glow + gentle bokeh.
// ---------------------------------------------------------------------------
for (let y = 0; y < H; y++) {
  const t = y / (H - 1);
  const top: RGB = [255, 243, 223];
  const mid: RGB = [255, 228, 186];
  const bot: RGB = [255, 214, 158];
  const c = t < 0.55 ? lerpColor(top, mid, t / 0.55) : lerpColor(mid, bot, (t - 0.55) / 0.45);
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3;
    buf[i] = c[0];
    buf[i + 1] = c[1];
    buf[i + 2] = c[2];
  }
}
// Warm glow from the upper left (the sun).
for (let y = 0; y < H; y += 2) {
  for (let x = 0; x < W; x += 2) {
    const dx = (x - 300 * S) / (900 * S);
    const dy = (y - 220 * S) / (900 * S);
    const d = Math.sqrt(dx * dx + dy * dy);
    const g = Math.max(0, 1 - d);
    const a = g * g * 0.35;
    if (a <= 0.002) continue;
    for (let yy = y; yy < Math.min(H, y + 2); yy++)
      for (let xx = x; xx < Math.min(W, x + 2); xx++)
        blend(yy * W + xx, 255, 250, 225, a);
  }
}
// Soft bokeh dots, low alpha, out of focus.
const bokeh: Array<[number, number, number, RGB, number]> = [
  [180, 180, 46, [255, 214, 140], 0.35],
  [880, 150, 34, [255, 200, 120], 0.3],
  [940, 330, 52, [255, 224, 160], 0.28],
  [90, 420, 30, [255, 205, 130], 0.28],
  [860, 830, 40, [255, 210, 140], 0.25],
  [130, 850, 36, [255, 205, 130], 0.22],
];
for (const [bx, by, br, bc, ba] of bokeh) {
  circle(bx * S, by * S, br * S, bc, ba, 6);
}

// ---------------------------------------------------------------------------
// 2. Soft ground shadow + leaves peeking in at the bottom corners.
// ---------------------------------------------------------------------------
ellipse(512 * S, 930 * S, 330 * S, 46 * S, 0, [122, 74, 34], 0.16, 14);
ellipse(120 * S, 1005 * S, 110 * S, 44 * S, -0.5, LEAF_DARK, 0.8, 3);
ellipse(75 * S, 985 * S, 88 * S, 34 * S, -0.9, LEAF, 0.85, 3);
ellipse(920 * S, 1005 * S, 110 * S, 44 * S, 0.5, LEAF_DARK, 0.8, 3);
ellipse(965 * S, 980 * S, 84 * S, 32 * S, 0.9, LEAF, 0.85, 3);

// ---------------------------------------------------------------------------
// 3. The giant sunflower: two rings of petals, then the brown disc.
// ---------------------------------------------------------------------------
const FX = 512 * S;
const FY = 560 * S;

// Outer ring: 18 long petals.
for (let i = 0; i < 18; i++) {
  const ang = (i / 18) * Math.PI * 2 + 0.06;
  const len = 300 * S;
  const wid = 62 * S;
  const cx = FX + Math.cos(ang) * (len * 0.62);
  const cy = FY + Math.sin(ang) * (len * 0.62);
  const shade = i % 2 === 0 ? GOLD : GOLD_DEEP;
  ellipse(cx, cy, len / 2, wid / 2, ang, shade, 1, 3);
}
// Inner ring: 18 shorter, brighter petals offset by half a step.
for (let i = 0; i < 18; i++) {
  const ang = (i / 18) * Math.PI * 2 + 0.06 + Math.PI / 18;
  const len = 245 * S;
  const wid = 56 * S;
  const cx = FX + Math.cos(ang) * (len * 0.6);
  const cy = FY + Math.sin(ang) * (len * 0.6);
  ellipse(cx, cy, len / 2, wid / 2, ang, GOLD_LIGHT, 1, 3);
}
// Petal centre veins: subtle darker line down each outer petal.
for (let i = 0; i < 18; i++) {
  const ang = (i / 18) * Math.PI * 2 + 0.06;
  const x0 = FX + Math.cos(ang) * 150 * S;
  const y0 = FY + Math.sin(ang) * 150 * S;
  const x1 = FX + Math.cos(ang) * 285 * S;
  const y1 = FY + Math.sin(ang) * 285 * S;
  bezierStroke(
    [x0, y0],
    [(x0 + x1) / 2, (y0 + y1) / 2],
    [x1, y1],
    3 * S,
    [214, 128, 30],
    0.25,
  );
}

// Disc: radial gradient brown, darker at the rim, lighter toward centre-top.
circle(FX, FY, 235 * S, (x, y) => {
  const dx = (x - FX) / (235 * S);
  const dy = (y - FY) / (235 * S);
  const d = Math.min(1, Math.sqrt(dx * dx + dy * dy));
  const lit = Math.max(0, 1 - Math.hypot(dx + 0.15, dy + 0.2));
  const base = lerpColor(DISC_DARK, DISC, d);
  return lerpColor(base, DISC_LIGHT, lit * 0.45);
}, 1, 3);

// Seed dots: deterministic spiral of small darker/lighter dots on the disc.
for (let i = 0; i < 340; i++) {
  const t = i / 340;
  const r = 28 * S + t * 185 * S;
  const a = i * 2.39996; // golden angle
  const x = FX + Math.cos(a) * r;
  const y = FY + Math.sin(a) * r;
  const rr = (3.2 + 2.4 * rand()) * S;
  const c = rand() < 0.55 ? DISC_DARK : [160, 107, 63];
  circle(x, y, rr, c, 0.5, 1);
}

// ---------------------------------------------------------------------------
// 4. The puppy, curled asleep in the bloom.
//    Layout (1024 space): body ball centred (512, 640), head resting on
//    paws at (512, 545). Fluffy cream fur, closed eyes, pink nose.
// ---------------------------------------------------------------------------
const PX = 512 * S;
const PY = 640 * S;

// Tail: a thick curl hugging the lower-right edge of the body.
arcStroke(PX + 132 * S, PY + 52 * S, 56 * S, -0.6, 2.4, 26 * S, CREAM_SHADE, 1);
arcStroke(PX + 132 * S, PY + 52 * S, 56 * S, -0.6, 2.4, 19 * S, CREAM, 1);
circle(PX + 172 * S, PY + 92 * S, 15 * S, CREAM_LIGHT, 1, 2);

// Haunch / back leg bump on the left of the body.
ellipse(PX - 108 * S, PY + 42 * S, 74 * S, 58 * S, -0.35, CREAM_SHADE, 1, 4);
ellipse(PX - 104 * S, PY + 34 * S, 62 * S, 48 * S, -0.35, CREAM, 1, 4);

// Body: big fluffy ball. Fluff = ring of small overlapping circles.
function fluffBall(cx: number, cy: number, rx: number, ry: number, base: RGB, light: RGB, fluffN = 46, fluffR = 1): void {
  ellipse(cx, cy, rx, ry, 0, base, 1, 5);
  // Lighter top-left sheen.
  ellipse(cx - rx * 0.22, cy - ry * 0.3, rx * 0.72, ry * 0.6, -0.2, light, 0.55, 8);
  // Fluffy rim: small circles around the outline.
  const n = fluffN;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const wob = 1 + 0.06 * Math.sin(a * 7 + 1.3);
    const x = cx + Math.cos(a) * rx * wob;
    const y = cy + Math.sin(a) * ry * wob;
    const rr = (10 + 7 * rand()) * S * fluffR;
    circle(x, y, rr, i % 3 === 0 ? light : base, 1, 2);
  }
}
fluffBall(PX, PY, 168 * S, 128 * S, CREAM, CREAM_LIGHT);

// Back shading under the head (soft crescent where head meets body).
ellipse(PX, PY - 78 * S, 120 * S, 42 * S, 0, CREAM_SHADE, 0.5, 10);

// Ears first (behind the head): two long floppy ears hanging down beside
// the cheeks, so the silhouette reads "dog" at a glance.
ellipse(PX - 132 * S, PY - 72 * S, 40 * S, 80 * S, 0.32, EAR_BROWN, 1, 4);
ellipse(PX - 128 * S, PY - 66 * S, 27 * S, 62 * S, 0.32, [176, 112, 74], 1, 3);
ellipse(PX + 132 * S, PY - 72 * S, 40 * S, 80 * S, -0.32, EAR_BROWN, 1, 4);
ellipse(PX + 128 * S, PY - 66 * S, 27 * S, 62 * S, -0.32, [176, 112, 74], 1, 3);

// Head: round, slightly squashed, resting low on the paws. A soft rim
// behind it separates the head from the body so the face reads clearly.
const HX = PX;
const HY = 545 * S;
ellipse(HX, HY + 4 * S, 124 * S, 108 * S, 0, CREAM_SHADE, 0.85, 5);
fluffBall(HX, HY, 118 * S, 102 * S, CREAM, CREAM_LIGHT, 30, 0.7);

// Head tuft: three little spikes on top.
for (const [tx, ty, rot] of [
  [-16, -96, -0.35],
  [2, -104, 0],
  [20, -94, 0.35],
] as Array<[number, number, number]>) {
  ellipse(HX + tx * S, HY + ty * S, 12 * S, 26 * S, rot, CREAM_LIGHT, 1, 2);
}

// Muzzle: lighter patch around the nose.
ellipse(HX, HY + 34 * S, 62 * S, 40 * S, 0, [252, 238, 210], 1, 5);

// Closed eyes: gentle downward curves (sleeping, content) + tiny lashes.
bezierStroke([HX - 66 * S, HY - 12 * S], [HX - 46 * S, HY + 2 * S], [HX - 26 * S, HY - 12 * S], 7 * S, EYE_LINE, 1);
bezierStroke([HX + 26 * S, HY - 12 * S], [HX + 46 * S, HY + 2 * S], [HX + 66 * S, HY - 12 * S], 7 * S, EYE_LINE, 1);
// Lashes: two tiny flicks at the outer corner of each eye.
for (const sgn of [-1, 1]) {
  bezierStroke(
    [HX + sgn * 64 * S, HY - 12 * S],
    [HX + sgn * 74 * S, HY - 4 * S],
    [HX + sgn * 80 * S, HY - 12 * S],
    4 * S,
    EYE_LINE,
    0.9,
  );
  bezierStroke(
    [HX + sgn * 60 * S, HY - 16 * S],
    [HX + sgn * 70 * S, HY - 12 * S],
    [HX + sgn * 76 * S, HY - 20 * S],
    4 * S,
    EYE_LINE,
    0.9,
  );
}

// Nose: soft rounded triangle, dark rose-brown with a highlight.
function noseShape(): void {
  // Draw as overlapping circles to form a rounded triangle.
  circle(HX, HY + 22 * S, 17 * S, NOSE, 1, 2);
  ellipse(HX - 12 * S, HY + 30 * S, 12 * S, 10 * S, 0.4, NOSE, 1, 2);
  ellipse(HX + 12 * S, HY + 30 * S, 12 * S, 10 * S, -0.4, NOSE, 1, 2);
  ellipse(HX, HY + 33 * S, 14 * S, 9 * S, 0, NOSE, 1, 2);
  // Shine.
  ellipse(HX - 6 * S, HY + 16 * S, 7 * S, 4.5 * S, -0.4, [232, 170, 150], 0.9, 1.5);
}
noseShape();
// Philtrum + sleepy little mouth.
bezierStroke([HX, HY + 38 * S], [HX, HY + 50 * S], [HX - 2 * S, HY + 56 * S], 4.5 * S, NOSE_DARK, 0.9);
bezierStroke([HX - 2 * S, HY + 56 * S], [HX - 18 * S, HY + 64 * S], [HX - 30 * S, HY + 56 * S], 4.5 * S, NOSE_DARK, 0.85);
bezierStroke([HX - 2 * S, HY + 56 * S], [HX + 16 * S, HY + 64 * S], [HX + 28 * S, HY + 56 * S], 4.5 * S, NOSE_DARK, 0.85);

// Blush: soft pink cheeks.
ellipse(HX - 74 * S, HY + 30 * S, 22 * S, 13 * S, -0.15, BLUSH, 0.5, 6);
ellipse(HX + 74 * S, HY + 30 * S, 22 * S, 13 * S, 0.15, BLUSH, 0.5, 6);

// Front paws tucked right under the chin, resting on the body.
ellipse(HX - 50 * S, HY + 100 * S, 44 * S, 23 * S, 0.08, CREAM_SHADE, 1, 3);
ellipse(HX - 50 * S, HY + 96 * S, 40 * S, 20 * S, 0.08, CREAM, 1, 3);
ellipse(HX + 52 * S, HY + 102 * S, 44 * S, 23 * S, -0.08, CREAM_SHADE, 1, 3);
ellipse(HX + 52 * S, HY + 98 * S, 40 * S, 20 * S, -0.08, CREAM_LIGHT, 1, 3);
// Toe lines on the paws, fanned like real toes.
for (const [px, py, tilt] of [[-62, 96, -0.35], [-50, 98, 0], [-38, 96, 0.35]] as Array<[number, number, number]>) {
  const dx = Math.sin(tilt) * 9 * S;
  bezierStroke([HX + (px - dx * 0.5) * S, HY + (py - 8) * S], [HX + px * S, HY + py * S], [HX + (px + dx * 0.5) * S, HY + (py + 8) * S], 3.5 * S, CREAM_DEEP, 0.65);
}
for (const [px, py, tilt] of [[40, 98, -0.35], [52, 100, 0], [64, 98, 0.35]] as Array<[number, number, number]>) {
  const dx = Math.sin(tilt) * 9 * S;
  bezierStroke([HX + (px - dx * 0.5) * S, HY + (py - 8) * S], [HX + px * S, HY + py * S], [HX + (px + dx * 0.5) * S, HY + (py + 8) * S], 3.5 * S, CREAM_DEEP, 0.65);
}

// A few soft fur strokes on the body for texture.
for (let i = 0; i < 26; i++) {
  const a = rand() * Math.PI * 2;
  const r = 60 + rand() * 95;
  const x = PX + Math.cos(a) * r * S * 1.15;
  const y = PY + Math.sin(a) * r * S * 0.85;
  const len = (10 + rand() * 14) * S;
  const ang = a + Math.PI / 2 + (rand() - 0.5) * 0.6;
  bezierStroke(
    [x, y],
    [x + Math.cos(ang) * len * 0.5, y + Math.sin(ang) * len * 0.5],
    [x + Math.cos(ang) * len, y + Math.sin(ang) * len],
    2.5 * S,
    rand() < 0.5 ? CREAM_SHADE : CREAM_LIGHT,
    0.35,
  );
}

// ---------------------------------------------------------------------------
// 5. Foreground: a couple of drifting petals + one tiny bee (far, soft).
// ---------------------------------------------------------------------------
ellipse(180 * S, 300 * S, 26 * S, 15 * S, -0.6, GOLD_LIGHT, 0.95, 3);
ellipse(180 * S, 300 * S, 20 * S, 10 * S, -0.6, GOLD, 0.6, 2);
ellipse(860 * S, 250 * S, 24 * S, 14 * S, 0.7, GOLD_LIGHT, 0.95, 3);
ellipse(840 * S, 760 * S, 22 * S, 13 * S, 0.4, GOLD, 0.9, 3);
// Tiny bee, top right — small, out of the way, adds life.
circle(830 * S, 190 * S, 14 * S, [255, 201, 60], 1, 2);
ellipse(826 * S, 190 * S, 4 * S, 13 * S, 0, [60, 44, 28], 1, 1.5);
ellipse(836 * S, 190 * S, 4 * S, 13 * S, 0, [60, 44, 28], 1, 1.5);
circle(842 * S, 188 * S, 6 * S, [60, 44, 28], 1, 2);
ellipse(822 * S, 176 * S, 11 * S, 6 * S, -0.6, [255, 255, 255], 0.9, 1.5);
ellipse(836 * S, 174 * S, 11 * S, 6 * S, 0.6, [255, 255, 255], 0.9, 1.5);

// ---------------------------------------------------------------------------
// 6. Vignette: very subtle darkening at the corners.
// ---------------------------------------------------------------------------
for (let y = 0; y < H; y += 2) {
  for (let x = 0; x < W; x += 2) {
    const dx = (x - W / 2) / (W / 2);
    const dy = (y - H / 2) / (H / 2);
    const d = Math.sqrt(dx * dx + dy * dy);
    const a = Math.max(0, d - 0.82) * 0.35;
    if (a <= 0.002) continue;
    for (let yy = y; yy < Math.min(H, y + 2); yy++)
      for (let xx = x; xx < Math.min(W, x + 2); xx++)
        blend(yy * W + xx, 120, 70, 30, a);
  }
}

// ---------------------------------------------------------------------------
// Downsample 2x -> 1024x1024, then encode PNG (filter 0, zlib level 9).
// ---------------------------------------------------------------------------
const OUT_W = 1024;
const OUT_H = 1024;
const rgb = Buffer.alloc(OUT_W * OUT_H * 3);
for (let y = 0; y < OUT_H; y++) {
  for (let x = 0; x < OUT_W; x++) {
    let r = 0, g = 0, b = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const i = ((y * SS + sy) * W + (x * SS + sx)) * 3;
        r += buf[i];
        g += buf[i + 1];
        b += buf[i + 2];
      }
    }
    const o = (y * OUT_W + x) * 3;
    const n = SS * SS;
    rgb[o] = clamp255(Math.round(r / n));
    rgb[o + 1] = clamp255(Math.round(g / n));
    rgb[o + 2] = clamp255(Math.round(b / n));
  }
}

function crc32(data: Buffer): number {
  let table = (crc32 as unknown as { t?: Int32Array }).t;
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    (crc32 as unknown as { t?: Int32Array }).t = table;
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = table[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
  return out;
}

function encodePNG(w: number, h: number, rgbData: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filter byte: none
    rgbData.copy(raw, y * (1 + w * 3) + 1, y * w * 3, (y + 1) * w * 3);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("/output", { recursive: true });
const png = encodePNG(OUT_W, OUT_H, rgb);
writeFileSync("/output/entry.png", png);
console.log(`wrote /output/entry.png (${png.length} bytes, ${OUT_W}x${OUT_H})`);
