// ISIBUKO's own try-on models, run in the browser with onnxruntime-web.
// Nothing leaves the tab: the photo and the product are parsed and fitted here.
// The models are trained in ml/ (see ml/README.md) and exported to public/models/isibuko.

import type { Category } from "@/lib/tryon/types";

const ORT_VERSION = "1.23.2";
const MODEL_DIR = "/models/isibuko";
const S = 160; // the size the models were trained at (ml/configs/cpu_long.yaml)

// Same ids as ml/isibuko_ml/labels.py
const HAIR = 1;
const FACE = 3;
const CLOTHES = 4;

type Ort = typeof import("onnxruntime-web");
type Session = import("onnxruntime-web").InferenceSession;
type Box = { x0: number; y0: number; x1: number; y1: number };

let ortPromise: Promise<Ort> | null = null;
const sessions = new Map<string, Promise<Session>>();

export function isibukoSupports(category: Category): boolean {
  return category === "wig" || category === "shirt";
}

async function ort(): Promise<Ort> {
  if (!ortPromise) {
    ortPromise = import("onnxruntime-web").then((mod) => {
      mod.env.wasm.wasmPaths = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
      mod.env.wasm.numThreads = 1;
      return mod;
    });
  }
  return ortPromise;
}

async function session(name: "parse" | "clothes" | "wig"): Promise<Session> {
  let s = sessions.get(name);
  if (!s) {
    s = ort().then((o) => o.InferenceSession.create(`${MODEL_DIR}/${name}.onnx`, { executionProviders: ["wasm"] }));
    sessions.set(name, s);
  }
  return s;
}

async function loadBitmap(src: string): Promise<ImageBitmap> {
  const res = await fetch(src);
  if (!res.ok) throw new Error("Photograph missing");
  return createImageBitmap(await res.blob());
}

/** Draws the square `box` of the bitmap into an S x S canvas (outside the photo is black). */
function squareCrop(bitmap: ImageBitmap, box: Box): Float32Array {
  const canvas = document.createElement("canvas");
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No canvas");
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, S, S);
  const k = S / (box.x1 - box.x0);
  ctx.drawImage(bitmap, -box.x0 * k, -box.y0 * k, bitmap.width * k, bitmap.height * k);
  return toChw(ctx.getImageData(0, 0, S, S).data);
}

/** The whole photo letterboxed on grey, as the parser saw it in training. */
function letterbox(bitmap: ImageBitmap): { rgb: Float32Array; box: Box } {
  const side = Math.max(bitmap.width, bitmap.height);
  const ox = (side - bitmap.width) / 2;
  const oy = (side - bitmap.height) / 2;
  const canvas = document.createElement("canvas");
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No canvas");
  ctx.fillStyle = "rgb(128,128,128)";
  ctx.fillRect(0, 0, S, S);
  const k = S / side;
  ctx.drawImage(bitmap, ox * k, oy * k, bitmap.width * k, bitmap.height * k);
  return { rgb: toChw(ctx.getImageData(0, 0, S, S).data), box: { x0: -ox, y0: -oy, x1: side - ox, y1: side - oy } };
}

function toChw(data: Uint8ClampedArray): Float32Array {
  const n = S * S;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    out[i] = data[i * 4] / 255;
    out[n + i] = data[i * 4 + 1] / 255;
    out[2 * n + i] = data[i * 4 + 2] / 255;
  }
  return out;
}

async function parse(rgb: Float32Array): Promise<Uint8Array> {
  const o = await ort();
  const s = await session("parse");
  const res = await s.run({ [s.inputNames[0]]: new o.Tensor("float32", rgb, [1, 3, S, S]) });
  const logits = res[s.outputNames[0]].data as Float32Array;
  const n = S * S;
  const classes = logits.length / n;
  const labels = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let best = 0;
    for (let c = 1; c < classes; c++) if (logits[c * n + i] > logits[best * n + i]) best = c;
    labels[i] = best;
  }
  return labels;
}

function maskOf(labels: Uint8Array, ...ids: number[]): Float32Array {
  const m = new Float32Array(labels.length);
  for (let i = 0; i < labels.length; i++) if (ids.includes(labels[i])) m[i] = 1;
  return m;
}

