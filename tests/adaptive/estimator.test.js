// node --test "tests/adaptive/*.test.js"
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { run, path, rng, ev, Estimator } = require("./sim.js");

const A = { id: "A", x: 500, y: 400 };
const B = { id: "B", x: 1100, y: 400 };
const FAR_AWAY = { x: 500, y: 900 };          // 500 px below A: ≈ 2.9 × reach
const hold = (at, until) => ({ until, at });
const one = (p, extra = {}) => [{ key: "p1", path: path(p), ...extra }];
const attempts = (r, k = "p1") => ev(r.round, "attempt", k);
const breaks = (r, k = "p1") => ev(r.round, "break", k);
const lastSnap = (r, k = "p1") => r.est.view().find((v) => v.key === k).last;

// ------------------------------------------------------------ attempts
test("a steady stare is one successful attempt, no breaks, exposure = dwell", () => {
  const r = run({ durMs: 1500, eyes: [A, B], players: one([hold(A, 9e9)]) });
  const [a] = attempts(r);
  assert.equal(a.outcome, "success");
  assert.equal(a.countable, true);
  assert.equal(a.breaks, 0);
  assert.ok(Math.abs(a.locked - 1.0) < 0.02, `locked ${a.locked}`);
});

test("a slow exit that stays near and comes back is a RECOVERED DRIFT", () => {
  const out = { x: 730, y: 400 }, back = { x: 670, y: 400 };
  const r = run({
    durMs: 2500, eyes: [A, B],
    players: one([hold(A, 200), { until: 487, from: A, to: out }, hold(out, 587),
                  { until: 662, from: out, to: back }, { until: 9e9, from: back, to: A }]),
  });
  const [b] = breaks(r);
  assert.equal(b.cls, "drift");
  assert.equal(b.outcome, "recovered");
  assert.equal(attempts(r)[0].outcome, "success");
});

test("a saccade far away before completion is a TERMINAL DEPARTURE, and a near-success", () => {
  const r = run({ durMs: 2000, eyes: [A, B], players: one([hold(A, 700), hold(FAR_AWAY, 9e9)]) });
  const [b] = breaks(r), [a] = attempts(r);
  assert.equal(b.cls, "departure");
  assert.equal(b.outcome, "terminal");
  assert.equal(a.outcome, "fail");
  assert.equal(a.cls, "departure");
  assert.equal(a.skillNear, true);
});

// -------------------------------------------------- the classifier (correction 5)
test("the break classification is exhaustive: all four kinematic cells", () => {
  const k = Estimator.classifyKinematics;
  assert.equal(k(5000, 2.0, 1100), "departure");   // fast, far
  assert.equal(k(300, 1.3, 1100), "drift");        // slow, near
  assert.equal(k(5000, 1.3, 1100), "ambiguous");   // fast, near
  assert.equal(k(300, 2.0, 1100), "ambiguous");    // slow, far
  // Boundaries belong to fast / far, as written.
  assert.equal(k(1100, 1.5, 1100), "departure");
});

test("fast-but-near and slow-but-far exits are AMBIGUOUS, not departures", () => {
  // Fast & near: a jump to 1.35 × reach, just past the release radius.
  const nearJump = run({ durMs: 1600, eyes: [A, B], players: one([hold(A, 300), hold({ x: 730, y: 400 }, 9e9)]) });
  assert.equal(breaks(nearJump)[0].cls, "ambiguous");
  // Slow & far: drifting away at 500 px/s and keeping going.
  const slowFar = run({ durMs: 1600, eyes: [A, B], players: one([hold(A, 300), { until: 9e9, from: A, to: { x: 500 + 0.5 * 9e9, y: 400 } }]) });
  assert.equal(breaks(slowFar)[0].cls, "ambiguous");
});

