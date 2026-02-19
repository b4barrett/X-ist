const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadDetector() {
  const detectorPath = path.join(__dirname, "..", "detector.js");
  const source = fs.readFileSync(detectorPath, "utf8");
  const context = vm.createContext({ window: {}, console });
  vm.runInContext(source, context, { filename: detectorPath });
  return context.window.XFilterDetector;
}

const detector = loadDetector();

test("high-signal slop scores high and returns category hits", () => {
  const text = [
    "Hot take: This changes everything.",
    "Like and retweet if you agree.",
    "Most people don't realize the truth about this side hustle.",
    "Follow for more and drop your thoughts?"
  ].join(" ");

  const result = detector.scorePost(text, { isReply: false });

  assert.ok(result.score >= 60, "expected aggressive score for obvious slop");
  assert.equal(result.category, "slop");
  assert.equal(result.categoryHits.ai, true);
  assert.equal(result.categoryHits.engagement, true);
  assert.ok(result.counts.ai >= 1);
  assert.ok(result.counts.engagement >= 1);
});

test("neutral post stays low and clean", () => {
  const text = "Shipped a small bug fix today. Added unit tests and updated docs. Curious how others handle flaky network retries.";
  const result = detector.scorePost(text, { isReply: false });

  assert.ok(result.score < 15, "neutral post should remain low score");
  assert.equal(result.category, "clean");
  assert.equal(result.categoryHits.ai, false);
  assert.equal(result.categoryHits.engagement, false);
  assert.equal(result.categoryHits.bot, false);
});

test("dedupes repeated phrase matches", () => {
  const text = "Let that sink in. Let that sink in. Let that sink in.";
  const result = detector.scorePost(text, { isReply: false });

  assert.equal(result.counts.ai, 1, "repeated identical phrase should count once");
});

test("structural-only patterns are captured", () => {
  const text = [
    "1. First point",
    "2. Second point",
    "3. Third point",
    "4. Fourth point"
  ].join("\n");

  const result = detector.scorePost(text, { isReply: false });

  assert.equal(result.categoryHits.structural, true);
  assert.ok(result.counts.structural >= 1);
  assert.equal(result.counts.ai, 0);
  assert.equal(result.counts.engagement, 0);
  assert.equal(result.counts.bot, 0);
});

test("ai-template language is scored even without explicit old phrase list hits", () => {
  const text = [
    "Here's how to optimize your workflow in simple terms.",
    "Whether you're a beginner or advanced, this framework helps you execute faster.",
    "The bottom line is consistent outcomes."
  ].join(" ");

  const result = detector.scorePost(text, { isReply: false });

  assert.ok(result.score >= 25, "template-heavy AI-style text should score above low threshold");
  assert.equal(result.categoryHits.ai, true);
});
