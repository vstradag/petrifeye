// MIT look, room 2 (path): the stone path is laid by a brush tip that glides
// after the gaze, not on the gaze itself (Bernat's 17 Dec 2026 build), so a
// trembling, jumpy gaze still draws a smooth line. These tests run his real
// games/mit/powers.js with Matter.js, one 60 fps frame at a time.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function board() {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ["vendor/matter.min.js", "games/mit/powers.js"]) {
    if (f === "games/mit/powers.js") {
      ctx.Sound = { stone() {} };
      ctx.Elements = {
        segDist(px, py, x1, y1, x2, y2) {
          const dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy;
          const k = l ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l)) : 0;
          return Math.hypot(px - (x1 + k * dx), py - (y1 + k * dy));
        },
      };
    }
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../..", f), "utf8"), ctx, { filename: f });
  }
  const room = { s: 1, def: { path: true }, team: false, shapes: [], pieces: [], engine: ctx.Matter.Engine.create() };
  // where(t) gives the raw gaze at t seconds.
  const play = (seconds, where, t0 = 0) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      const t = t0 + i / 60;
      ctx.Powers.update(room, [{ id: "p1", ...where(t) }], 1 / 60);
    }
  };
  return { ctx, room, play };
}

// A tracker's tremble: deterministic noise of up to ±amp px on each axis.
function tremble(amp) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  return () => ({ dx: rnd() * amp, dy: rnd() * amp });
}

test("a gaze that only trembles in place lays no path", () => {
  const b = board(), noise = tremble(15);
  b.play(3, () => { const n = noise(); return { x: 500 + n.dx, y: 400 + n.dy }; });
  assert.equal(b.room.trail.length, 0);
});

test("a trembling sweep lays a smooth line: the tremble stays out of the path", () => {
  const b = board(), noise = tremble(15);
  b.play(2, (t) => { const n = noise(); return { x: 200 + 300 * t, y: 400 + n.dy }; });
  assert.ok(b.room.trail.length >= 5, `a path was laid (${b.room.trail.length} pieces)`);
  const off = Math.max(...b.room.trail.flatMap((g) => [Math.abs(g.y1 - 400), Math.abs(g.y2 - 400)]));
  assert.ok(off < 6, `the path strays ${off.toFixed(1)} px from the line; the gaze strayed up to 15`);
});

test("the path follows the gaze: when the gaze stops, it catches up to the dead zone", () => {
  const b = board();
  b.play(2, (t) => ({ x: 200 + 300 * t, y: 400 }));
  const moving = 800 - b.room.trail[b.room.trail.length - 1].x2;
  b.play(1, () => ({ x: 800, y: 400 }));
  const still = 800 - b.room.trail[b.room.trail.length - 1].x2;
  assert.ok(moving < 100, `while moving it trails ${moving.toFixed(0)} px behind`);
  assert.ok(still > 0 && still <= 26 + 12, `once still the path ends ${still.toFixed(0)} px short (dead zone + one piece)`);
});

test("a jump farther than PATH_JUMP starts a new path instead of joining", () => {
  const b = board();
  b.play(1, (t) => ({ x: 200 + 300 * t, y: 300 }));
  b.play(0.3, (t) => ({ x: 200 + 300 * (t - 1), y: 700 }), 1);   // short: the path's oldest part crumbles
  assert.ok(b.room.trail.every((g) => Math.abs(g.y2 - g.y1) < 50), "no piece bridges the jump");
  assert.ok(b.room.trail.some((g) => g.y1 > 650), "the new path was laid");
});

test("a small dot shows where the stone is being laid", () => {
  const b = board();
  b.play(0.5, () => ({ x: 500, y: 400 }));
  const arcs = [];
  const ctx = new Proxy({}, {
    get: (o, k) => (k === "arc" ? (x, y, r) => arcs.push({ x, y, r }) : k in o ? o[k] : () => {}),
    set: (o, k, v) => { o[k] = v; return true; },
  });
  b.ctx.Powers.drawTrail(ctx, b.room);
  assert.equal(arcs.length, 1);
  assert.deepEqual([arcs[0].x, arcs[0].y, arcs[0].r], [500, 400, 3]);
});
