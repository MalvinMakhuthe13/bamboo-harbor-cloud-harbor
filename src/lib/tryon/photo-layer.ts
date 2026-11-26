/**
 * Browser side of photo try-on: load the clicked product photo, cut it out, and draw it onto
 * a face — live (landmarks from the engine) or on a still photo (landmarks found here).
 */
import {
  faceGuard,
  findHairline,
  fitTransform,
  maskedRGBA,
  prepareProduct,
  type FitKind,
  type FitTweak,
  type Hairline,
  type P,
  type ProductFit,
} from "@/lib/tryon/photo-fit";

import { prepareGarment, type GarmentFit, type PosePoint } from "@/lib/tryon/garment";

export type Prepared = { fit: ProductFit; art: HTMLCanvasElement };
export type PreparedGarment = { fit: GarmentFit; art: HTMLCanvasElement; parts: [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement] };

const garments = new Map<string, Promise<PreparedGarment | null>>();

/** Cut a flat-lay top out of its photo and read its collar, shoulders and sleeves. */
export function prepareGarmentFromUrl(key: string, src: string, fetchRemote?: (url: string) => Promise<string | null>): Promise<PreparedGarment | null> {
  const hit = garments.get(key);
  if (hit) return hit;
  const job = (async () => {
    let url = src;
    if (/^https?:\/\//.test(src) && new URL(src, location.href).origin !== location.origin && fetchRemote) {
      const data = await fetchRemote(src);
      if (!data) return null;
      url = data;
    }
    const img = await loadImage(url);
    const k = Math.min(1, 720 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(img, 0, 0, w, h);
    const pixels = g.getImageData(0, 0, w, h);
    const fit = prepareGarment({ data: pixels.data, width: w, height: h });
    if (!fit) return null;
    const art = document.createElement("canvas");
    art.width = w;
    art.height = h;
    const rgba = maskedRGBA({ data: pixels.data, width: w, height: h }, fit.mask);
    art.getContext("2d")?.putImageData(new ImageData(rgba, w, h), 0, 0);
    // Body and each sleeve on their own canvas, so a sleeve can swing with its arm.
    const parts = [1, 2, 3].map((id) => {
      const c2 = document.createElement("canvas");
      c2.width = w;
      c2.height = h;
      const d = new Uint8ClampedArray(rgba);
      for (let i = 0; i < w * h; i++) if (fit.part[i] !== id) d[i * 4 + 3] = 0;
      c2.getContext("2d")?.putImageData(new ImageData(d, w, h), 0, 0);
      return c2;
    }) as [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement];
    return { fit, art, parts };
  })().catch(() => null);
  garments.set(key, job);
  return job;
}

const cache = new Map<string, Promise<Prepared | null>>();

/** Cut a product photo out once per product; later calls reuse it. */
export function prepareFromUrl(
  key: string,
  src: string,
  kind: FitKind,
  fetchRemote?: (url: string) => Promise<string | null>,
): Promise<Prepared | null> {
  const id = `${key}:${kind}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const job = (async () => {
    let url = src;
    // Photos on other sites cannot be read by the browser: fetch them through our server first.
    if (/^https?:\/\//.test(src) && new URL(src, location.href).origin !== location.origin && fetchRemote) {
      const data = await fetchRemote(src);
      if (!data) return null;
      url = data;
    }
    const img = await loadImage(url);
    const k = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(img, 0, 0, w, h);
    const pixels = g.getImageData(0, 0, w, h);
    const fit = prepareProduct({ data: pixels.data, width: w, height: h }, kind);
    if (!fit) return null;
    const art = document.createElement("canvas");
    art.width = w;
    art.height = h;
    art.getContext("2d")?.putImageData(new ImageData(maskedRGBA({ data: pixels.data, width: w, height: h }, fit.mask), w, h), 0, 0);
    return { fit, art };
  })().catch(() => null);
  cache.set(id, job);
  return job;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("photo"));
    img.src = src;
  });
}

/** Hairline from a frame (video or photo), worked out on a small copy for speed. */
export function hairlineFrom(source: CanvasImageSource, sw: number, sh: number, lm: P[]): Hairline {
  const k = Math.min(1, 360 / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k));
  const h = Math.max(1, Math.round(sh * k));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return { point: lm[10], found: false };
  g.drawImage(source, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h).data;
  const small = lm.map((p) => (p ? { x: p.x * k, y: p.y * k } : p));
  const hl = findHairline({ data, width: w, height: h }, small);
  return { point: { x: hl.point.x / k, y: hl.point.y / k }, found: hl.found };
}

/**
 * Draw the product onto `ctx` (in the same pixel space as `lm`). For wigs, the face guard is
 * cut back out so hair frames the face instead of covering it.
 */
export function drawPiece(ctx: CanvasRenderingContext2D, prepared: Prepared, lm: P[], hairline: Hairline, tweak: FitTweak) {
  // The piece is built on its own layer, so cutting the face back out of a wig never erases
  // what is underneath (the camera frame or the shopper's photo).
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  if (!scratch) scratch = document.createElement("canvas");
  if (scratch.width !== W || scratch.height !== H) {
    scratch.width = W;
    scratch.height = H;
  }
  const g = scratch.getContext("2d");
  if (!g) return;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W, H);
  const m = fitTransform(prepared.fit, lm, hairline, tweak);
  g.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  g.drawImage(prepared.art, 0, 0);
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (prepared.fit.kind === "wig") {
    const guard = faceGuard(lm);
    g.save();
    g.globalCompositeOperation = "destination-out";
    g.translate(guard.cx, guard.cy);
    g.rotate(guard.angle);
    g.scale(guard.rx, guard.ry);
    const grad = g.createRadialGradient(0, 0, 0.8, 0, 0, 1.08);
    grad.addColorStop(0, "rgba(0,0,0,1)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, 1.08, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  ctx.drawImage(scratch, 0, 0);
}

let scratch: HTMLCanvasElement | null = null;

const POSE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
type PoseDetector = { detect: (img: HTMLCanvasElement) => { landmarks?: { x: number; y: number; visibility?: number }[][] } };
let poseDetector: Promise<PoseDetector | null> | null = null;

/** Body landmarks (pixels) in a still photo, or null. A test hook can stand in for the model. */
export async function stillPose(photo: HTMLCanvasElement): Promise<PosePoint[] | null> {
  const hook = (globalThis as { __isibukoStillPose?: (c: HTMLCanvasElement) => PosePoint[] | null }).__isibukoStillPose;
  if (hook) return hook(photo);
  if (!poseDetector) {
    poseDetector = (async () => {
      try {
        const vision = await import("@mediapipe/tasks-vision");
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM);
        return (await vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: POSE_MODEL },
          runningMode: "IMAGE",
          numPoses: 1,
        })) as unknown as PoseDetector;
      } catch {
        return null;
      }
    })();
  }
  const d = await poseDetector;
  if (!d) {
    poseDetector = null;
    return null;
  }
  const marks = d.detect(photo).landmarks?.[0];
  return marks ? marks.map((p) => ({ x: p.x * photo.width, y: p.y * photo.height, visibility: p.visibility })) : null;
}

// ---------- faces in still photos ----------

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm";
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

type StillDetector = { detect: (img: HTMLCanvasElement) => { faceLandmarks?: { x: number; y: number }[][] } };
let detector: Promise<StillDetector | null> | null = null;

/** Face landmarks (pixels) in a still photo, or null. A test hook can stand in for the model. */
export async function stillLandmarks(photo: HTMLCanvasElement): Promise<P[] | null> {
  const hook = (globalThis as { __isibukoStillFace?: (c: HTMLCanvasElement) => P[] | null }).__isibukoStillFace;
  if (hook) return hook(photo);
  if (!detector) {
    detector = (async () => {
      try {
        const vision = await import("@mediapipe/tasks-vision");
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM);
        const face = await vision.FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL },
          runningMode: "IMAGE",
          numFaces: 1,
        });
        return face as unknown as StillDetector;
      } catch {
        return null;
      }
    })();
  }
  const d = await detector;
  if (!d) {
    detector = null;
    return null;
  }
  const marks = d.detect(photo).faceLandmarks?.[0];
  return marks ? marks.map((p) => ({ x: p.x * photo.width, y: p.y * photo.height })) : null;
}