// ---------------------------------------- switches, petrification (correction 9)
test("a jump to another eye is a SWITCH; the new eye gets its own attempt", () => {
  const r = run({ durMs: 2500, eyes: [A, B], players: one([hold(A, 400), hold(B, 9e9)]) });
  const as = attempts(r);
  assert.equal(breaks(r)[0].cls, "switch");
  assert.equal(breaks(r)[0].switchTo, "B");
  assert.deepEqual(as.map((a) => [a.eye, a.outcome]), [["A", "fail"], ["B", "success"]]);
});

test("switching away and back before the progress drains recovers the attempt", () => {
  const r = run({ durMs: 2500, eyes: [A, B], players: one([hold(A, 500), hold(B, 700), hold(A, 9e9)]) });
  const aBreaks = breaks(r).filter((b) => b.eye === "A");
  assert.equal(aBreaks[0].cls, "switch");
  assert.equal(aBreaks[0].outcome, "recovered");
  const byEye = Object.fromEntries(attempts(r).map((a) => [a.eye, a.outcome]));
  assert.equal(byEye.A, "success");
  assert.equal(byEye.B, "fail");
});

test("an eye petrified by the OTHER player preempts the attempt: censored, exposure kept", () => {
  const r = run({
    durMs: 1500, eyes: [A, B],
    players: [
      { key: "p1", path: path([hold(FAR_AWAY, 300), hold(A, 9e9)]) },
      { key: "p2", path: path([hold(A, 9e9)]) },
    ],
  });
  const p1 = attempts(r, "p1")[0], p2 = attempts(r, "p2")[0];
  assert.equal(p2.outcome, "success");
  assert.equal(p1.outcome, "preempted");
  assert.equal(p1.countable, false);
  const p1State = r.est.current().snapshots.filter((s) => s.k === "p1").pop();
  assert.ok(p1State.model.L > 0.6, "locked time before the preemption still counts as exposure");
  assert.equal(p1State.att.preempted, 1);
  assert.equal(p1State.decision.of, 0, "a preempted attempt is not in the near-success history");
});

test("cooperative: a joint petrification before the solo dwell is 'joint' and censored", () => {
  const r = run({ durMs: 600, mode: "coop", eyes: [A, B], players: one([hold(A, 9e9)]), onFrame: (t, { est }) => {
    if (Math.abs(t - 500) < 8) est.petrified({ t, eyeId: "A", by: ["p1", "p2"] });
  } });
  const [a] = attempts(r);
  assert.equal(a.outcome, "joint");
  assert.equal(a.countable, false);
});

test("cooperative: the solo-equivalent dwell completes an attempt without petrifying anything", () => {
  const r = run({ durMs: 2100, mode: "coop", eyes: [A, B], players: one([hold(A, 9e9)]) });
  const as = attempts(r);
  assert.equal(as.length, 1, "staring on, waiting for the partner, is not a second attempt");
  assert.equal(as[0].outcome, "success");
  assert.equal(as[0].by, "solo-equivalent dwell");
  assert.equal(ev(r.round, "petrified").length, 0);
  const snap = lastSnap(r);
  assert.ok(Math.abs(snap.model.L - 1.0) < 0.03, `waiting adds no exposure (L ${snap.model.L})`);
  assert.ok(snap.diag.waitDoneSec > 1.0, `waiting is logged (${snap.diag.waitDoneSec})`);
  assert.ok(snap.decision.tryClock < 1.2, `waiting does not run the rescue clock (${snap.decision.tryClock})`);
});

test("cooperative: leaving a completed eye is not a failure; it is fresh again once drained", () => {
  // 1.5 s on A (success at 1 s, then waiting), a glance away shorter than the
  // drain (1 s / 1.5 per s ≈ 0.67 s), back, then away long enough, then a
  // full new stare: two successes, no failures.
  const r = run({ durMs: 5200, mode: "coop", eyes: [A, B], players: one([
    hold(A, 1500), hold(FAR_AWAY, 1800), hold(A, 2300), hold(FAR_AWAY, 3500), hold(A, 9e9)]) });
  const as = attempts(r);
  assert.deepEqual(as.map((a) => a.outcome), ["success", "success"]);
  assert.equal(breaks(r).length, 0, "no attempt was open while away from a completed eye");
});

