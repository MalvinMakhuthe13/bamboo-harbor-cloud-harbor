import assert from "node:assert/strict";
import test from "node:test";
import { parseGeminiLearningOutput } from "./gemini.server.ts";

test("normalises a structured hair extraction and bounds confidence", () => {
  const result = parseGeminiLearningOutput({
    summary: "  Long knotless braids with a centre part. ",
    detectedDomain: "braiding",
    attributes: {
      hairstyle: "Knotless braids",
      braidTechnique: "Knotless box braids",
      visibleColours: ["black", "dark brown"],
      stylingDetails: ["centre part"],
    },
    visibleSteps: ["Sections are visible"],
    confidence: 1.7,
    uncertaintyNotes: [],
    tags: ["braids", "protective style"],
  });
  assert.equal(result.detectedDomain, "braiding");
  assert.equal(result.attributes.hairstyle, "Knotless braids");
  assert.equal(result.attributes.hairTexture, null);
  assert.equal(result.confidence, 1);
  assert.deepEqual(result.attributes.visibleColours, ["black", "dark brown"]);
});

test("does not accept an unknown domain or unbounded text", () => {
  const result = parseGeminiLearningOutput({
    summary: "x".repeat(1000),
    detectedDomain: "medical-diagnosis",
    attributes: { fabricAppearance: "y".repeat(300) },
    confidence: -4,
    visibleSteps: [],
    uncertaintyNotes: [],
    tags: [],
  });
  assert.equal(result.detectedDomain, "unclassified");
  assert.equal(result.summary.length, 700);
  assert.equal(result.attributes.fabricAppearance?.length, 160);
  assert.equal(result.confidence, 0);
});

test("rejects malformed JSON and unexpected root values", () => {
  assert.throws(() => parseGeminiLearningOutput("{not json"));
  assert.throws(() => parseGeminiLearningOutput(null));
});
