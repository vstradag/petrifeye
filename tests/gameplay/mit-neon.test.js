// MEDUSA's MIT look plays Bernat's Gazeboard on the Neon bridges. Its own
// input layer (games/mit/tracking.js) decides who is a player: seen for 1 s
// joins, unseen for 3 s leaves, two players switch the team moves on. These
// tests feed it through the real aggregator (fake bridge sockets) and the
// real hook (games/medusa-mit.js), on a virtual clock. MEDUSA's
// auto-calibration (shared/gaze/auto-calibrate.js) learns each wearer's
// offset from the room's eyes, as it does from MEDUSA's own.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// eyes: [{ x, y, r }] for the room on the board (his bodies: position, plugin.eye.r).
function world({ eyes = [] } = {}) {
  let now = 1000;
  const timers = [];
  const sockets = [];
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 1; sockets.push(this); }
    send() {} close() {}
  }
  FakeSocket.OPEN = 1;
  const ctx = {
    console, innerWidth: 1512, innerHeight: 982,
    performance: { now: () => now },
    setInterval: (fn, ms) => { timers.push({ fn, ms, next: now + ms }); return timers.length; },
    setTimeout: () => 0, clearTimeout: () => {}, clearInterval: () => {},
    WebSocket: FakeSocket, URL,
    location: { protocol: "https:", hostname: "localhost", search: "",
                href: "https://localhost:8443/games/medusa-analysis.html" },
    document: { addEventListener() {}, getElementById: () => null },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    addEventListener() {}, dispatchEvent: () => true,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  ctx.gazeboard = { room: { shapes: eyes.map((e, i) => ({ id: i + 1, position: { x: e.x, y: e.y }, plugin: { eye: { r: e.r } } })) } };
  for (const f of ["shared/tracking.js", "shared/attention.js", "shared/gaze/auto-calibrate.js",
                   "shared/gaze/gaze-aggregator.js", "games/mit/tracking.js", "games/medusa-mit.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../..", f), "utf8"), ctx, { filename: f });
  }
  ctx.GazeAggregator.init({ players: [{ id: 0, label: "P1", port: 8443 }, { id: 1, label: "P2", port: 8444 }] });
  ctx.MedusaMIT.connect();
  const send = (i, msg) => sockets[i].onmessage({ data: JSON.stringify({ type: "gaze", ...msg }) });
  const where = [{ x: 400, y: 300 }, { x: 1100, y: 600 }];
  // 60 fps frames; each bridge streams at 200 Hz while `on(i)` says so, and
  // the aggregator's own 200 ms re-publish timer runs as in the page.
  function run(ms, on, extra = {}) {
    const end = now + ms;
    while (now < end) {
      const frameEnd = now + 1000 / 60;
      for (; now < frameEnd; now += 5) {
        for (const i of [0, 1]) if (on(i)) send(i, { ...where[i], ...(extra[i] || {}) });
        for (const t of timers) while (t.next <= now) { t.fn(); t.next += t.ms; }
      }
      ctx.MedusaMIT.step(1 / 60);     // our per-frame loop in the page
      ctx.BoardTracking.update();     // his game loop
    }
    return ctx.BoardTracking.getPointers();
  }
  const look = (i, x, y) => { where[i] = { x, y }; };
  return { run, look, ctx, board: ctx.BoardTracking, aggregator: ctx.GazeAggregator };
}

test("two pairs of glasses become two players after a second, which switches the team moves on", () => {
  const w = world();
  w.run(800, () => true);
  assert.equal(w.board.players(), 0, "nobody has joined before 1 s");
  const ptrs = w.run(400, () => true);
  assert.equal(w.board.players(), 2);
  assert.equal(ptrs.map((p) => p.id).sort().join(","), "p1,p2");
});

test("one pair alone plays single player", () => {
  const w = world();
  const ptrs = w.run(1500, (i) => i === 0);
  assert.equal(w.board.players(), 1);
  assert.ok(Math.abs(ptrs[0].x - 400) < 1 && Math.abs(ptrs[0].y - 300) < 1, JSON.stringify(ptrs[0]));
});

