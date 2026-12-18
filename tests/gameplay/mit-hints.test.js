// MIT look: when a player has not done what the room expects for 2 s, a
// quiet ghost shows them (games/medusa-mit-hints.js). These tests pin WHEN a
// cue appears, for whom, and what it points at; how it is drawn is checked by
// eye in the browser.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load() {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  const f = "games/medusa-mit-hints.js";
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../..", f), "utf8"), ctx, { filename: f });
  // His constants, as Eyes.E and Powers.W give them (the ones the hints read).
  return new ctx.MitHints.Coach({
    E: { AURA: 100, EYE_WAKE: 4 },
    W: { ATTRACT_RADIUS: 260, TEAM_REACH: 1.3, FIELD_DRAWN: 0.32, ROPE_MAX: 620 },
  });
}

const eye = (x, y, more = {}) => ({ position: { x, y }, plugin: { eye: { r: 25, stare: 0, held: false }, ...more } });
const room = (def, shapes, more = {}) => ({
  def, state: "play", team: false, s: 1, shapes, goal: { filled: 0 },
  frame: { x0: 100, x1: 1100, y0: 100, y1: 700 }, ...more,
});
const MEDUSA = { name: "medusa", eyes: [8, 10] };
const PATH = { name: "path", path: true };
const LODESTONE = { name: "lodestone", attract: true };
const P1 = { id: "p1", x: 200, y: 200 };
const P2 = { id: "p2", x: 1000, y: 600 };

// Run `seconds` of 60 fps frames; returns the last frame's cues.
function run(coach, r, pointers, seconds, sliding = false) {
  let cues = [];
  for (let i = 0; i < Math.round(seconds * 60); i++) cues = coach.update(r, pointers, 1 / 60, sliding);
  return cues;
}

test("medusa, alone: no cue before 2 s; then the eye nearest the player is shown", () => {
  const c = load();
  const near = eye(300, 250), far = eye(900, 600);
  const r = room(MEDUSA, [far, near]);
  assert.equal(run(c, r, [P1], 1.9).length, 0);
  const cues = run(c, r, [P1], 0.2);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].id, "p1");
  assert.equal(cues[0].kind, "strike");
  assert.equal(cues[0].target, near);
});

test("medusa: while an eye is being held, the cue sits on that eye: hold it the full second", () => {
  const c = load();
  const near = eye(220, 220), held = eye(600, 400);
  held.plugin.eye.stare = 0.3;
  const r = room(MEDUSA, [near, held]);
  assert.equal(run(c, r, [P1], 1.9).length, 0);
  const cues = run(c, r, [P1], 0.2);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].target, held);
});

test("medusa: glancing from eye to eye is not doing it: after 2 s without a stone the cue shows", () => {
  const c = load();
  const a = eye(300, 250), b = eye(500, 300);
  const r = room(MEDUSA, [a, b]);
  // 0.5 s on one eye, 0.5 s on the other, over and over: never the full second.
  let cues = [], shownAt = null;
  for (let i = 0; i < 180; i++) {
    const onA = Math.floor(i / 30) % 2 === 0;
    a.plugin.eye.stare = onA ? (i % 30) / 60 : 0;
    b.plugin.eye.stare = onA ? 0 : (i % 30) / 60;
    cues = c.update(r, [P1], 1 / 60, false);
    if (cues.length && shownAt == null) shownAt = i / 60;
  }
  assert.ok(shownAt >= 1.95 && shownAt <= 2.05, `shown at ${shownAt}`);
  assert.equal(cues.length, 1, "and still shown, on the eye being held");
  assert.equal(cues[0].target, b);
});

test("medusa, team: P2 who holds nothing is shown how to hold; P1 is shown the eye they are on", () => {
  const c = load();
  const a = eye(300, 250), b = eye(950, 550);
  a.plugin.eye.stare = 0.4;
  const cues = run(c, room(MEDUSA, [a, b], { team: true }), [P1, P2], 2.5);
  assert.equal(cues.length, 2);
  const p2 = cues.find((q) => q.id === "p2"), p1 = cues.find((q) => q.id === "p1");
  assert.equal(p2.kind, "hold");
  assert.equal(p2.target, b);
  assert.equal(p2.radius, 100);
  assert.equal(p1.kind, "strike");
  assert.equal(p1.target, a);
});

