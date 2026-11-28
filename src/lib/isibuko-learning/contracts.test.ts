import assert from "node:assert/strict";
import test from "node:test";
import {
  assessLearningPermission,
  validateInstagramUrl,
  validateLearningSourceUrl,
  validateLearningSubmission,
  type LearningPermission,
} from "./contracts.ts";

const permission: LearningPermission = {
  rightsBasis: "commercially-licensed",
  rightsHolder: "Creator Studio",
  agreementReference: "LIC-2026-001",
  agreementScope: "ai-training",
  commercialTraining: true,
  consentId: "CONSENT-001",
  allowsStorage: true,
  allowsAiAnalysis: true,
  allowsKnowledgeRetention: true,
  allowsTraining: true,
  allowsPersonImagery: true,
};

test("accepts HTTPS Instagram post and removes fragment", () => {
  const result = validateInstagramUrl("https://www.instagram.com/reel/ABC123/#comments");
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.url, "https://www.instagram.com/reel/ABC123/");
});

test("rejects non-Instagram URLs and credential-bearing URLs", () => {
  assert.equal(validateInstagramUrl("https://example.com/post").ok, false);
  assert.equal(validateInstagramUrl("https://user:pass@instagram.com/p/abc").ok, false);
  assert.equal(validateInstagramUrl("http://instagram.com/p/abc").ok, false);
});

test("permits knowledge analysis without silently granting training", () => {
  const result = assessLearningPermission(
    { ...permission, agreementScope: "product-use", allowsTraining: false, commercialTraining: false },
    { contentContainsPeople: false, now: new Date("2026-11-28T00:00:00Z") },
  );
  assert.equal(result.canStore, true);
  assert.equal(result.canAnalyse, true);
  assert.equal(result.canRetainKnowledge, true);
  assert.equal(result.canTrain, false);
});

test("blocks training when a person is shown without explicit person-imagery permission", () => {
  const result = assessLearningPermission(
    { ...permission, allowsPersonImagery: false },
    { contentContainsPeople: true, now: new Date("2026-11-28T00:00:00Z") },
  );
  assert.equal(result.canAnalyse, false);
  assert.equal(result.canRetainKnowledge, false);
  assert.equal(result.canTrain, false);
});

test("blocks revoked and expired permissions", () => {
  const revoked = assessLearningPermission(
    { ...permission, revokedAt: "2026-11-27T00:00:00Z" },
    { contentContainsPeople: true, now: new Date("2026-11-28T00:00:00Z") },
  );
  const expired = assessLearningPermission(
    { ...permission, expiresAt: "2026-11-27T00:00:00Z" },
    { contentContainsPeople: true, now: new Date("2026-11-28T00:00:00Z") },
  );
  assert.equal(revoked.canStore, false);
  assert.equal(expired.canAnalyse, false);
  const malformedRevocation = assessLearningPermission(
    { ...permission, revokedAt: "not-a-date" },
    { contentContainsPeople: true, now: new Date("2026-11-28T00:00:00Z") },
  );
  assert.equal(malformedRevocation.canStore, false);
  const emptyExpiry = assessLearningPermission(
    { ...permission, expiresAt: "" },
    { contentContainsPeople: true, now: new Date("2026-11-28T00:00:00Z") },
  );
  const emptyRevocation = assessLearningPermission(
    { ...permission, revokedAt: "" },
    { contentContainsPeople: true, now: new Date("2026-11-28T00:00:00Z") },
  );
  assert.equal(emptyExpiry.canAnalyse, false);
  assert.equal(emptyRevocation.canStore, false);
});

test("requires explicit permissions before a link submission is accepted", () => {
  const result = validateLearningSubmission({
    channel: "instagram_link",
    contentUrl: "https://www.instagram.com/p/ABC123/",
    mediaKind: "image",
    domain: "hairstyle",
    contentContainsPeople: true,
    permission,
  });
  assert.equal(result.ok, true);
});


test("allows analysis and derived knowledge retention without storing original media", () => {
  const result = assessLearningPermission(
    { ...permission, allowsStorage: false, agreementScope: "product-use", allowsTraining: false, commercialTraining: false },
    { contentContainsPeople: false, now: new Date("2026-11-28T00:00:00Z") },
  );
  assert.equal(result.canAnalyse, true);
  assert.equal(result.canRetainKnowledge, true);
  assert.equal(result.canStore, false);
  assert.equal(result.canTrain, false);
});


test("requires a declared agreement scope before learning", () => {
  const result = assessLearningPermission(
    { ...permission, agreementScope: null },
    { contentContainsPeople: false, now: new Date("2026-11-28T00:00:00Z") },
  );
  assert.equal(result.canAnalyse, false);
  assert.equal(result.canRetainKnowledge, false);
});

test("accepts authorised source URLs across supported learning platforms", () => {
  assert.equal(validateLearningSourceUrl("https://youtu.be/abc123", "youtube").ok, true);
  assert.equal(validateLearningSourceUrl("https://www.youtube.com/watch?v=abc123", "youtube").ok, true);
  assert.equal(validateLearningSourceUrl("https://www.facebook.com/watch/?v=123", "facebook").ok, true);
  assert.equal(validateLearningSourceUrl("https://www.tiktok.com/@creator/video/123", "tiktok").ok, true);
  assert.equal(validateLearningSourceUrl("https://www.pinterest.com/pin/123", "pinterest").ok, true);
  assert.equal(validateLearningSourceUrl("https://example.com/tutorial", "website").ok, true);
});

test("rejects a URL whose host does not match the selected learning source", () => {
  assert.equal(validateLearningSourceUrl("https://youtube.com/watch?v=1", "facebook").ok, false);
  assert.equal(validateLearningSourceUrl("http://youtube.com/watch?v=1", "youtube").ok, false);
  assert.equal(validateLearningSourceUrl("https://user:pass@youtube.com/watch?v=1", "youtube").ok, false);
});

test("validates a YouTube source submission with independent rights permissions", () => {
  const result = validateLearningSubmission({
    channel: "source_link",
    sourcePlatform: "youtube",
    contentUrl: "https://www.youtube.com/watch?v=abc123",
    mediaKind: "video",
    domain: "braiding",
    contentContainsPeople: true,
    permission: { ...permission, agreementScope: "product-use", allowsTraining: false, commercialTraining: false },
  });
  assert.equal(result.ok, true);
});
