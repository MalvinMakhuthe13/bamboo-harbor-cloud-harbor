/**
 * A true-to-size 3D block of a product, as a .glb file, made in the browser.
 * Phone AR viewers (Android Scene Viewer, iPhone Quick Look via <model-viewer>) place it
 * on the floor at real scale, so "will the 2.2 m couch fit by the window?" is answered
 * before a shop has a single 3D model.
 */
import { hexToRgb, toLinear } from "./pixels.ts";

type Box = { w: number; h: number; d: number; x?: number; y?: number; z?: number };

/** Boxes in metres. The first box sits on the floor; others are positioned relative to it. */
export function shapeBoxes(shape: string | undefined, wCm: number, hCm: number, dCm: number): Box[] {
  const w = wCm / 100;
  const h = hCm / 100;
  const d = dCm / 100;
  if (shape === "sofa" || shape === "armchair") {
    const arm = Math.min(0.22, w * 0.12);
    const seatH = h * 0.5;
    return [
      { w, h: seatH, d, y: seatH / 2 }, // base and seat
      { w, h: h - seatH, d: d * 0.25, y: seatH + (h - seatH) / 2, z: -d * 0.375 }, // back
      { w: arm, h: h * 0.72 - seatH, d, x: -(w - arm) / 2, y: seatH + (h * 0.72 - seatH) / 2 }, // arms
      { w: arm, h: h * 0.72 - seatH, d, x: (w - arm) / 2, y: seatH + (h * 0.72 - seatH) / 2 },
    ];
  }
  if (shape === "table") {
    const top = Math.min(0.05, h * 0.1);
    const leg = 0.05;
    const legH = h - top;
    const lx = w / 2 - leg;
    const lz = d / 2 - leg;
    return [
      { w, h: top, d, y: h - top / 2 },
      ...[
        [-lx, -lz],
        [lx, -lz],
        [-lx, lz],
        [lx, lz],
      ].map(([x, z]) => ({ w: leg, h: legH, d: leg, x, z, y: legH / 2 })),
    ];
  }
  return [{ w, h, d, y: h / 2 }];
}

export function makeGlb(boxes: Box[], hex: string): ArrayBuffer {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const faces: { n: [number, number, number]; c: [number, number, number][] }[] = [
    { n: [1, 0, 0], c: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
    { n: [-1, 0, 0], c: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
    { n: [0, 1, 0], c: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]] },
    { n: [0, -1, 0], c: [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]] },
    { n: [0, 0, 1], c: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
    { n: [0, 0, -1], c: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
  ];
  for (const box of boxes) {
    const hx = box.w / 2;
    const hy = box.h / 2;
    const hz = box.d / 2;
    for (const face of faces) {
      const base = positions.length / 3;
      for (const [cx, cy, cz] of face.c) {
        positions.push((box.x ?? 0) + cx * hx, (box.y ?? 0) + cy * hy, (box.z ?? 0) + cz * hz);
        normals.push(...face.n);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  const pos = new Float32Array(positions);
  const nor = new Float32Array(normals);
  const idx = new Uint16Array(indices);
  const idxBytes = Math.ceil(idx.byteLength / 4) * 4;
  const bin = new ArrayBuffer(pos.byteLength + nor.byteLength + idxBytes);
  new Float32Array(bin, 0, pos.length).set(pos);
  new Float32Array(bin, pos.byteLength, nor.length).set(nor);
  new Uint16Array(bin, pos.byteLength + nor.byteLength, idx.length).set(idx);

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], pos[i + k]);
      max[k] = Math.max(max[k], pos[i + k]);
    }
  }
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  const json = {
    asset: { version: "2.0", generator: "Isibuko Spaces" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "product" }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [r, g, b, 1], metallicFactor: 0, roughnessFactor: 0.8 } }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength, target: 34962 },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: nor.byteLength, target: 34962 },
      { buffer: 0, byteOffset: pos.byteLength + nor.byteLength, byteLength: idx.byteLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: pos.length / 3, type: "VEC3", min, max },
      { bufferView: 1, componentType: 5126, count: nor.length / 3, type: "VEC3" },
      { bufferView: 2, componentType: 5123, count: idx.length, type: "SCALAR" },
    ],
  };
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const pad = (4 - (jsonBytes.length % 4)) % 4;
  if (pad) {
    const padded = new Uint8Array(jsonBytes.length + pad);
    padded.set(jsonBytes);
    padded.fill(0x20, jsonBytes.length);
    jsonBytes = padded;
  }
  const total = 12 + 8 + jsonBytes.length + 8 + bin.byteLength;
  const out = new ArrayBuffer(total);
  const view = new DataView(out);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  new Uint8Array(out, 20, jsonBytes.length).set(jsonBytes);
  const binAt = 20 + jsonBytes.length;
  view.setUint32(binAt, bin.byteLength, true);
  view.setUint32(binAt + 4, 0x004e4942, true); // "BIN\0"
  new Uint8Array(out, binAt + 8).set(new Uint8Array(bin));
  return out;
}
