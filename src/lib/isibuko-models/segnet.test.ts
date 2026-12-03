import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Segnet, type SegnetHeader } from "./segnet.ts";

// Written by the Python factory (services/isibuko-factory): same weights, same input.
const fx = JSON.parse(readFileSync(new URL("./segnet.fixture.json", import.meta.url), "utf8")) as {
  header: SegnetHeader;
  weights: number[];
  rgba: number[];
  logits: number[];
};

test("browser inference matches the factory's own engine exactly", () => {
  const net = new Segnet(fx.header, new Float32Array(fx.weights));
  const z = net.logits(new Uint8Array(fx.rgba), 8, 8);
  assert.equal(z.d.length, fx.logits.length);
  let worst = 0;
  for (let i = 0; i < z.d.length; i++) worst = Math.max(worst, Math.abs(z.d[i] - fx.logits[i]));
  assert.ok(worst < 1e-4, `max difference ${worst}`);
  const labels = net.labels(new Uint8Array(fx.rgba), 8, 8);
  assert.equal(labels.length, 64);
});

test("refuses weights that don't match the header", () => {
  assert.throws(() => new Segnet(fx.header, new Float32Array(fx.weights.length - 1)));
});