// --------------------------------------------- missing samples (corrections 9, 10)
test("a pause in the estimator (or a page in the background) censors, and is not counted as missing data", () => {
  // The game runs throughout; the estimator sees no frame from 500 to 2500 ms.
  const r = run({ durMs: 4000, mode: "coop", eyes: [A, B], pause: [500, 2500], players: one([hold(A, 9e9)]) });
  const as = attempts(r);
  assert.equal(as[0].censored, true, "the attempt open across the pause");
  assert.equal(as[0].countable, false);
  const [g] = ev(r.round, "gap", "p1");
  assert.match(g.cause, /not observed/);
  assert.ok(Math.abs(g.dur - 2000) < 40, `gap ${g.dur} ms`);
  assert.equal(g.censoring, true);
  assert.ok(lastSnap(r).avail.cov > 0.95, `coverage of the watched time ${lastSnap(r).avail.cov}`);
});

test("a gap ≥ 300 ms censors the open attempt; locked time before it stays in exposure", () => {
  const r = run({ durMs: 1600, eyes: [A, B], players: one([hold(A, 300), { until: 800, none: true }, hold(A, 9e9)]) });
  const [a] = attempts(r);
  assert.equal(a.censored, true);
  assert.equal(a.censorReason, "gap");
  assert.equal(a.countable, false, "the game's success here was partly earned on a frozen pointer");
  const snap = r.est.current().snapshots.filter((s) => s.k === "p1").pop();
  assert.ok(snap.model.L > 0.3 && snap.model.L < 0.5, `exposure ${snap.model.L}`);
  assert.ok(snap.avail.frozenFresh > 0, "the pointer stayed 'fresh' to the game while no samples came");
  const [g] = ev(r.round, "gap", "p1");
  assert.equal(g.censoring, true);
});

test("a short gap (< 300 ms) is excluded from exposure but does not censor", () => {
  const r = run({ durMs: 1600, eyes: [A, B], players: one([hold(A, 300), { until: 520, none: true }, hold(A, 9e9)]) });
  const [a] = attempts(r);
  assert.equal(a.censored, false);
  assert.equal(a.outcome, "success");
  assert.ok(a.locked < 0.98, `uncovered time is not locked time (${a.locked})`);
});

test("re-published samples (same seq) are not new observations", () => {
  // The aggregator re-sends the last position every 200 ms; the page sees the
  // same sample many times. Here every frame without a new sample re-delivers
  // the previous one.
  const p = [hold(A, 300), { until: 1300, none: true }, hold(A, 9e9)];
  const plain = run({ durMs: 2000, eyes: [A, B], players: one(p) });
  const repeated = run({ durMs: 2000, eyes: [A, B], players: one(p), repeatSamples: true });
  const s1 = plain.round.snapshots.filter((s) => s.k === "p1").pop();
  const s2 = repeated.round.snapshots.filter((s) => s.k === "p1").pop();
  assert.equal(s2.avail.cov, s1.avail.cov);
  assert.ok(s2.avail.repeats > 0);
  assert.equal(attempts(repeated)[0].censored, true, "a stall is a gap even if the last sample keeps arriving");
});

