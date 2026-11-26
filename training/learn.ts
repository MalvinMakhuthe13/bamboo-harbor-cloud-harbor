/**
 * Step 2: learn how each kind of product really sits, from the examples `collect.py` made.
 *
 * For every frame: find the hairline, then search the lift / size / sideways shift / tilt at
 * which the shop photo lines up with what is on the person's head. Frames that don't match
 * well are dropped. The median per kind of product is written to src/lib/tryon/placement.ts,
 * which the app adds to every photo try-on. A full report goes to training/report.json.
 *
 *   node --experimental-strip-types training/learn.ts            # learn and write placement.ts
 *   node --experimental-strip-types training/learn.ts --dry-run  # report only
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { estimatedHairline, maskedRGBA, prepareProduct, type FitKind, type P } from "../src/lib/tryon/photo-fit.ts";
import { register, summarise, type Registration } from "../src/lib/tryon/fit-learn.ts";
import { PLACEMENT, type Learned } from "../src/lib/tryon/placement.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const WORK = join(HERE, "work");
const DRY = process.argv.includes("--dry-run");
// A frame counts when the best fit matches clearly better than the default and well overall.
const MIN_GAIN = 0.12;
const MAX_COST = 14;

type Meta = {
  kind: FitKind;
  product: { width: number; height: number };
  frames: { file: string; source: string; width: number; height: number; landmarks: number[][] }[];
};

const perKind = new Map<FitKind, Registration[]>();
const report: Record<string, unknown[]> = {};

if (!existsSync(WORK)) {
  console.log("Nothing to learn from yet: run training/collect.py first.");
  process.exit(1);
}

for (const name of readdirSync(WORK)) {
  const dir = join(WORK, name);
  if (!existsSync(join(dir, "meta.json"))) continue;
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as Meta;
  const pimg = { data: new Uint8ClampedArray(readFileSync(join(dir, "product.rgba"))), width: meta.product.width, height: meta.product.height };
  const fit = prepareProduct(pimg, meta.kind);
  if (!fit) {
    console.log(`${name}: the product photo could not be cut out (busy background?) — skipped`);
    continue;
  }
  const art = { fit, rgba: { data: maskedRGBA(pimg, fit.mask), width: pimg.width, height: pimg.height } };
  report[name] = [];
  let kept = 0;
  for (const f of meta.frames) {
    const photo = { data: new Uint8ClampedArray(readFileSync(join(dir, f.file))), width: f.width, height: f.height };
    const lm: P[] = f.landmarks.map(([x, y]) => ({ x, y }));
    // The product hides the real hairline in these photos: use the face-based estimate.
    const hl = estimatedHairline(lm);
    const r = register(photo, lm, hl, art);
    const gain = (r.baseline - r.cost) / Math.max(1e-6, r.baseline);
    const ok = r.cost <= MAX_COST && (gain >= MIN_GAIN || r.cost < 6);
    report[name].push({ frame: f.source, ...r.tweak, cost: +r.cost.toFixed(2), baseline: +r.baseline.toFixed(2), used: ok });
    if (ok) {
      kept++;
      const list = perKind.get(meta.kind) ?? [];
      list.push(r);
      perKind.set(meta.kind, list);
    }
  }
  console.log(`${name} (${meta.kind}): ${kept}/${meta.frames.length} frames matched`);
}

const learned: Record<string, ReturnType<typeof summarise>> = {};
for (const [kind, regs] of perKind) {
  learned[kind] = summarise(regs);
  console.log(`learned ${kind}:`, learned[kind]);
}

// Shoppers' own adjustments (Studio → "Download fit data"), put in training/data/shopper-tweaks/.
// They were made on top of the placement live at the time, so their median is added to it.
const tweakDir = join(HERE, "data", "shopper-tweaks");
if (existsSync(tweakDir)) {
  const byKind = new Map<string, { lift: number; size: number }[]>();
  for (const f of readdirSync(tweakDir).filter((n) => n.endsWith(".json"))) {
    for (const row of JSON.parse(readFileSync(join(tweakDir, f), "utf8")) as { category?: string; lift: number; size: number }[]) {
      const kind = row.category === "hat" || row.category === "wig" || row.category === "glasses" ? row.category : null;
      if (!kind || !Number.isFinite(row.lift) || !Number.isFinite(row.size)) continue;
      byKind.set(kind, [...(byKind.get(kind) ?? []), row]);
    }
  }
  const med = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
  for (const [kind, rows] of byKind) {
    if (rows.length < 5) continue; // a handful of people is not a lesson yet
    const now = learned[kind] ?? { ...((PLACEMENT as Record<string, Learned>)[kind] ?? { lift: 0, size: 1, dx: 0, roll: 0, examples: 0 }) };
    learned[kind] = {
      ...now,
      lift: Math.round((now.lift + med(rows.map((r) => r.lift))) * 100) / 100,
      size: Math.round(now.size * med(rows.map((r) => r.size)) * 1000) / 1000,
      examples: now.examples + rows.length,
    };
    console.log(`with ${rows.length} shopper adjustments, ${kind}:`, learned[kind]);
  }
}
writeFileSync(join(HERE, "report.json"), JSON.stringify({ learned, frames: report }, null, 2));

if (DRY) {
  console.log("Dry run: placement.ts not changed. Report in training/report.json");
} else if (Object.keys(learned).length) {
  const body = Object.entries(learned)
    .map(([k, v]) => `  ${k}: { lift: ${v.lift}, size: ${v.size}, dx: ${v.dx}, roll: ${v.roll}, examples: ${v.examples} },`)
    .join("\n");
  writeFileSync(
    join(HERE, "..", "src", "lib", "tryon", "placement.ts"),
    `/**
 * Learned placement for photo try-on, per kind of product: added to the built-in fit.
 * lift: % of face height (+ down), size: multiplier, dx: % of face width (+ right), roll: degrees.
 *
 * Written by \`training/learn.ts\` on ${new Date().toISOString().slice(0, 10)} from photos and videos of people wearing real products.
 */
import type { FitKind } from "./photo-fit.ts";

export type Learned = { lift: number; size: number; dx: number; roll: number; examples: number };

export const PLACEMENT: Partial<Record<FitKind, Learned>> = {
${body}
};
`,
  );
  console.log("Wrote src/lib/tryon/placement.ts — the app now uses what was learned.");
} else {
  console.log("No frames matched well enough: placement.ts not changed.");
}
