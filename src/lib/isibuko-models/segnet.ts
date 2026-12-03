/**
 * ISIBUKO's own model, run in the browser with no runtime library: the same
 * isibuko-segnet-v1 network the training factory (services/isibuko-factory) trains from zero.
 * Weights come from `factory.py export` (model.json + weights.bin).
 */
export type SegnetHeader = {
  arch: "isibuko-segnet-v1";
  classes: number;
  width: number;
  labels: string[];
  version: string;
  tensors: { name: string; shape: number[]; offset: number }[];
  floats: number;
};

type Tensor = { c: number; h: number; w: number; d: Float32Array };

export class Segnet {
  readonly header: SegnetHeader;
  private t = new Map<string, { shape: number[]; d: Float32Array }>();

  constructor(header: SegnetHeader, weights: Float32Array) {
    if (header.arch !== "isibuko-segnet-v1") throw new Error(`Unknown model ${header.arch}`);
    if (weights.length !== header.floats) throw new Error("Weights do not match the model header.");
    this.header = header;
    for (const tt of header.tensors) {
      const n = tt.shape.reduce((a, b) => a * b, 1);
      this.t.set(tt.name, { shape: tt.shape, d: weights.subarray(tt.offset, tt.offset + n) });
    }
  }

  static async load(base: string): Promise<Segnet> {
    const header = (await (await fetch(`${base}/model.json`)).json()) as SegnetHeader;
    const buf = await (await fetch(`${base}/weights.bin`)).arrayBuffer();
    return new Segnet(header, new Float32Array(buf));
  }

  /** RGBA pixels (H, W divisible by 4) -> class logits, channel-major. */
  logits(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Tensor {
    const x: Tensor = { c: 3, h, w, d: new Float32Array(3 * h * w) };
    for (let i = 0; i < h * w; i++) {
      for (let c = 0; c < 3; c++) x.d[c * h * w + i] = rgba[i * 4 + c] / 127.5 - 1;
    }
    const e1 = this.relu(this.conv(this.relu(this.conv(x, "e1a", 1)), "e1b", 1));
    const e2 = this.relu(this.conv(this.relu(this.conv(e1, "e2a", 2)), "e2b", 1));
    const e3 = this.relu(this.conv(this.relu(this.conv(e2, "e3a", 2)), "e3b", 1));
    const d2 = this.relu(this.conv(cat(up2(e3), e2), "d2", 1));
    const d1 = this.relu(this.conv(cat(up2(d2), e1), "d1", 1));
    return this.conv(d1, "head", 1);
  }

  /** Per-pixel class ids. */
  labels(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Uint8Array {
    const z = this.logits(rgba, w, h);
    const n = h * w;
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bv = z.d[i];
      for (let c = 1; c < z.c; c++) {
        const v = z.d[c * n + i];
        if (v > bv) {
          bv = v;
          best = c;
        }
      }
      out[i] = best;
    }
    return out;
  }

  private conv(x: Tensor, name: string, stride: number): Tensor {
    const W = this.t.get(`${name}.w`);
    const B = this.t.get(`${name}.b`);
    if (!W || !B) throw new Error(`Missing ${name}`);
    const [co, ci, k] = W.shape;
    const pad = k >> 1;
    const ho = Math.floor((x.h + 2 * pad - k) / stride) + 1;
    const wo = Math.floor((x.w + 2 * pad - k) / stride) + 1;
    const out = new Float32Array(co * ho * wo);
    const hw = x.h * x.w;
    for (let o = 0; o < co; o++) {
      const base = o * ho * wo;
      out.fill(B.d[o], base, base + ho * wo);
      for (let c = 0; c < ci; c++) {
        const src = c * hw;
        for (let ky = 0; ky < k; ky++) {
          for (let kx = 0; kx < k; kx++) {
            const wv = W.d[((o * ci + c) * k + ky) * k + kx];
            if (wv === 0) continue;
            for (let y = 0; y < ho; y++) {
              const iy = y * stride + ky - pad;
              if (iy < 0 || iy >= x.h) continue;
              const row = src + iy * x.w;
              const orow = base + y * wo;
              for (let xx = 0; xx < wo; xx++) {
                const ix = xx * stride + kx - pad;
                if (ix < 0 || ix >= x.w) continue;
                out[orow + xx] += wv * x.d[row + ix];
              }
            }
          }
        }
      }
    }
    return { c: co, h: ho, w: wo, d: out };
  }

  private relu(x: Tensor): Tensor {
    for (let i = 0; i < x.d.length; i++) if (x.d[i] < 0) x.d[i] = 0;
    return x;
  }
}

function up2(x: Tensor): Tensor {
  const h = x.h * 2;
  const w = x.w * 2;
  const d = new Float32Array(x.c * h * w);
  for (let c = 0; c < x.c; c++)
    for (let y = 0; y < h; y++)
      for (let xx = 0; xx < w; xx++) d[(c * h + y) * w + xx] = x.d[(c * x.h + (y >> 1)) * x.w + (xx >> 1)];
  return { c: x.c, h, w, d };
}

function cat(a: Tensor, b: Tensor): Tensor {
  const d = new Float32Array(a.d.length + b.d.length);
  d.set(a.d, 0);
  d.set(b.d, a.d.length);
  return { c: a.c + b.c, h: a.h, w: a.w, d };
}