test("render rate does not change sample-based measures (correction 10)", () => {
  const g = rng(7);
  const jitter = Array.from({ length: 4000 }, () => [(g() - 0.5) * 6, (g() - 0.5) * 6]);
  const noisy = (t) => {
    const j = jitter[Math.floor(t / (1000 / 120)) % jitter.length];
    if (t >= 3500) return null;            // every run sees the same samples, whatever its last frame
    const base = t < 700 ? A : t < 1500 ? FAR_AWAY : t < 3000 ? B : A;
    return { x: base.x + j[0], y: base.y + j[1] };
  };
  const results = [30, 60, 144].map((fps) => run({ fps, durMs: 3700, eyes: [A, B], players: [{ key: "p1", path: noisy }] }));
  const snaps = results.map((r) => r.round.snapshots.filter((s) => s.k === "p1").pop());
  const ends = results.map((r) => ev(r.round, "player-end", "p1")[0] || r.est.newRound(3701).events.find((e) => e.type === "player-end"));
  const samples = ends.map((e) => e.samples);
  assert.ok(samples.every((n) => n === samples[0]), `samples per render rate ${samples}`);
  const prec = snaps.map((s) => s.prec.rms);
  assert.ok(prec.every((x) => Math.abs(x - prec[0]) < 1e-9), `precision ${prec}`);
  const outcomes = results.map((r) => attempts(r).map((a) => `${a.eye}:${a.outcome}:${a.cls}`).join(","));
  assert.ok(outcomes.every((o) => o === outcomes[0]), outcomes.join(" | "));
  // Exposure is a DURATION, integrated over frames exactly as the game
  // integrates dwell, so each lock's start and end can move by up to one frame
  // (33 ms at 30 fps). Three lock boundaries here: at most ~0.1 s apart.
  const L = ends.map((e) => e.m.L);
  assert.ok(Math.max(...L) - Math.min(...L) < 0.1, `exposure ${L}`);
  const units = snaps.map((s) => s.acc.units);
  assert.ok(units.every((u) => u === units[0]), `accuracy units ${units}`);
});

test("accuracy-proxy units are lock episodes, not samples or frames", () => {
  // One long stare: thousands of samples and frames, ONE unit.
  const r = run({ durMs: 3000, mode: "coop", eyes: [A, B], players: one([hold({ x: 540, y: 400 }, 9e9)]) });
  const snap = r.round.snapshots.filter((s) => s.k === "p1").pop();
  assert.equal(snap.acc.units, 0, "the episode is still open");
  const end = r.est.newRound(3001).events.find((e) => e.type === "player-end");
  assert.equal(end.units.length, 1);
  assert.ok(Math.abs(end.units[0].d - 40) < 1e-6);
});

// -------------------------------------------- availability vs behaviour (correction 1)
test("availability is sample coverage; fixating is behaviour, measured separately", () => {
  const g = rng(3);
  const restless = (t) => ({ x: 200 + g() * 1200, y: 200 + g() * 500 });     // samples always, never still
  const stillButPatchy = (t) => (Math.floor(t / 400) % 2 === 0 ? A : null);  // still, data half the time
  const r = run({ durMs: 8000, mode: "coop", eyes: [A, B], players: [
    { key: "p1", path: restless }, { key: "p2", path: stillButPatchy },
  ] });
  const s1 = r.round.snapshots.filter((s) => s.k === "p1").pop();
  const s2 = r.round.snapshots.filter((s) => s.k === "p2").pop();
  assert.ok(s1.avail.cov > 0.98 && s1.avail.still < 0.2, JSON.stringify(s1.avail));
  assert.ok(s2.avail.cov < 0.75 && s2.avail.still > 0.9, JSON.stringify(s2.avail));
});

// ---------------------------------------------------- near-successes (correction 6)
function sequence(steps) {
  // Each step 2 s on eye A, which comes back 0.9 s after it is petrified:
  // "S" stare to success, "N" reach 0.7 then leave far (a skill
  // near-success), "D" reach 0.7 then drift out slowly (an accuracy
  // near-success), "F" leave early at 0.2.
  const segs = [];
  let t = 0;
  for (const s of steps) {
    if (s === "S") { segs.push(hold(A, t + 1100)); segs.push(hold(FAR_AWAY, t + 2000)); }
    else if (s === "N") { segs.push(hold(A, t + 700)); segs.push(hold(FAR_AWAY, t + 2000)); }
    else if (s === "F") { segs.push(hold(A, t + 200)); segs.push(hold(FAR_AWAY, t + 2000)); }
    else if (s === "D") {
      segs.push(hold(A, t + 700));
      segs.push({ until: t + 1000, from: A, to: { x: 730, y: 400 } });
      segs.push(hold({ x: 730, y: 400 }, t + 2000));
    }
    t += 2000;
  }
  segs.push(hold(FAR_AWAY, 9e9));
  return run({ durMs: t + 1100, revive: 900, eyes: [A, B], players: one(segs) });
}

