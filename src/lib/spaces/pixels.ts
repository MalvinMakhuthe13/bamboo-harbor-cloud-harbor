/**
 * Isibuko Spaces image maths. Pure functions over RGBA buffers, no DOM, so they run in tests.
 *
 * The idea behind every effect: keep the photo's own light. A wall in shadow stays in shadow
 * after it is repainted; the folds of a curtain stay folds after a new fabric goes on.
 */
import type { Finish, Pattern, Pt } from "@/lib/spaces/types";

export type Pixels = { data: Uint8ClampedArray; width: number; height: number };

// ---------- colour ----------

const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function toLinear(byte: number): number {
  return LIN[byte];
}

export function toByte(linear: number): number {
  const c = linear <= 0 ? 0 : linear >= 1 ? 1 : linear;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0").slice(0, 6);
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** CIE Lab for each pixel. Used for "same surface" decisions, which RGB is bad at. */
export function labImage(px: Pixels): { L: Float32Array; A: Float32Array; B: Float32Array } {
  const n = px.width * px.height;
  const L = new Float32Array(n);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const r = LIN[px.data[j]];
    const g = LIN[px.data[j + 1]];
    const b = LIN[px.data[j + 2]];
    const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
    const fx = f(x);
    const fy = f(y);
    const fz = f(z);
    L[i] = 116 * fy - 16;
    A[i] = 500 * (fx - fy);
    B[i] = 200 * (fy - fz);
  }
  return { L, A, B };
}

/** Sobel edge strength on lightness, 0..~100. */
export function edgeImage(L: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1];
      const gy = L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1];
      out[i] = Math.sqrt(gx * gx + gy * gy) / 4;
    }
  }
  return out;
}

// ---------- surface selection ----------

export type GrowOptions = {
  /** 0..1 — how different a pixel may be and still count as the same surface. */
  tolerance: number;
};

/**
 * Tap-to-select: grow a region from the tapped point across pixels of the same surface.
 * Lightness is weighted low so a wall's shadowed corner still joins; colour and strong
 * edges (a window frame, a door, a tyre) stop the growth.
 */
export function growRegion(
  lab: { L: Float32Array; A: Float32Array; B: Float32Array },
  edges: Float32Array,
  w: number,
  h: number,
  seed: Pt,
  opts: GrowOptions,
): Uint8Array {
  const mask = new Uint8Array(w * h);
  const sx = Math.max(0, Math.min(w - 1, Math.round(seed.x)));
  const sy = Math.max(0, Math.min(h - 1, Math.round(seed.y)));
  const t = Math.max(0.02, Math.min(1, opts.tolerance));
  const globalTol = 6 + t * 34; // against the region's average colour
  const stepTol = 2 + t * 9; // between neighbours
  const edgeStop = 6 + t * 26;

  // Seed colour from a small neighbourhood, so one noisy pixel does not decide everything.
  let mL = 0;
  let mA = 0;
  let mB = 0;
  let cnt = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const x = sx + dx;
      const y = sy + dy;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = y * w + x;
      mL += lab.L[i];
      mA += lab.A[i];
      mB += lab.B[i];
      cnt++;
    }
  }
  mL /= cnt;
  mA /= cnt;
  mB /= cnt;

  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const start = sy * w + sx;
  queue[tail++] = start;
  mask[start] = 1;
  let n = 1;
  let sumL = mL;
  let sumA = mA;
  let sumB = mB;

  const dist = (i: number, L: number, A: number, B: number) => {
    const dl = (lab.L[i] - L) * 0.45;
    const da = lab.A[i] - A;
    const db = lab.B[i] - B;
    return Math.sqrt(dl * dl + da * da + db * db);
  };

  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    const y = (i - x) / w;
    const avgL = sumL / n;
    const avgA = sumA / n;
    const avgB = sumB / n;
    for (let k = 0; k < 4; k++) {
      const nx = k === 0 ? x + 1 : k === 1 ? x - 1 : x;
      const ny = k === 2 ? y + 1 : k === 3 ? y - 1 : y;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (mask[j]) continue;
      if (edges[j] > edgeStop) continue;
      if (dist(j, lab.L[i], lab.A[i], lab.B[i]) > stepTol) continue;
      if (dist(j, avgL, avgA, avgB) > globalTol) continue;
      mask[j] = 1;
      queue[tail++] = j;
      sumL += lab.L[j];
      sumA += lab.A[j];
      sumB += lab.B[j];
      n++;
    }
  }
  return mask;
}