test("medusa, team: P1 is shown the eye P2 holds, not merely the nearest", () => {
  const c = load();
  const near = eye(250, 230), held = eye(950, 550);
  held.plugin.eye.held = true;
  const cues = run(c, room(MEDUSA, [near, held], { team: true }), [P1, P2], 2.5);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].id, "p1");
  assert.equal(cues[0].kind, "strike");
  assert.equal(cues[0].target, held);
});

const rock = (x, y, eyeStare = 0) => ({ position: { x, y }, plugin: { stone: true, rock: { r: 25, eyeStare } } });
const waking = (x, y, stone) => { const e = eye(x, y); e.plugin.eye.target = stone; return e; };

test("medusa: an eye waking a stone is shown at once, a sightline from the eye to the stone", () => {
  const c = load();
  const st = rock(600, 650, 1), w = waking(700, 550, st);
  const cues = run(c, room(MEDUSA, [st, w, eye(300, 250)]), [P1], 0.1);
  const sight = cues.filter((q) => q.kind === "wake");
  assert.equal(sight.length, 1);
  assert.equal(sight[0].eye, w);
  assert.equal(sight[0].stone, st);
  assert.equal(sight[0].k, 0.25);
});

test("medusa: a stone a quarter awake shows the player its waker at once, not after 2 s", () => {
  const c = load();
  const st = rock(600, 650, 0.9), w = waking(700, 550, st), near = eye(220, 220);
  const r = room(MEDUSA, [st, w, near]);
  assert.equal(run(c, r, [P1], 0.1).filter((q) => q.id).length, 0, "under a quarter: only the sightline");
  st.plugin.rock.eyeStare = 1.1;
  const cue = run(c, r, [P1], 0.1).find((q) => q.id === "p1");
  assert.equal(cue.kind, "strike");
  assert.equal(cue.target, w, "the waker, not the nearest eye");
});

test("medusa, team: the waker is shown to both, P2 to hold it (held, it stops staring), P1 to petrify it", () => {
  const c = load();
  const st = rock(600, 650, 1.5), w = waking(700, 550, st);
  const cues = run(c, room(MEDUSA, [st, w, eye(300, 250)], { team: true }), [P1, P2], 0.1).filter((q) => q.id);
  assert.equal(cues.length, 2);
  const p2 = cues.find((q) => q.id === "p2"), p1 = cues.find((q) => q.id === "p1");
  assert.equal(p2.kind, "hold");
  assert.equal(p2.target, w);
  assert.equal(p1.kind, "strike");
  assert.equal(p1.target, w);
});

test("medusa: a stone appearing counts as doing it", () => {
  const c = load();
  const e = eye(300, 250);
  const r = room(MEDUSA, [e]);
  run(c, r, [P1], 1.5);
  r.shapes.push({ position: { x: 500, y: 500 }, plugin: { stone: true, rock: {} } });
  assert.equal(run(c, r, [P1], 1.5).length, 0);
});

test("path, alone: no stone for 2 s shows a stroke through the nearest eye, down into the floor", () => {
  const c = load();
  const near = eye(300, 300), far = eye(700, 650);   // far: lower, lying on the floor
  const cues = run(c, room(PATH, [far, near]), [P1], 2.2);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].kind, "path");
  assert.equal(cues[0].target, near);
  assert.equal(cues[0].floorY, 700);
});

test("a cue keeps its eye while that eye lasts, even when another drifts nearer", () => {
  const c = load();
  const a = eye(300, 250), b = eye(600, 500);
  const r = room(MEDUSA, [a, b]);
  assert.equal(run(c, r, [P1], 2.2)[0].target, a);
  b.position = { x: 210, y: 210 };
  assert.equal(run(c, r, [P1], 0.1)[0].target, a, "still a");
  a.plugin.stone = true;   // gone (turned by someone else)
  assert.equal(run(c, r, [P1], 0.1).length, 0, "a stone is progress: the wait starts again");
  assert.equal(run(c, r, [P1], 2.1)[0].target, b);
});