test("the near-success count covers ALL resolved attempts, successes included", () => {
  const nearOf = (steps) => {
    const r = sequence(steps);
    const outs = attempts(r).filter((a) => a.countable).map((a) => (a.outcome === "success" ? "S" : a.skillNear ? "N" : "F"));
    const d = lastSnap(r).decision;
    return { outs: outs.join(""), near: d.near, of: d.of };
  };
  assert.deepEqual(nearOf(["N", "S", "N"]), { outs: "NSN", near: 2, of: 3 });
  assert.deepEqual(nearOf(["N", "N", "S", "S"]), { outs: "NNSS", near: 1, of: 3 }, "older near-successes leave the window");
  assert.deepEqual(nearOf(["N", "F", "S"]), { outs: "NFS", near: 1, of: 3 }, "an early failure takes a slot");
  // A near-success by drift is an accuracy problem: it fills a slot, but is not counted.
  const drift = sequence(["N", "D", "S"]);
  const d = lastSnap(drift).decision;
  assert.equal(d.of, 3);
  assert.equal(d.near, 1);
});

// --------------------------------------------- rescue timer, trying time (correction 8)
test("the rescue clock runs on trying time only", () => {
  // 6 s on an eye leaving at 0.2 each time (trying, failing), then 10 s looking
  // at nothing (not trying), then 7 s more of trying.
  const segs = [];
  let t = 0;
  const tryFor = (ms) => { const end = t + ms; while (t < end) { segs.push(hold(A, t + 200)); segs.push(hold(FAR_AWAY, t + 500)); t += 500; } };
  tryFor(6000);
  segs.push(hold({ x: 1400, y: 900 }, t + 10000)); t += 10000;
  tryFor(7000);
  const r = run({ durMs: t, mode: "coop", eyes: [A, B], players: one(segs) });
  const snaps = r.round.snapshots.filter((s) => s.k === "p1");
  const at = (ms) => snaps.find((s) => s.t >= ms);
  // (The rescue clock itself restarts whenever a would-be easing happens, so
  // the clock it runs on is checked directly.)
  const idle = at(15500).decision.tryClock - at(6500).decision.tryClock;
  assert.ok(idle < 1.5, `the clock barely moved while not trying (${idle} s)`);
  const end = snaps[snaps.length - 1].decision;
  assert.ok(end.tryClock > 10 && end.tryClock < 14.5, `trying time ${end.tryClock}`);
});

// ---------------------------------------------------- the would-be controller
test("decisions are suppressed in the start window, when competing, and by the min gap", () => {
  // A player who keeps leaving near the end: strong evidence to ease.
  const segs = [];
  for (let t = 0; t < 30000; t += 1700) { segs.push(hold(A, t + 700)); segs.push(hold(FAR_AWAY, t + 1700)); }
  const coop = run({ durMs: 30000, mode: "coop", eyes: [A, B], players: one(segs) });
  const snaps = coop.round.snapshots.filter((s) => s.k === "p1");
  assert.ok(snaps.filter((s) => s.availSec < 5).every((s) => s.decision.suppressed === "start window" || s.decision.action === "hold"));
  const changes = ev(coop.round, "would-change", "p1");
  assert.ok(changes.length >= 1, "it would ease");
  assert.equal(changes[0].action, "ease");
  for (let i = 1; i < changes.length; i++) assert.ok(changes[i].t - changes[i - 1].t >= 10000 - 50, "min gap");
  assert.ok(changes.every((c) => c.applied === false));
  const compete = run({ durMs: 30000, mode: "compete", revive: 100, eyes: [A, B], players: one(segs) });
  assert.equal(ev(compete.round, "would-change").length, 0);
  assert.ok(compete.round.snapshots.some((s) => s.decision.suppressed === "competitive: dwell is not adapted"));
});