/** Close small gaps (texture, noise) and fill pinholes inside the selection. */
export function closeMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  return erode(dilate(mask, w, h, radius), w, h, radius);
}

function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let d = -r; d <= r && !v; d++) {
        const xx = x + d;
        if (xx >= 0 && xx < w && mask[y * w + xx]) v = 1;
      }
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let d = -r; d <= r && !v; d++) {
        const yy = y + d;
        if (yy >= 0 && yy < h && tmp[yy * w + x]) v = 1;
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

function erode(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < inv.length; i++) inv[i] = mask[i] ? 0 : 1;
  const grown = dilate(inv, w, h, r);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = grown[i] ? 0 : 1;
  return out;
}

/** Soft edge (0..1) so the new colour blends into the old one instead of a hard cut. */
export function featherMask(mask: Uint8Array, w: number, h: number, radius: number): Float32Array {
  const src = new Float32Array(w * h);
  for (let i = 0; i < src.length; i++) src[i] = mask[i];
  if (radius <= 0) return src;
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const span = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    for (let x = -r; x <= r; x++) acc += src[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = acc / span;
      acc += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / span;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  // Keep the inside fully covered; only soften the border.
  for (let i = 0; i < out.length; i++) if (mask[i]) out[i] = Math.max(out[i], 0.5 + out[i] * 0.5);
  return out;
}

export function maskArea(mask: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n;
}

/** Paint or erase a round brush stroke into a mask (for touching up the selection). */
export function brush(mask: Uint8Array, w: number, h: number, at: Pt, radius: number, value: 0 | 1) {
  const r2 = radius * radius;
  const x0 = Math.max(0, Math.floor(at.x - radius));
  const x1 = Math.min(w - 1, Math.ceil(at.x + radius));
  const y0 = Math.max(0, Math.floor(at.y - radius));
  const y1 = Math.min(h - 1, Math.ceil(at.y + radius));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x - at.x;
      const dy = y - at.y;
      if (dx * dx + dy * dy <= r2) mask[y * w + x] = value;
    }
  }
}

// ---------- recolour ----------

function luminance(data: Uint8ClampedArray, j: number): number {
  return 0.2126 * LIN[data[j]] + 0.7152 * LIN[data[j + 1]] + 0.0722 * LIN[data[j + 2]];
}

/** Alpha-weighted mean luminance of the selected surface: its "normal" brightness. */
export function meanLuminance(px: Pixels, alpha: Float32Array): number {
  let s = 0;
  let n = 0;
  for (let i = 0, j = 0; i < alpha.length; i++, j += 4) {
    if (alpha[i] < 0.5) continue;
    s += luminance(px.data, j);
    n++;
  }
  return n ? s / n : 0.18;
}

/** Deterministic per-pixel noise in -1..1, for metallic flake. */
function hash(i: number): number {
  let x = (i * 374761393) ^ 0x5bd1e995;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x ^= x >>> 16;
  return ((x & 0xffff) / 0x7fff) - 1;
}

/**
 * Repaint the selected surface. Every pixel keeps its shading relative to the surface's
 * average brightness, so shadows, corners and reflections survive the new colour.
 */
