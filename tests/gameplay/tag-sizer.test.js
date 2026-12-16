// The AprilTags start small and grow until one pair of glasses sees all
// four, then one step more as a margin, so they end just above the smallest
// size that works. They never pass the default size (shared/gaze/tag-sizer.js).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function sizer(opts) {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  const f = "shared/gaze/tag-sizer.js";
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../..", f), "utf8"), ctx, { filename: f });
  return new ctx.TagSizer(opts);
}

// A Neon player as GazeAggregator.players() lists them.
const neon = (markers, more = {}) => ({ source: "neon", streaming: true, markers, ...more });

// Run `seconds` in 0.1 s ticks; `seen(size)` gives the players at that size.
// Returns every size the sizer asked for.
function run(s, seconds, seen) {
  const asked = [];
  for (let i = 0; i < Math.round(seconds * 10); i++) {
    const size = s.update(0.1, seen(s.size));
    if (size) asked.push(size);
  }
  return asked;
}

test("starts at the bridge's 60 px floor and grows by a fifth every 1.5 s while unseen", () => {
  const s = sizer();
  assert.equal(s.start(), 60);
  assert.equal(s.state, "growing");
  assert.deepEqual([...run(s, 4.6, () => [neon(0)])], [72, 86, 104]);
});

test("stops one step above the first size a pair of glasses sees steadily", () => {
  const s = sizer();
  s.start();
  const asked = run(s, 30, (size) => [neon(size >= 150 ? 4 : size >= 120 ? 2 : 0)]);
  assert.equal(s.state, "fitted");
  assert.equal(s.size, 215);   // 60 72 86 104 124 149 179: the first ≥ 150; then 215
  assert.equal(asked[asked.length - 1], 215, "the margin size is asked for, so the bridges hear it");
});

test("the margin never goes past the default 300 px", () => {
  const s = sizer();
  s.start();
  run(s, 60, (size) => [neon(size >= 260 ? 4 : 0)]);
  assert.equal(s.state, "fitted");
  assert.equal(s.size, 300);   // seen first at 268; the margin would be 322
});

test("two players: one seeing all four is enough", () => {
  const s = sizer();
  s.start();
  run(s, 30, (size) => [neon(size >= 140 ? 4 : 1), neon(size >= 100 ? 4 : 0)]);
  assert.equal(s.state, "fitted");
  assert.equal(s.size, 124);   // the second sees from 104, plus the margin
});

test("the ceiling is the size the tags had before, when that was given", () => {
  const s = sizer({ max: 250 });
  s.start();
  run(s, 60, () => [neon(0)]);
  assert.equal(s.size, 250);
});

test("a count left over from the old size, or a flicker, does not stop it", () => {
  const s = sizer();
  s.start();
  let t = 0;
  // 4/4 for 0.2 s (from before the change), then flickering 4 → 3 every 0.3 s.
  run(s, 5, () => { t += 0.1; return [neon(t <= 0.2 ? 4 : Math.floor(t / 0.3) % 2 ? 3 : 4)]; });
  assert.equal(s.state, "growing");
  assert.ok(s.size > 60);
});

test("seeing all four just as a step ends is let finish", () => {
  const s = sizer();
  s.start();
  let t = 0;
  run(s, 3, () => { t += 0.1; return [neon(t > 1.1 ? 4 : 0)]; });
  assert.equal(s.state, "fitted");
  assert.equal(s.size, 72);   // seen at 60, plus the margin
});

test("waits, without growing, while no Neon is streaming", () => {
  const s = sizer();
  s.start();
  assert.equal(run(s, 10, () => [neon(null, { streaming: false }), { source: "webcam", streaming: true, markers: null }]).length, 0);
  assert.equal(s.size, 60);
  assert.equal(s.state, "growing");
});

test("a player who isn't streaming is not waited for", () => {
  const s = sizer();
  s.start();
  run(s, 3, () => [neon(4), neon(0, { streaming: false })]);
  assert.equal(s.state, "fitted");
  assert.equal(s.size, 72);
});

test("never seen: it stops at the default 300 px, which is known to work", () => {
  const s = sizer();
  s.start();
  run(s, 60, () => [neon(0)]);
  assert.equal(s.state, "unseen");
  assert.equal(s.size, 300);
});

test("stop() ends a search: nothing more is asked", () => {
  const s = sizer();
  s.start();
  s.stop();
  assert.equal(s.state, "idle");
  assert.equal(run(s, 10, () => [neon(0)]).length, 0);
});
