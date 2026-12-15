// MIT look: the screen ratio. The board is laid out in a box of the chosen
// ratio (16:10 unless changed), centred in the window
// (games/medusa-mit-ratio.js, MedusaMIT.stage, games/mit/main.js layoutFrame).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function page({ W = 1920, H = 1080, stored } = {}) {
  const store = new Map(stored === undefined ? [] : [["petrifeye.mit.ratio", stored]]);
  const events = [];
  const ctx = {
    console, URL, innerWidth: W, innerHeight: H,
    location: { href: "https://localhost:8443/games/medusa-analysis.html" },
    document: { addEventListener() {}, getElementById: () => null },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    Event: class { constructor(t) { this.type = t; } },
    addEventListener() {}, dispatchEvent: (e) => { events.push(e.type); return true; },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ["games/medusa-mit-ratio.js", "games/medusa-mit.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../..", f), "utf8"), ctx, { filename: f });
  }
  return { ctx, store, events };
}
const plain = (o) => JSON.parse(JSON.stringify(o));

test("16:10 unless changed: in a 16:9 window the board's screen is narrower, centred", () => {
  const { ctx } = page();
  assert.deepEqual(plain(ctx.MitRatio.get()), { w: 16, h: 10 });
  assert.deepEqual(plain(ctx.MedusaMIT.stage()), { x: 96, y: 0, w: 1728, h: 1080 });
});

test("a window taller than the ratio: bars above and below", () => {
  const { ctx } = page({ W: 1280, H: 1024 });
  assert.deepEqual(plain(ctx.MedusaMIT.stage()), { x: 0, y: 112, w: 1280, h: 800 });
});

test("a chosen ratio is kept for next time, and the board is laid out again", () => {
  const { ctx, store, events } = page();
  ctx.MitRatio.set({ w: 4, h: 3 });
  assert.deepEqual(plain(ctx.MedusaMIT.stage()), { x: 240, y: 0, w: 1440, h: 1080 });
  assert.ok(events.includes("resize"), "his resize handler rebuilds the room");
  const again = page({ stored: store.get("petrifeye.mit.ratio") });
  assert.deepEqual(plain(again.ctx.MitRatio.get()), { w: 4, h: 3 });
});

test("free values between the presets work", () => {
  const { ctx } = page();
  ctx.MitRatio.set({ w: 21.5, h: 9 });
  const st = ctx.MedusaMIT.stage();
  assert.equal(st.w, 1920);
  assert.ok(Math.abs(st.h - 1920 * 9 / 21.5) < 1e-9);
});

test("a damaged saved value falls back to 16:10", () => {
  for (const bad of ["junk", '{"w":0,"h":10}', '{"w":-3,"h":2}', '{"w":"a","h":5}', "null"]) {
    const { ctx } = page({ stored: bad });
    assert.deepEqual(plain(ctx.MitRatio.get()), { w: 16, h: 10 }, bad);
  }
});