export function recolor(src: Pixels, alpha: Float32Array, hex: string, finish: Finish, out?: Uint8ClampedArray): Uint8ClampedArray {
  const data = out ?? new Uint8ClampedArray(src.data);
  if (out) out.set(src.data);
  const [tr, tg, tb] = hexToRgb(hex).map((v) => LIN[v]);
  const Ym = Math.max(0.01, meanLuminance(src, alpha));
  const k = finish === "matte" ? 0.8 : finish === "metallic" ? 1.25 : finish === "chrome" ? 1.5 : finish === "gloss" ? 1.08 : 1;
  const spec = finish === "matte" ? 0 : finish === "satin" ? 0.25 : finish === "gloss" ? 0.65 : finish === "pearl" ? 0.55 : 0.9;
  const targetY = 0.2126 * tr + 0.7152 * tg + 0.0722 * tb;

  for (let i = 0, j = 0; i < alpha.length; i++, j += 4) {
    const a = alpha[i];
    if (a <= 0.003) continue;
    const Y = luminance(src.data, j);
    const s = Math.min(4, Y / Ym);
    const shade = Math.pow(s, k);
    let r = tr * shade;
    let g = tg * shade;
    let b = tb * shade;

    // Bright spots on the original (sun glare, reflections) stay bright on glossy finishes.
    const hi = Math.max(0, s - 1.2) * spec;
    if (hi > 0) {
      r += hi * (1 - r) * 0.8;
      g += hi * (1 - g) * 0.8;
      b += hi * (1 - b) * 0.8;
    }
    if (finish === "metallic") {
      const flake = 1 + hash(i) * 0.035;
      r *= flake;
      g *= flake;
      b *= flake;
    } else if (finish === "pearl") {
      // A soft colour shift with the angle of light.
      const shift = (s - 1) * 0.12;
      r *= 1 + shift;
      b *= 1 - shift;
    } else if (finish === "chrome") {
      // Chrome mirrors its surroundings: mostly the original light, tinted.
      const grey = Y * 1.15;
      r = r * 0.35 + grey * 0.65;
      g = g * 0.35 + grey * 0.65;
      b = b * 0.35 + grey * 0.65;
    }
    // Very dark targets on very dark originals need a floor, or texture disappears.
    if (targetY < 0.02) {
      const lift = Y * 0.08;
      r += lift;
      g += lift;
      b += lift;
    }
    data[j] = Math.round(src.data[j] * (1 - a) + toByte(r) * a);
    data[j + 1] = Math.round(src.data[j + 1] * (1 - a) + toByte(g) * a);
    data[j + 2] = Math.round(src.data[j + 2] * (1 - a) + toByte(b) * a);
  }
  return data;
}

// ---------- fabric ----------

export type Tile = { data: Float32Array; size: number }; // linear RGB, 3 floats per pixel

/** A seamless pattern tile in linear RGB. */
export function makeTile(pattern: Pattern, hex: string, accentHex: string | undefined, size = 64): Tile {
  const [r0, g0, b0] = hexToRgb(hex).map((v) => LIN[v]);
  const acc = hexToRgb(accentHex ?? shadeHex(hex, pattern === "stripe" || pattern === "check" ? 0.55 : 0.8)).map((v) => LIN[v]);
  const data = new Float32Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let m = 0; // 0 = base colour, 1 = accent
      let lum = 1;
      const u = x / size;
      const v = y / size;
      switch (pattern) {
        case "stripe":
          m = u % 0.5 < 0.18 ? 1 : 0;
          break;
        case "check":
          m = (u % 0.5 < 0.25 ? 1 : 0) ^ (v % 0.5 < 0.25 ? 1 : 0);
          lum = (u * 8) % 1 < 0.5 ? 0.97 : 1.03;
          break;
        case "herringbone": {
          const band = Math.floor(v * 4);
          const dir = band % 2 === 0 ? 1 : -1;
          const t = (u * 8 + dir * v * 8) % 1;
          lum = t < 0.5 ? 0.9 : 1.08;
          break;
        }
        case "linen":
          lum = 0.94 + 0.06 * Math.sin(x * 1.7) * Math.sin(y * 1.3) + hash(y * size + x) * 0.03;
          break;
        case "velvet":
          lum = 0.9 + 0.12 * Math.sin(u * Math.PI * 2 + Math.sin(v * Math.PI * 4)) + hash(x * 31 + y) * 0.02;
          break;
        case "leather": {
          const cell = Math.abs(Math.sin(x * 0.9 + Math.sin(y * 0.7) * 2) * Math.sin(y * 0.8 + Math.sin(x * 0.6) * 2));
          lum = 0.88 + cell * 0.16;
          break;
        }
        case "carbon": {
          const cx = Math.floor(u * 8);
          const cy = Math.floor(v * 8);
          const weave = (cx + cy) % 2 === 0;
          const along = weave ? (u * 8) % 1 : (v * 8) % 1;
          lum = 0.65 + Math.sin(along * Math.PI) * 0.55;
          break;
        }
        default:
          lum = 1;
      }
      const o = (y * size + x) * 3;
      data[o] = (m ? acc[0] : r0) * lum;
      data[o + 1] = (m ? acc[1] : g0) * lum;
      data[o + 2] = (m ? acc[2] : b0) * lum;
    }
  }
  return { data, size };
}

