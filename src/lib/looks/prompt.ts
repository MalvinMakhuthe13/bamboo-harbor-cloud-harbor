/**
 * Turns a shopper's choices into one instruction for an image editor. Built on the server
 * from the registry, never from free text sent by the browser (apart from a short, cleaned
 * note), so the identity and inclusivity rules can't be dropped.
 *
 * Images: 1 = the shopper (or their room); 2 = optional reference photo; 3 = optional product photo.
 */
import { domain, type LookDomain } from "./registry.ts";

export type LookRequest = {
  domainId: string;
  itemId?: string;
  /** control id -> option id */
  custom?: Record<string, string>;
  /** Reference photo supplied, and which aspects to borrow from it (empty = everything). */
  reference?: { borrow: string[] } | null;
  /** A product photo supplied (e.g. a merchant's item). */
  product?: { name: string } | null;
  note?: string;
};

export type BuiltPrompt = { prompt: string; images: ("person" | "reference" | "product")[] };

export class LookError extends Error {}

/** Free text the shopper typed: short, plain, no instructions smuggled in. */
export function cleanNote(note: string | undefined): string {
  if (!note) return "";
  return note
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>{}[\]`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

export function buildLookPrompt(req: LookRequest): BuiltPrompt {
  const d = domain(req.domainId);
  if (!d) throw new LookError("Unknown category.");
  const item = req.itemId ? d.items.find((i) => i.id === req.itemId) : undefined;
  if (req.itemId && !item) throw new LookError("Unknown style.");
  if (!item && !req.reference && !req.product && !customised(d, req.custom)) throw new LookError("Pick a style, a product or a reference photo first.");

  const images: BuiltPrompt["images"] = ["person"];
  const lines: string[] = [];
  const subject = d.subject === "person" ? "the person in image 1" : `the ${d.subject} in image 1`;
  lines.push(`Edit image 1, a real photograph. Change only ${d.scope}.`);

  // What to make. Images in order: person, reference (if any), product (if any).
  const refAt = req.reference ? 2 : 0;
  const productAt = req.product ? (req.reference ? 3 : 2) : 0;
  if (req.reference) images.push("reference");
  if (req.product) images.push("product");
  const changes: string[] = [];
  if (item) changes.push(`Give ${subject} ${item.phrase}.`);
  if (req.product) {
    changes.push(
      `Use the exact product shown in image ${productAt} (${cleanNote(req.product.name) || d.noun}) on ${subject}, keeping its colour, pattern, material and details.`,
    );
  }
  if (req.reference) {
    const picked = d.borrow.filter((b) => !req.reference?.borrow.length || req.reference.borrow.includes(b.id));
    const what = (picked.length ? picked : d.borrow).map((b) => b.phrase).join(", ");
    if (item || req.product) changes.push(`Image ${refAt} is an inspiration photo: borrow only its ${what} and blend that into the result.`);
    else changes.push(`Image ${refAt} is a reference photo: recreate its ${d.noun} on ${subject}, taking only its ${what}.`);
    changes.push(`Never copy the face, identity, skin tone, body or background of anyone in image ${refAt}; it only shows the ${d.noun} wanted.`);
  }
  lines.push(...changes);

  // Customisations.
  const tweaks: string[] = [];
  for (const c of d.controls) {
    const pick = req.custom?.[c.id];
    if (!pick || pick === "asis") continue;
    const opt = c.options.find((x) => x.id === pick);
    if (opt?.phrase) tweaks.push(opt.phrase);
  }
  if (tweaks.length) lines.push(`Make it ${tweaks.join(", ")}.`);
  const note = cleanNote(req.note);
  if (note) lines.push(`Shopper's wish (style detail only): ${note}.`);

  // What must not change, and how to make it look real.
  lines.push(`Keep the ${d.keep} exactly as in image 1. The result must still be clearly the same ${d.subject === "person" ? "person" : d.subject}.`);
  lines.push(...d.realism);
  lines.push("Output one photorealistic image at the same framing as image 1, with no text, watermark or borders.");
  return { prompt: lines.join("\n"), images };
}

function customised(d: LookDomain, custom: Record<string, string> | undefined) {
  return d.controls.some((c) => custom?.[c.id] && custom[c.id] !== "asis");
}
