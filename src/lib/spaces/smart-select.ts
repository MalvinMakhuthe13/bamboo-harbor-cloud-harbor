/**
 * AI tap-to-select (beta): MediaPipe's interactive segmenter picks the object under the
 * finger — a whole sofa, a car body, a curtain — better than colour matching on busy
 * patterns. Runs on the phone, free. If the model cannot load (offline, old phone), the
 * studio falls back to colour-and-edge selection.
 */
import type { Pt } from "./types.ts";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite";

type Segmenter = {
  segment: (
    image: HTMLCanvasElement,
    roi: { keypoint: { x: number; y: number } },
    callback: (result: { categoryMask?: { getAsUint8Array: () => Uint8Array; width: number; height: number } }) => void,
  ) => void;
};

let loading: Promise<Segmenter | null> | null = null;

function load(): Promise<Segmenter | null> {
  if (!loading) {
    loading = (async () => {
      try {
        const vision = await import("@mediapipe/tasks-vision");
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM);
        const seg = await vision.InteractiveSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL },
          outputCategoryMask: true,
          outputConfidenceMasks: false,
        });
        return seg as unknown as Segmenter;
      } catch {
        return null;
      }
    })();
  }
  return loading;
}

export async function smartSelect(image: HTMLCanvasElement, at: Pt): Promise<Uint8Array | null> {
  const seg = await load();
  if (!seg) return null;
  return new Promise((resolve) => {
    try {
      seg.segment(image, { keypoint: { x: at.x / image.width, y: at.y / image.height } }, (result) => {
        const mask = result.categoryMask;
        if (!mask) return resolve(null);
        const raw = mask.getAsUint8Array();
        // Whatever category sits under the finger is the object; rescale to the photo size.
        const tx = Math.min(mask.width - 1, Math.floor((at.x / image.width) * mask.width));
        const ty = Math.min(mask.height - 1, Math.floor((at.y / image.height) * mask.height));
        const objectValue = raw[ty * mask.width + tx];
        const out = new Uint8Array(image.width * image.height);
        for (let y = 0; y < image.height; y++) {
          const my = Math.min(mask.height - 1, Math.floor((y / image.height) * mask.height));
          for (let x = 0; x < image.width; x++) {
            const mx = Math.min(mask.width - 1, Math.floor((x / image.width) * mask.width));
            out[y * image.width + x] = raw[my * mask.width + mx] === objectValue ? 1 : 0;
          }
        }
        resolve(out);
      });
    } catch {
      resolve(null);
    }
  });
}