function shadeHex(hex: string, f: number): string {
  const [r, g, b] = hexToRgb(hex);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * f + (f > 1 ? 0 : 255 * (1 - f) * 0.15))));
  return `#${[c(r), c(g), c(b)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Lay a fabric over the selection. The tile is mapped through `toTile` (photo px -> tile
 * units), which can be a perspective, so a pattern on a seat back runs with the seat.
 * The original's folds and shadows are kept as shading.
 */
export function applyFabric(
  src: Pixels,
  alpha: Float32Array,
  tile: Tile,
  toTile: (x: number, y: number) => Pt,
  out?: Uint8ClampedArray,
): Uint8ClampedArray {
  const data = out ?? new Uint8ClampedArray(src.data);
  if (out) out.set(src.data);
  const Ym = Math.max(0.01, meanLuminance(src, alpha));
  const w = src.width;
  const S = tile.size;
  for (let i = 0, j = 0; i < alpha.length; i++, j += 4) {
    const a = alpha[i];
    if (a <= 0.003) continue;
    const x = i % w;
    const y = (i - x) / w;
    const p = toTile(x, y);
    let tx = Math.floor((p.x % 1) * S);
    let ty = Math.floor((p.y % 1) * S);
    if (tx < 0) tx += S;
    if (ty < 0) ty += S;
    const o = (ty * S + tx) * 3;
    const s = Math.min(3, luminance(src.data, j) / Ym);
    const shade = Math.pow(s, 0.9);
    data[j] = Math.round(src.data[j] * (1 - a) + toByte(tile.data[o] * shade) * a);
    data[j + 1] = Math.round(src.data[j + 1] * (1 - a) + toByte(tile.data[o + 1] * shade) * a);
    data[j + 2] = Math.round(src.data[j + 2] * (1 - a) + toByte(tile.data[o + 2] * shade) * a);
  }
  return data;
}

// ---------- perspective ----------

/** 3x3 homography mapping 4 source points to 4 destination points. Row-major, h[8] = 1. */
export function homography(src: Pt[], dst: Pt[]): number[] {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const h = solve(A, b);
  return [...h, 1];
}

export function applyH(H: number[], p: Pt): Pt {
  const d = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / d, y: (H[3] * p.x + H[4] * p.y + H[5]) / d };
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const pivot = M[c][c] || 1e-12;
    for (let k = c; k <= n; k++) M[c][k] /= pivot;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      if (!f) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row) => row[n]);
}

// ---------- measuring ----------

export function pxPerCm(a: Pt, b: Pt, cm: number): number {
  return cm > 0 ? Math.hypot(b.x - a.x, b.y - a.y) / cm : 0;
}

export type FitVerdict = { fits: boolean; spareCm: number; text: string };

/** Does a product of `productCm` fit a space of `spaceCm`, with `clearanceCm` to spare? */
export function fitVerdict(productCm: number, spaceCm: number, clearanceCm = 2): FitVerdict {
  const spare = Math.round(spaceCm - productCm);
  if (spare >= clearanceCm) return { fits: true, spareCm: spare, text: `Fits, with ${spare} cm to spare.` };
  if (spare >= 0) return { fits: true, spareCm: spare, text: `Just fits — only ${spare} cm to spare.` };
  return { fits: false, spareCm: spare, text: `Too big by ${-spare} cm.` };
}

/** Litres of paint for a selected area, `coats` coats, at `coverM2PerL`. */
export function paintLitres(areaPx: number, pxPerCmValue: number, coats: number, coverM2PerL: number): { m2: number; litres: number } | null {
  if (!pxPerCmValue || !coverM2PerL) return null;
  const m2 = areaPx / (pxPerCmValue * pxPerCmValue) / 10000;
  return { m2: Math.round(m2 * 10) / 10, litres: Math.ceil(((m2 * coats) / coverM2PerL) * 2) / 2 };
}
