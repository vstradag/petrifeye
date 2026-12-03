// A stalled gaze pointer must not build dwell. The real Tracking, aggregator
// (with fake bridge sockets), arbiter and dwell, on a virtual clock: P2 keeps
// streaming while P1's glasses stop, so the aggregator re-publishes P1's last
// position with every P2 sample. Before the fix that kept P1 "fresh" for 1.5 s.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function world() {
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
    WebSocket: FakeSocket, location: { protocol: "https:", hostname: "localhost", search: "" },
    document: { addEventListener() {}, getElementById: () => null },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    addEventListener() {}, dispatchEvent: () => true,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ["shared/tracking.js", "shared/dwell.js", "shared/attention.js", "shared/gaze/gaze-aggregator.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../..", f), "utf8"), ctx, { filename: f });
  }
  ctx.GazeAggregator.init({ players: [{ id: 0, label: "P1", port: 8443 }, { id: 1, label: "P2", port: 8444 }] });
  const send = (i, x, y) => sockets[i].onmessage({ data: JSON.stringify({ type: "gaze", x, y }) });
  const eye = { id: "A", x: 600, y: 500, radius: 40 };
  const arbiter = new ctx.AttentionArbiter({ captureRadius: 170 });
  let petrifiedAt = null;
  const dwell = new ctx.DwellTarget({
    id: "A", thresholdSec: 1.0, decayPerSec: 1.5,
    hitTest: (p) => focus.get(p.id) === "A",
    onComplete: () => { petrifiedAt = now; },
  });
  let focus = new Map();
  // One 60 fps frame; each player streams at 200 Hz while `on(i)` says so.
  function run(ms, on) {
    const end = now + ms;
    while (now < end) {
      const start = now, frameEnd = now + 1000 / 60;
      for (; now < frameEnd; now += 5) {
        if (on(0)) send(0, eye.x, eye.y);           // P1 holds perfectly still on A
        if (on(1)) send(1, 200, 200);               // P2 looks far away
        for (const t of timers) while (t.next <= now) { t.fn(); t.next += t.ms; }
      }
      const ptrs = ctx.Tracking.update();
      focus = arbiter.resolve(ptrs, petrifiedAt ? [] : [eye]);
      dwell.update(ptrs, (now - start) / 1000);
    }
    return ctx.Tracking.getPointers();
  }
  return { run, dwell, ctx, focus: () => focus, petrified: () => petrifiedAt, now: () => now };
}

test("identical coordinates from new samples are a real stare: it petrifies on time", () => {
  const w = world();
  const t0 = w.now();
  w.run(1200, () => true);
  assert.ok(w.petrified() != null, "petrified");
  assert.ok(Math.abs(w.petrified() - t0 - 1000) < 40, `after ${w.petrified() - t0} ms`);
});

test("a stalled pointer re-published with the other player's samples builds no dwell", () => {
  const w = world();
  w.run(500, () => true);                            // 0.5 s of real stare
  const before = w.dwell.progressFor("player-0");
  const ptrs = w.run(1100, (i) => i === 1);          // P1 stalls 1.1 s; P2 streams on
  assert.equal(w.petrified(), null, "no petrification from a frozen pointer");
  const gained = w.dwell.progressFor("player-0") - before;
  // At most the 300 ms freshness window (Wi-Fi bunching), never the stall.
  assert.ok(gained <= 0.32, `gained ${gained.toFixed(3)} s during the stall`);
  const p1 = ptrs.find((p) => p.id === "player-0");
  assert.ok(p1 && p1.held, "P1 is shown, held at its last place");
});

test("after the hold window the stalled pointer is withdrawn, and repeats do not revive it", () => {
  const w = world();
  w.run(400, () => true);
  const ptrs = w.run(1400, (i) => i === 1);          // past HOLD_MS (1.2 s); the aggregator still re-publishes to 1.5 s
  assert.equal(ptrs.find((p) => p.id === "player-0"), undefined, "withdrawn");
  assert.equal(w.petrified(), null);
});

test("when samples resume, the stare continues and completes", () => {
  const w = world();
  w.run(500, () => true);
  w.run(800, (i) => i === 1);                        // stall shorter than the hold window
  assert.equal(w.petrified(), null);
  w.run(700, () => true);
  assert.ok(w.petrified() != null, "completes after the stall");
});
