// A small stand-in for MEDUSA, for the estimator's tests: eyes, gaze samples
// at their own rate, render frames at another, and the game's OWN arbiter and
// dwell (shared/attention.js, shared/dwell.js) deciding locks and
// petrification. The estimator is fed exactly what the page hook feeds it.
"use strict";

global.window = global.window || global;
require("../../shared/attention.js");
require("../../shared/dwell.js");
const { AttentionArbiter, DwellTarget } = global.window;
const Estimator = require("../../shared/adaptive/estimator.js");

// Deterministic PRNG (mulberry32).
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A path made of segments: [{ until: ms, at: {x,y} } | { until, from, to } | { until, none: true }].
// `from`/`to` move linearly over the segment; `none` produces no samples.
function path(segments) {
  return (t) => {
    let start = 0;
    for (const s of segments) {
      if (t < s.until) {
        if (s.none) return null;
        if (s.at) return { x: s.at.x, y: s.at.y };
        const k = (t - start) / (s.until - start);
        return { x: s.from.x + (s.to.x - s.from.x) * k, y: s.from.y + (s.to.y - s.from.y) * k };
      }
      start = s.until;
    }
    const last = segments[segments.length - 1];
    return last.none ? null : last.at || last.to;
  };
}

function eyes(list) {
  return list.map((e) => ({ id: e.id, x: e.x, y: e.y, r: e.r || 30, live: true }));
}

// Runs a session. players: [{ key, path(t) or agent, hz = 120, kind = "neon", role }]
function run(opts) {
  const {
    fps = 60, durMs, mode = "compete", dwell = 1.0, decay = 1.5, cap = 170,
    players, est = Estimator.create({ players: players.map((p) => ({ key: p.key, role: p.role })), constants: opts.constants }),
    revive = 0, freeze = false, onFrame = null, repeatSamples = false,
    pause = null,             // [fromMs, toMs]: the game runs, the estimator sees no frames
  } = opts;
  const world = eyes(opts.eyes);
  const arbiter = new AttentionArbiter({ captureRadius: cap });
  const petrifiedAt = new Map();
  const dwellOf = new Map();
  for (const e of world) {
    dwellOf.set(e.id, new DwellTarget({
      id: e.id, thresholdSec: dwell, decayPerSec: decay,
      hitTest: (ptr) => e.live && focus.get(ptr.id) === e.id,
      onComplete: (ptr) => {
        e.live = false;
        petrifiedAt.set(e.id, t);
        // The page hook ignores petrifications while the estimator is off.
        if (!(pause && t >= pause[0] && t < pause[1])) est.petrified({ t, eyeId: e.id, by: [ptr.id] });
      },
    }));
  }
  const ps = players.map((p) => ({
    ...p, hz: p.hz || 120, kind: p.kind || "neon", seq: 0, next: 0, latest: null, fresh: [],
  }));
  let focus = new Map();
  let t = 0, prevT = 0, prevFed = null;
  const frameMs = 1000 / fps;
  const log = [];

  for (let f = 0; t <= durMs; f++) {
    t = f * frameMs;
    const dt = f === 0 ? 1 / fps : (t - prevT) / 1000;
    prevT = t;
    for (const e of world) {
      if (!e.live && revive && t - petrifiedAt.get(e.id) >= revive) { e.live = true; dwellOf.get(e.id).reset(); }
    }
    // Samples since the last frame.
    for (const p of ps) {
      p.fresh = [];
      while (p.next <= t) {
        const pos = p.path ? p.path(p.next) : p.agent(p.next, { world, focus: focus.get(p.key) });
        if (pos) {
          const s = { t: p.next, x: pos.x, y: pos.y, seq: ++p.seq };
          p.fresh.push(s);
          p.latest = s;
        }
        p.next += 1000 / p.hz;
      }
    }
    // The game: pointers as Tracking hands them on (shared/tracking.js),
    // dated by the last sample's arrival: fresh up to 300 ms, then held at
    // their place (no dwell gained or lost), withdrawn after 1.2 s. The
    // longer hold near a screen edge is not modelled. Then the arbiter and
    // the dwell.
    const pointers = [];
    for (const p of ps) {
      if (!p.latest || t - p.latest.t > 1200) continue;
      pointers.push({ id: p.key, x: p.latest.x, y: p.latest.y, held: t - p.latest.t > 300 });
    }
    const live = world.filter((e) => e.live).map((e) => ({ id: e.id, x: e.x, y: e.y, radius: e.r }));
    focus = arbiter.resolve(pointers, live);
    if (mode === "compete") for (const e of world) dwellOf.get(e.id).update(pointers, dt);

    if (pause && t >= pause[0] && t < pause[1]) { log.push({ t, focus: new Map(focus) }); continue; }
    // As the page hook does: dt is the time since the estimator's last frame.
    const fedDt = prevFed == null ? dt : (t - prevFed) / 1000;
    prevFed = t;
    const frame = {
      t, dt: fedDt, dwell, decay, mode, captureRadius: cap,
      eyes: world.map((e) => ({ id: e.id, x: e.x, y: e.y, r: e.r, eyeR: e.r * 0.42, reach: Math.max(e.r, cap), live: e.live })),
      players: ps.map((p) => {
        const ptr = pointers.find((q) => q.id === p.key);
        const samples = repeatSamples && !p.fresh.length && p.latest ? [p.latest] : p.fresh;
        return {
          key: p.key, present: !!ptr, held: !!(ptr && ptr.held), samples,
          calX: 0, calY: 0, focus: focus.get(p.key) || null,
          source: { kind: p.kind, streaming: true, markers: 4 },
        };
      }),
    };
    if (freeze) deepFreeze(frame);
    est.frame(frame);
    if (onFrame) onFrame(t, { est, world, focus, frame });
    log.push({ t, focus: new Map(focus) });
  }
  return { est, world, log, round: est.current() };
}

function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

const ev = (round, type, k) => round.events.filter((e) => e.type === type && (k == null || e.k === k));

module.exports = { run, path, rng, eyes, ev, Estimator, deepFreeze };
