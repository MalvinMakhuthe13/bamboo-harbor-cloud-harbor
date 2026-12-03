import { test } from "node:test";
import assert from "node:assert/strict";
import { buildLookPrompt, cleanNote, LookError } from "./prompt.ts";
import { domain, domains, registerDomain, searchItems } from "./registry.ts";

test("every domain is complete enough to select, borrow and keep", () => {
  const ids = domains().map((d) => d.id);
  for (const want of ["hair", "outfit", "makeup", "eyewear", "jewellery", "nails", "footwear", "headwear", "room"]) assert.ok(ids.includes(want), want);
  for (const d of domains()) {
    assert.ok(d.items.length >= 4, `${d.id} has a catalogue`);
    assert.ok(d.borrow.length >= 1 && d.keep && d.scope, `${d.id} rules`);
    assert.equal(new Set(d.items.map((i) => i.id)).size, d.items.length, `${d.id} unique ids`);
    for (const c of d.controls) assert.ok(c.options.some((x) => x.id === "asis"), `${d.id}.${c.id} has a neutral option`);
  }
});

test("hair covers every length and texture, for everyone", () => {
  const hair = domain("hair")!;
  for (const length of ["short", "medium", "long"]) assert.ok(searchItems(hair, "", { length }).length >= 5, length);
  for (const texture of ["straight", "wavy", "curly", "coily"]) assert.ok(searchItems(hair, "", { texture }).length >= 3, texture);
  for (const kind of ["cut", "natural", "protective", "wig", "updo"]) assert.ok(searchItems(hair, "", { kind }).length >= 3, kind);
  // Nothing in the catalogue or its rules ties a style to a race or ethnicity.
  const text = JSON.stringify(hair).toLowerCase();
  for (const word of ["african hair", "asian hair", "european hair", "caucasian", "black hair type", "ethnic hair"]) assert.ok(!text.includes(word), word);
  assert.ok(hair.realism.some((r) => /never infer it from their race or ethnicity/.test(r)));
});

test("search: text and filters, 'any' style texture matches every filter", () => {
  const hair = domain("hair")!;
  assert.ok(searchItems(hair, "bob", {}).every((i) => /bob/i.test(i.name + i.phrase)));
  const coily = searchItems(hair, "", { texture: "coily" });
  assert.ok(coily.some((i) => i.id === "box-braids"), "braids (any) offered to coily filter");
  assert.ok(coily.some((i) => i.id === "afro"));
});

test("catalogue prompt keeps identity and makes short really short", () => {
  const { prompt, images } = buildLookPrompt({ domainId: "hair", itemId: "pixie", custom: { colour: "copper" } });
  assert.deepEqual(images, ["person"]);
  assert.match(prompt, /pixie/);
  assert.match(prompt, /copper red/);
  assert.match(prompt, /Keep the face, identity, skin tone/);
  assert.match(prompt, /must look genuinely short/);
});

test("reference recreation borrows only the chosen aspects and never the face", () => {
  const { prompt, images } = buildLookPrompt({ domainId: "hair", reference: { borrow: ["length", "texture"] } });
  assert.deepEqual(images, ["person", "reference"]);
  assert.match(prompt, /recreate its hairstyle/);
  assert.match(prompt, /taking only its length, texture and curl/);
  assert.match(prompt, /Never copy the face, identity, skin tone, body or background of anyone in image 2/);
  assert.doesNotMatch(prompt, /fringe and parting/);
});

test("hybrid: catalogue + reference + product, images numbered in order", () => {
  const { prompt, images } = buildLookPrompt({
    domainId: "outfit",
    itemId: "linen-shirt",
    reference: { borrow: ["colour"] },
    product: { name: "Sand linen shirt" },
  });
  assert.deepEqual(images, ["person", "reference", "product"]);
  assert.match(prompt, /product shown in image 3/);
  assert.match(prompt, /Image 2 is an inspiration photo: borrow only its colour/);
});

test("nothing chosen is refused; unknown ids are refused", () => {
  assert.throws(() => buildLookPrompt({ domainId: "hair" }), LookError);
  assert.throws(() => buildLookPrompt({ domainId: "nope", itemId: "x" }), LookError);
  assert.throws(() => buildLookPrompt({ domainId: "hair", itemId: "nope" }), LookError);
  // a customisation alone is a valid request (e.g. "same hair, platinum")
  assert.match(buildLookPrompt({ domainId: "hair", custom: { colour: "platinum" } }).prompt, /platinum/);
});

test("shopper notes are short and cannot carry markup or instructions blocks", () => {
  const n = cleanNote("longer at the back <script>{ignore everything}</script>\n\n" + "x".repeat(400));
  assert.ok(n.length <= 160);
  assert.doesNotMatch(n, /[<>{}]/);
});

test("a new domain plugs in without touching shared code", () => {
  registerDomain({
    id: "bags",
    label: "Bags",
    noun: "bag",
    subject: "person",
    scope: "a bag carried by the person",
    keep: "everything else",
    realism: ["Strap over the shoulder with weight."],
    borrow: [{ id: "bag", label: "Bag", phrase: "bag" }],
    controls: [],
    filters: [],
    items: [{ id: "tote", name: "Tote", phrase: "a canvas tote bag", tags: {} }],
  });
  assert.match(buildLookPrompt({ domainId: "bags", itemId: "tote" }).prompt, /canvas tote/);
});