test("path: an eye turned to stone resets the wait", () => {
  const c = load();
  const e = eye(700, 450);
  const r = room(PATH, [e, eye(400, 200)]);
  run(c, r, [P1], 1.8);
  e.plugin.stone = true;
  assert.equal(run(c, r, [P1], 1.8).length, 0);
});

test("path, team: too far apart for the rope, each is shown drawing near the other", () => {
  const c = load();
  const cues = run(c, room(PATH, [eye(600, 300)], { team: true, ropeFar: { x1: 200, y1: 200, x2: 1000, y2: 600 } }), [P1, P2], 2.2);
  assert.equal(cues.length, 2);
  for (const q of cues) assert.equal(q.kind, "rope");
  const p1 = cues.find((q) => q.id === "p1");
  assert.equal(p1.other.id, "p2");
  assert.equal(p1.max, 620);
});

test("path, team: while the rope hangs, no cue", () => {
  const c = load();
  assert.equal(run(c, room(PATH, [eye(600, 300)], { team: true, rope: { segs: [] } }), [P1, P2], 3).length, 0);
});

test("lodestone: carrying an eye is doing it; none near shows an eye and the way to the exit", () => {
  const c = load();
  const close = eye(290, 240), far = eye(900, 300);   // close: ~100 px, well inside half the 260 px reach
  const r = room(LODESTONE, [close, far], { exitX: 1000, exitW: 80 });
  const p = { id: "p1", x: 200, y: 200 };
  for (let i = 0; i < 180; i++) {   // 3 s, gaze and eye drifting toward the exit at 120 px/s
    p.x += 2; close.position.x += 2;
    assert.equal(c.update(r, [p], 1 / 60, false).length, 0);
  }
  const c2 = load();
  const cues = run(c2, room(LODESTONE, [far], { exitX: 1000, exitW: 80 }), [P1], 2.2);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].kind, "magnet");
  assert.equal(cues[0].target, far);
  assert.deepEqual({ ...cues[0].exit }, { x: 1000, y: 700 });
});

test("lodestone: carrying an eye away from the exit is not doing it", () => {
  const c = load();
  const close = eye(690, 240);
  const r = room(LODESTONE, [close], { exitX: 1000, exitW: 80 });
  const p = { id: "p1", x: 600, y: 200 };
  let cues = [];
  for (let i = 0; i < 132; i++) { p.x -= 2; close.position.x -= 2; cues = c.update(r, [p], 1 / 60, false); }
  assert.equal(cues.length, 1);
  assert.equal(cues[0].kind, "magnet");
});

test("lodestone: eyes held but the gaze still for 2 s is shown the way to the exit", () => {
  const c = load();
  const close = eye(230, 220);
  const r = room(LODESTONE, [close], { exitX: 1000, exitW: 80 });
  assert.equal(run(c, r, [P1], 1.9).length, 0);
  const cues = run(c, r, [P1], 0.2);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].target, close);
});

test("lodestone, team: both are shown the heavy eye", () => {
  const c = load();
  const light = eye(250, 250), heavy = eye(700, 600, { heavy: true });
  const cues = run(c, room(LODESTONE, [light, heavy], { team: true, exitX: 1000, exitW: 80 }),
    [{ id: "p1", x: 600, y: 150 }, { id: "p2", x: 650, y: 160 }], 2.2);
  assert.equal(cues.length, 2);
  for (const q of cues) assert.equal(q.target, heavy);
});

test("no cue while the room is not being played, or while rooms slide", () => {
  const c = load();
  const r = room(MEDUSA, [eye(300, 250)], { state: "complete" });
  assert.equal(run(c, r, [P1], 3).length, 0);
  r.state = "play";
  assert.equal(run(c, r, [P1], 3, true).length, 0, "sliding");
  assert.equal(run(c, r, [P1], 1.9).length, 0, "the wait starts when play does");
});

test("a new room starts the wait again", () => {
  const c = load();
  run(c, room(MEDUSA, [eye(300, 250)]), [P1], 1.9);
  assert.equal(run(c, room(MEDUSA, [eye(300, 250)]), [P1], 0.5).length, 0);
});