test("required certainty rises 0.80 → 0.95 with available play time", () => {
  const { Q0, Q_RISE, Q_TAU_S } = Estimator.DEFAULTS;
  const q = (s) => Q0 + Q_RISE * (1 - Math.exp(-s / Q_TAU_S));
  assert.ok(Math.abs(q(0) - 0.8) < 1e-12);
  assert.ok(Math.abs(q(60) - 0.8948) < 1e-4);
  assert.ok(Math.abs(q(120) - 0.9297) < 1e-4);
});

// ------------------------------------------------------------- read-only
test("the estimator never writes to what it is given", () => {
  // Every frame object is deep-frozen; any write would throw in strict mode.
  assert.doesNotThrow(() => run({ durMs: 3000, freeze: true, eyes: [A, B], players: one([hold(A, 700), hold(B, 9e9)]) }));
});

// ------------------------------------------- recovering known behaviour (simulation)
test("simulated players: departures and drifts are told apart, h is recovered", () => {
  // An agent with a known terminal-departure hazard and a known rate of short
  // slow drifts it comes back from.
  const H = 0.35, LAMBDA = 0.8, OFF = 0.12;
  const g = rng(11);
  const eyesAt = [A, B, { id: "C", x: 800, y: 700 }];
  let state = { mode: "lock", eye: 0, until: 0, start: 0 };
  let lastT = 0;
  const truth = { departures: 0, drifts: 0, lockedMs: 0 };
  const agent = (t) => {
    const dt = (t - lastT) / 1000; lastT = t;
    const e = eyesAt[state.eye];
    if (state.mode === "lock") {
      truth.lockedMs += dt * 1000;
      if (g() < H * dt) { state = { mode: "away", until: t + 1200, eye: state.eye }; truth.departures++; return FAR_AWAY; }
      if (g() < LAMBDA * dt) { state = { mode: "drift", start: t, until: t + 250 + (-Math.log(1 - g()) * OFF * 1000), eye: state.eye }; truth.drifts++; }
      return { x: e.x, y: e.y };
    }
    if (state.mode === "drift") {
      if (t >= state.until) { state = { mode: "lock", eye: state.eye }; return { x: e.x, y: e.y }; }
      // Out to 1.35 × reach at 800 px/s, wait, come back.
      const out = Math.min(230, ((t - state.start) / 1000) * 800);
      const back = Math.min(230, ((state.until - t) / 1000) * 800);
      return { x: e.x + Math.min(out, back), y: e.y };
    }
    if (t >= state.until) { state = { mode: "lock", eye: (state.eye + 1) % eyesAt.length }; }
    return state.mode === "away" ? FAR_AWAY : { x: eyesAt[state.eye].x, y: eyesAt[state.eye].y };
  };
  // Cooperative, so nothing turns to stone, and a long dwell, so the agent
  // seldom completes one: time on an eye it has completed is waiting for the
  // partner, not exposure, and this test wants its locked time at risk.
  const r = run({ durMs: 240000, mode: "coop", dwell: 6, eyes: eyesAt, players: [{ key: "p1", agent }] });
  const bs = breaks(r).filter((b) => !b.censored);
  const fromDepartures = bs.filter((b) => b.maxDistR > 2);
  const fromDrifts = bs.filter((b) => b.maxDistR <= 1.4);
  const share = (xs, cls) => xs.filter((b) => b.cls === cls).length / Math.max(1, xs.length);
  assert.ok(share(fromDepartures, "departure") > 0.95, `departures classified ${share(fromDepartures, "departure")}`);
  assert.ok(share(fromDrifts, "drift") > 0.95, `drifts classified ${share(fromDrifts, "drift")}`);
  const snap = r.round.snapshots.filter((s) => s.k === "p1").pop();
  const hMean = snap.model.skill.h.a / snap.model.skill.h.b;
  assert.ok(Math.abs(hMean - H) / H < 0.25, `h ${hMean} vs ${H}`);
  assert.ok(snap.model.skill.h10 < H && H < snap.model.skill.h90 * 1.15, `interval ${snap.model.skill.h10}–${snap.model.skill.h90}`);
});
