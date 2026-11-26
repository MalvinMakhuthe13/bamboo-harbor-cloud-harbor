/**
 * What every pixel of the camera is: background, hair, body skin (hands, neck), face skin,
 * clothes or accessories. Google's selfie multiclass model (Apache-2.0), run on the phone on
 * a small copy of the frame. The try-on uses it to tuck pieces behind hands and fringes and
 * to paint the shopper's own hair out under a wig.
 */
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite";

export const SEG = { background: 0, hair: 1, bodySkin: 2, faceSkin: 3, clothes: 4, other: 5 } as const;

export type Labels = { data: Uint8Array; width: number; height: number };

type MaskLike = { getAsUint8Array: () => Uint8Array; width: number; height: number; close?: () => void };
type SegResult = { categoryMask?: MaskLike; close?: () => void };
type Seg = {
  segmentForVideo: (img: HTMLCanvasElement, t: number, cb: (r: SegResult) => void) => void;
  segment: (img: HTMLCanvasElement, cb: (r: SegResult) => void) => void;
  close: () => void;
};

/** iPhones and iPads scramble the categories on the GPU path, so they run on the CPU. */
function isIOS() {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

let loading: Promise<Seg | null> | null = null;

function load(mode: "VIDEO" | "IMAGE"): Promise<Seg | null> {
  const hook = (globalThis as { __isibukoSegment?: (c: HTMLCanvasElement) => Labels | null }).__isibukoSegment;
  if (hook) {
    const fake: Seg = {
      segmentForVideo: (c, _t, cb) => cb(asResult(hook(c))),
      segment: (c, cb) => cb(asResult(hook(c))),
      close: () => {},
    };
    return Promise.resolve(fake);
  }
  return (async () => {
    try {
      const vision = await import("@mediapipe/tasks-vision");
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM);
      const make = (delegate: "GPU" | "CPU") =>
        vision.ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL, delegate },
          runningMode: mode,
          outputCategoryMask: true,
          outputConfidenceMasks: false,
        });
      let seg;
      try {
        seg = await make(isIOS() ? "CPU" : "GPU");
      } catch {
        seg = await make("CPU");
      }
      return seg as unknown as Seg;
    } catch {
      return null;
    }
  })();
}

function asResult(l: Labels | null): SegResult {
  if (!l) return {};
  return { categoryMask: { getAsUint8Array: () => l.data, width: l.width, height: l.height } };
}

/** Live segmenter: feed frames, read the latest labels. Never blocks the draw loop. */
export class LiveSegmenter {
  private seg: Seg | null = null;
  private small = typeof document !== "undefined" ? document.createElement("canvas") : null;
  private lastT = 0;
  private busy = false;
  failed = false;
  latest: Labels | null = null;

  constructor() {
    if (!loading) loading = load("VIDEO");
    void loading.then((s) => {
      this.seg = s;
      this.failed = !s;
      if (!s) loading = null;
    });
  }

  /** Run on a ~256 px copy of `source`, at most every `every` ms. */
  feed(source: CanvasImageSource, sw: number, sh: number, every = 66) {
    const now = performance.now();
    if (!this.seg || !this.small || this.busy || now - this.lastT < every || !sw || !sh) return;
    this.lastT = now;
    const k = 256 / Math.max(sw, sh);
    const w = Math.max(1, Math.round(sw * k));
    const h = Math.max(1, Math.round(sh * k));
    if (this.small.width !== w || this.small.height !== h) {
      this.small.width = w;
      this.small.height = h;
    }
    const g = this.small.getContext("2d", { willReadFrequently: true });
    if (!g) return;
    g.drawImage(source, 0, 0, w, h);
    this.busy = true;
    try {
      this.seg.segmentForVideo(this.small, now, (r) => {
        const m = r.categoryMask;
        if (m) this.latest = { data: Uint8Array.from(m.getAsUint8Array()), width: m.width, height: m.height };
        m?.close?.();
      });
    } catch {
      this.failed = true;
    }
    this.busy = false;
  }
}

/** One-off labels for a still photo. */
let still: Promise<Seg | null> | null = null;
export async function segmentStill(photo: HTMLCanvasElement): Promise<Labels | null> {
  if (!still) still = load("IMAGE");
  const seg = await still;
  if (!seg) still = null;
  if (!seg) return null;
  const k = Math.min(1, 512 / Math.max(photo.width, photo.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(photo.width * k));
  c.height = Math.max(1, Math.round(photo.height * k));
  c.getContext("2d")?.drawImage(photo, 0, 0, c.width, c.height);
  let out: Labels | null = null;
  try {
    seg.segment(c, (r) => {
      const m = r.categoryMask;
      if (m) out = { data: Uint8Array.from(m.getAsUint8Array()), width: m.width, height: m.height };
      m?.close?.();
    });
  } catch {
    return null;
  }
  return out;
}