/** The biggest connected blob, so a few stray pixels do not stretch a box. */
function largest(mask: Float32Array): Float32Array {
  const seen = new Uint8Array(S * S);
  let best: number[] = [];
  for (let start = 0; start < S * S; start++) {
    if (seen[start] || mask[start] <= 0.5) continue;
    const blob: number[] = [];
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop() as number;
      blob.push(i);
      const x = i % S;
      const next = [x + 1 < S ? i + 1 : -1, x > 0 ? i - 1 : -1, i + S < S * S ? i + S : -1, i - S];
      for (const j of next)
        if (j >= 0 && !seen[j] && mask[j] > 0.5) {
          seen[j] = 1;
          stack.push(j);
        }
    }
    if (blob.length > best.length) best = blob;
  }
  const out = new Float32Array(S * S);
  for (const i of best) out[i] = 1;
  return out;
}

function bbox(input: Float32Array): Box | null {
  const mask = largest(input);
  let x0 = S, y0 = S, x1 = -1, y1 = -1, count = 0;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++)
      if (mask[y * S + x] > 0.5) {
        count++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return count < 8 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** Same as head_window in ml/isibuko_ml/data/dataset.py: hair near this face, not other people's. */
function headWindow(face: Float32Array): Float32Array {
  const b = bbox(face);
  const w = new Float32Array(S * S);
  if (!b) return w.fill(1);
  const fw = b.x1 - b.x0;
  const fh = b.y1 - b.y0;
  const X0 = b.x0 - 1.2 * fw, X1 = b.x1 + 1.2 * fw, Y0 = b.y0 - 1.0 * fh, Y1 = b.y1 + 2.0 * fh;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (x >= X0 && x < X1 && y >= Y0 && y < Y1) w[y * S + x] = 1;
  return w;
}

function mul(a: Float32Array, b: Float32Array): Float32Array {
  return a.map((v, i) => v * b[i]);
}

function dilate(mask: Float32Array, r: number): Float32Array {
  const tmp = new Float32Array(S * S);
  const out = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let m = 0;
      for (let d = -r; d <= r && m < 1; d++) {
        const xx = x + d;
        if (xx >= 0 && xx < S) m = Math.max(m, mask[y * S + xx]);
      }
      tmp[y * S + x] = m;
    }
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let m = 0;
      for (let d = -r; d <= r && m < 1; d++) {
        const yy = y + d;
        if (yy >= 0 && yy < S) m = Math.max(m, tmp[yy * S + x]);
      }
      out[y * S + x] = m;
    }
  return out;
}

/** Square crop around the given classes, with a margin, in photo pixels (focus_crop in dataset.py). */
function focusBox(labels: Uint8Array, frame: Box, ids: number[], margin: number): Box | null {
  const b = bbox(maskOf(labels, ...ids));
  if (!b) return null;
  const k = (frame.x1 - frame.x0) / S;
  const cx = frame.x0 + ((b.x0 + b.x1) / 2) * k;
  const cy = frame.y0 + ((b.y0 + b.y1) / 2) * k;
  const side = Math.max(b.x1 - b.x0, b.y1 - b.y0) * k * (1 + margin);
  return { x0: cx - side / 2, y0: cy - side / 2, x1: cx + side / 2, y1: cy + side / 2 };
}

/**
 * Places the product's pixels onto the person's frame. A wig is placed relative to the face, so it
 * sits on the real head; a shirt is stretched from its box to the person's clothes box.
 */
function place(
  product: Float32Array,
  pMask: Float32Array,
  from: Box,
  to: Box,
  uniform: boolean,
): { rgb: Float32Array; mask: Float32Array } {
  const sx = (to.x1 - to.x0) / (from.x1 - from.x0);
  const sy = uniform ? sx : (to.y1 - to.y0) / (from.y1 - from.y0);
  const n = S * S;
  const rgb = new Float32Array(3 * n).fill(0.5);
  const mask = new Float32Array(n);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const px = Math.round(from.x0 + (x - to.x0) / sx);
      const py = Math.round(from.y0 + (y - to.y0) / sy);
      if (px < 0 || py < 0 || px >= S || py >= S) continue;
      const j = py * S + px;
      if (pMask[j] < 0.5) continue;
      const i = y * S + x;
      mask[i] = 1;
      rgb[i] = product[j];
      rgb[n + i] = product[n + j];
      rgb[2 * n + i] = product[2 * n + j];
    }
  return { rgb, mask };
}

export type IsibukoResult = { ok: true; image: string; ms: number } | { ok: false; error: string };