test("a dropout shorter than 3 s keeps the player; longer and they leave, the other becomes p1", () => {
  const w = world();
  w.run(1500, () => true);
  assert.equal(w.board.players(), 2);
  const firstP1 = w.board.getPointers().find((p) => p.id === "p1");
  const p1Bridge = Math.abs(firstP1.x - 400) < 1 ? 0 : 1;
  w.run(2500, (i) => i !== p1Bridge);
  assert.equal(w.board.players(), 2, "still two after a 2.5 s dropout");
  const ptrs = w.run(1000, (i) => i !== p1Bridge);
  assert.equal(w.board.players(), 1, "left after 3 s unseen");
  assert.equal(ptrs.length, 1);
  assert.equal(ptrs[0].id, "p1", "the other player moved up to p1");
});

test("a stalled bridge is unseen at once, though the aggregator keeps re-publishing its last point", () => {
  const w = world();
  w.run(1500, () => true);
  const ptrs = w.run(400, (i) => i === 1);   // P1's glasses stop; P2 streams on
  assert.equal(ptrs.length, 1, "only the streaming player is seen");
  assert.ok(Math.abs(ptrs[0].x - 1100) < 1, "and it is P2");
});

test("glasses taken off are unseen", () => {
  const w = world();
  w.run(1500, () => true);
  const ptrs = w.run(400, () => true, { 0: { worn: false } });
  assert.equal(ptrs.length, 1);
  assert.ok(Math.abs(ptrs[0].x - 1100) < 1);
});

test("while the mouse stand-in drives (sim), the bridges do not reach the board", () => {
  const w = world();
  w.aggregator.setPublishing(false);
  w.run(1500, () => true);
  assert.equal(w.board.players(), 0);
  assert.equal(w.board.isExternal(), false, "the board stays on its own mouse and keys");
});

// Auto-calibration: a wearer whose glasses read 60 px right of where they look.
const EYE = { x: 700, y: 500, r: 30 };

test("looking at an eye through a 60 px bias, the board learns the bias and sees them on the eye", () => {
  const w = world({ eyes: [EYE] });
  w.look(0, EYE.x + 60, EYE.y);
  const ptrs = w.run(5000, (i) => i === 0);
  assert.equal(ptrs.length, 1);
  assert.ok(Math.abs(ptrs[0].x - EYE.x) < 6, `board sees x=${ptrs[0].x.toFixed(1)}, eye at ${EYE.x}`);
  const o = w.ctx.GazeAutoCalibrate.offsetFor("player-0");
  assert.ok(o && o.active && Math.abs(o.x + 60) < 6, JSON.stringify(o));
});

test("with auto-calibration off (settings), the board sees the raw gaze", () => {
  const w = world({ eyes: [EYE] });
  w.ctx.GazeAutoCalibrate.setEnabled(false);
  w.look(0, EYE.x + 60, EYE.y);
  const ptrs = w.run(5000, (i) => i === 0);
  assert.ok(Math.abs(ptrs[0].x - (EYE.x + 60)) < 1, `x=${ptrs[0].x}`);
});

test("gaze far from every eye teaches nothing", () => {
  const w = world({ eyes: [EYE] });
  w.look(0, EYE.x + 400, EYE.y);
  const ptrs = w.run(5000, (i) => i === 0);
  assert.ok(Math.abs(ptrs[0].x - (EYE.x + 400)) < 1, `x=${ptrs[0].x}`);
});

test("each wearer keeps their own offset", () => {
  const other = { x: 300, y: 250, r: 30 };
  const w = world({ eyes: [EYE, other] });
  w.look(0, EYE.x + 60, EYE.y);
  w.look(1, other.x, other.y - 40);
  w.run(5000, () => true);
  const a = w.ctx.GazeAutoCalibrate.offsetFor("player-0");
  const b = w.ctx.GazeAutoCalibrate.offsetFor("player-1");
  assert.ok(Math.abs(a.x + 60) < 6 && Math.abs(a.y) < 6, JSON.stringify(a));
  assert.ok(Math.abs(b.x) < 6 && Math.abs(b.y - 40) < 6, JSON.stringify(b));
});