export async function isibukoTryOn(personSrc: string, productSrc: string, category: Category): Promise<IsibukoResult> {
  const started = performance.now();
  const wig = category === "wig";
  const o = await ort();
  const [person, item] = await Promise.all([loadBitmap(personSrc), loadBitmap(productSrc)]);
  try {
    // 1. Find the head or the torso in the person's photo, then parse that crop closely.
    const whole = letterbox(person);
    const focus = wig ? [HAIR, FACE] : [CLOTHES, FACE];
    const box = focusBox(await parse(whole.rgb), whole.box, focus, wig ? 0.7 : 0.15);
    if (!box) return { ok: false, error: wig ? "I could not find a face in the photo." : "I could not find clothes in the photo." };
    const x = squareCrop(person, box);
    const y = await parse(x);
    const face = maskOf(y, FACE);

    // 2. Cut the hair or the garment out of the product photograph.
    const pw = letterbox(item);
    const pBox = focusBox(await parse(pw.rgb), pw.box, focus, wig ? 0.7 : 0.15) ?? pw.box;
    const p = squareCrop(item, pBox);
    const py = await parse(p);
    const pFace = maskOf(py, FACE);
    const pSource = wig ? mul(maskOf(py, HAIR), headWindow(pFace)) : maskOf(py, CLOTHES);
    const pSrcBox = bbox(pSource);
    if (!pSrcBox) return { ok: false, error: wig ? "I could not find the hair in that photograph." : "I could not find the garment in that photograph." };

    // 3. Put it roughly in place on the person.
    let placed;
    if (wig) {
      const fb = bbox(face);
      const pfb = bbox(pFace);
      if (!fb || !pfb) return { ok: false, error: "I need a face in both photographs to place hair." };
      placed = place(p, pSource, pfb, fb, true);
    } else {
      const cb = bbox(maskOf(y, CLOTHES));
      if (!cb) return { ok: false, error: "I could not find clothes in the photo." };
      placed = place(p, pSource, pSrcBox, cb, false);
    }

    // 4. The region the model may repaint. The face, and for clothes the hair too, are kept.
    const keep = wig ? dilate(face, Math.max(1, Math.floor(S / 128))) : maskOf(y, FACE, HAIR);
    const own = wig ? mul(maskOf(y, HAIR), headWindow(face)) : maskOf(y, CLOTHES);
    const grow = wig ? Math.max(2, Math.floor(S / 24)) : Math.max(1, Math.floor(S / 64));
    const union = own.map((v, i) => Math.max(v, placed.mask[i]));
    const region = mul(dilate(union, grow), keep.map((v) => 1 - v));
    const n = S * S;
    const agnostic = new Float32Array(3 * n);
    for (let c = 0; c < 3; c++)
      for (let i = 0; i < n; i++) agnostic[c * n + i] = x[c * n + i] * (1 - region[i]) + 0.5 * region[i];

    // 5. Fit.
    const fit = await session(wig ? "wig" : "clothes");
    const res = await fit.run({
      agnostic: new o.Tensor("float32", agnostic, [1, 3, S, S]),
      region: new o.Tensor("float32", region, [1, 1, S, S]),
      keep: new o.Tensor("float32", keep, [1, 1, S, S]),
      product: new o.Tensor("float32", placed.rgb, [1, 3, S, S]),
    });
    const out = res[fit.outputNames[0]].data as Float32Array;

    // 6. Paste only the repainted region back onto the full photo, with a soft edge.
    const patch = document.createElement("canvas");
    patch.width = S;
    patch.height = S;
    const pctx = patch.getContext("2d");
    if (!pctx) throw new Error("No canvas");
    const img = pctx.createImageData(S, S);
    const soft = dilate(region, 1);
    for (let i = 0; i < n; i++) {
      img.data[i * 4] = Math.round(Math.min(1, Math.max(0, out[i])) * 255);
      img.data[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, out[n + i])) * 255);
      img.data[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, out[2 * n + i])) * 255);
      const px = i % S;
      const py = Math.floor(i / S);
      const edge = Math.min(8, px, py, S - 1 - px, S - 1 - py) / 8; // fade at the crop's edge
      img.data[i * 4 + 3] = Math.round(((region[i] + soft[i]) / 2) * edge * 255);
    }
    pctx.putImageData(img, 0, 0);

    const scale = Math.min(1, 1024 / Math.max(person.width, person.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(person.width * scale);
    canvas.height = Math.round(person.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No canvas");
    ctx.drawImage(person, 0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(patch, box.x0 * scale, box.y0 * scale, (box.x1 - box.x0) * scale, (box.y1 - box.y0) * scale);
    return { ok: true, image: canvas.toDataURL("image/jpeg", 0.9), ms: Math.round(performance.now() - started) };
  } finally {
    person.close();
    item.close();
  }
}
