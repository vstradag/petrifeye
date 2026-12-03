// Adaptive difficulty for MEDUSA: the estimator, SHADOW ONLY.
//
// It watches every player's gaze–target interaction, estimates four separate
// things (availability, an accuracy proxy, precision, proficiency) and logs
// what an adaptive controller WOULD decide. It has no handle on the game: it
// is given plain observations and returns numbers and log records. Nothing in
// here can change dwell, tolerance or anything else a player experiences.
// The page hook (games/medusa-adaptive.js) only reads the game.
//
// Design, the corrections it implements, the log format and how to test it:
// shared/adaptive/README.md.
//
// Works in browsers (window.AdaptiveEstimator) and in Node (tests).
(function (root, factory) {
  const isNode = typeof module === "object" && module.exports;
  const api = factory(isNode ? require("./stats.js") : root.AdaptiveStats);
  if (isNode) module.exports = api;
  else root.AdaptiveEstimator = api;
})(typeof self !== "undefined" ? self : this, function (S) {
  "use strict";

  const VERSION = "shadow-1.0 (2026-12-02)";

  // Every constant the estimator uses, logged in each round's header. Times in
  // ms unless named _S (seconds).
  const DEFAULTS = Object.freeze({
    // --- samples, not frames (correction 10)
    COVER_MS: 150,            // a gaze sample covers this long after it arrives
    GAP_CENSOR_MS: 300,       // no sample for this long censors the open attempts
    MAX_FRAME_DT_S: 0.25,     // a longer frame (tab asleep, estimator paused) is not observed:
                              // a censoring gap, and not counted as time without data
    SPEED_BASELINE_MS: 40,    // speeds over ≥ 40 ms: Wi-Fi delivers samples in bursts
    SPEED_BASELINE_MAX_MS: 120,
    RECENT_MS: 600,           // samples kept for classifying breaks
    STILL_SPEED: 600,         // px/s, the auto-calibration's own "still" gate
    // --- breaks (correction 5)
    LOOKAHEAD_MS: 150,        // a break is classified on the samples this long after it
    LOOKBEHIND_MS: 50,
    FAR: 1.5,                 // × the eye's reach
    SACCADE: { neon: 1100, webcam: 1400, mouse: 900 },   // px/s, GazeAssist's profiles
    // --- availability (correction 1)
    AVAIL_WINDOW_MS: 3000,
    AVAIL_OK: 0.85,
    ALERT_BELOW: 0.5,
    ALERT_AFTER_S: 5,
    // --- accuracy proxy (correction 2)
    SMALL_EYE_PX: 40,         // visible eyeball radius below which residuals count
    EPISODE_MIN_STILL_MS: 100,
    EPISODE_MIN_SAMPLES: 3,
    TOL_PRIOR_PX: 170,
    TOL_K: 1.1,
    TOL_SHRINK_N: 10,         // the prior weighs as much as 10 lock episodes
    TOL_MIN_PX: 100,
    TOL_MAX_PX: 300,
    TOL_SLEW_PX_S: 20,
    // --- model (corrections 3, 4, 7)
    PRIOR: Object.freeze({
      h: [1, 4],              // terminal breaks: Gamma(shape 1, rate 4 s) → 0.25 per locked s
      lambda: [1, 2],         // recovered breaks: Gamma(1, 2 s) → 0.5 per locked s
      invM: [2, 0.27],        // 1/(mean recovered-break length): Gamma(2, 0.27 s) → 0.27 s
    }),                       // together: v ≈ 1 − 1.5·0.5·0.27 = 0.80
    GRID_N: 48,
    // --- would-be controller (shadow)
    LADDER: Object.freeze([0.6, 0.8, 1.0]),
    START_WINDOW_S: 5,
    EVAL_MS: 1000,            // one evaluation, one decision, one snapshot per player per second
    Q0: 0.80, Q_RISE: 0.15, Q_TAU_S: 60,
    MIN_GAP_S: 10,
    EASE_BELOW: 0.60,
    HARDEN_ABOVE: 0.85,
    NEAR_PEAK: 0.6,
    NEAR_OF: 3,
    NEAR_NEED: 2,
    RESCUE_S: 12,             // an ASSUMPTION (exponential inter-success times); see correction 8
    TRYING_WINDOW_MS: 5000,
    TRYING_LOCKED: 0.2,
    // --- log size guards
    MAX_EVENTS: 20000,
    MAX_SNAPSHOTS: 4000,
  });

  const CLASSES = ["drift", "departure", "switch", "ambiguous"];
  // Break classes attributed to the PLAYER. Drift is attributed to tracking
  // accuracy; ambiguous to neither (it is counted in the "all" model only).
  const SKILL = new Set(["departure", "switch"]);

  const r1 = (x) => (x == null || !Number.isFinite(x) ? x : Math.round(x * 10) / 10);
  const r3 = (x) => (x == null || !Number.isFinite(x) ? x : Math.round(x * 1000) / 1000);

  // ------------------------------------------------------------ time window
  // Time-weighted mean of a 0/1 (or 0..1) signal over the last `span` ms.
  class Window {
    constructor(span) { this.span = span; this.items = []; this.sumV = 0; this.sumW = 0; }
    push(t, w, v) {
      if (!(w > 0)) return;
      this.items.push({ t, w, v });
      this.sumV += w * v; this.sumW += w;
      while (this.items.length && this.items[0].t <= t - this.span) {
        const o = this.items.shift();
        this.sumV -= o.w * o.v; this.sumW -= o.w;
      }
    }
    mean() { return this.sumW > 1e-9 ? Math.max(0, Math.min(1, this.sumV / this.sumW)) : 0; }
    weight() { return this.sumW; }
  }

  function median(xs) {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
  }

  function quantile(xs, q) {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    const pos = (s.length - 1) * q;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  }

  // -------------------------------------------------------- the classifier
  // Exhaustive and mutually exclusive (correction 5). Called once per break,
  // when its look-ahead has elapsed or it resolves, whichever comes first.
  //
  //   the lock went to another live eye in the look-ahead   → switch
  //   otherwise, by peak speed and how far gaze went:
  //                     far (≥ 1.5 × reach)   near (< 1.5 × reach)
  //     fast (≥ sacc.)  departure             ambiguous
  //     slow            ambiguous             drift
  function classifyKinematics(peakSpeed, maxDistR, saccade, far = 1.5) {
    const fast = peakSpeed >= saccade;
    const isFar = maxDistR >= far;
    if (fast && isFar) return "departure";
    if (!fast && !isFar) return "drift";
    return "ambiguous";
  }

  // ------------------------------------------------------------- estimator
  function create(opts = {}) {
    const C = Object.freeze({ ...DEFAULTS, ...(opts.constants || {}) });
    const roster = (opts.players || []).map((p) => ({ key: p.key, label: p.label || p.key, role: p.role || "strike" }));

    let round = null;           // { index, t0, header, events, snapshots, players: Map }
    const archive = [];         // finished rounds
    let roundIndex = 0;
    let lastEval = -Infinity;
    let cfg = null;             // { dwell, decay, mode, reachKey }

    function newPlayerState(r) {
      return {
        key: r.key, label: r.label, role: r.role, kind: null,
        started: false, t0: null,
        presentSec: 0, covSec: 0, availSec: 0, uncovSec: 0, frozenFreshSec: 0, heldSec: 0,
        stillSec: 0, fixSec: 0, fixKnownSec: 0,
        covWin: new Window(C.AVAIL_WINDOW_MS),
        lockWin: new Window(C.TRYING_WINDOW_MS),
        lastSeq: null, lastSampleT: null, nSamples: 0, repeatsIgnored: 0,
        recent: [],             // distinct samples {t, x, y, cx, cy, seq, speed}
        prec: { n: 0, ss: 0, win: [] },
        gap: null,
        diag: { censorGapsInBreak: 0, censorGapsInLock: 0, censorGapsUnlocked: 0, gaps: 0, waitDoneSec: 0 },
        lock: null,             // current lock episode, for residuals
        units: [],              // one accuracy-proxy unit per qualifying lock episode
        searchSec: 0, homingSec: 0, acqSearch: 0, acqHoming: 0,
        open: new Map(),        // eyeId -> open attempt
        // Cooperative modes: eyes this player has completed (solo-equivalent
        // dwell) but that are not stone yet, with the virtual progress left.
        // Waiting there for the partner is not a new attempt; the eye is fresh
        // again once that progress has drained, as an attempt would.
        done: new Map(),
        nextAttempt: 1,
        counts: { success: 0, fail: 0, preempted: 0, joint: 0, censored: 0 },
        // Model sufficient statistics: LOCKED seconds, and per break class the
        // recovered breaks (count, covered off-time) and terminal breaks.
        m: {
          L: 0,
          rec: Object.fromEntries(CLASSES.map((k) => [k, { n: 0, off: 0 }])),
          term: Object.fromEntries(CLASSES.map((k) => [k, 0])),
        },
        history: [],            // every resolved, uncensored attempt (correction 6)
        tryClock: 0, lastSuccessTry: 0, lastSuccessAvail: null, intervals: 0,
        rung: null, lastChangeAvail: null,
        tolerance: C.TOL_PRIOR_PX, tolAvail: null,
        alert: null, belowSince: null,
        last: null,             // last evaluation, for the display
      };
    }

    function startRound(t, reason) {
      roundIndex += 1;
      round = {
        index: roundIndex,
        t0: t,
        header: {
          estimator: VERSION,
          mode: "shadow",
          note: "Shadow mode: estimates and would-be decisions only. Nothing here changed the game.",
          round: roundIndex,
          startedAt: new Date().toISOString(),
          reason: reason || "start",
          constants: C,
          players: roster.map(({ key, label, role }) => ({ key, label, role })),
          game: cfg ? { ...cfg } : null,
        },
        events: [],
        snapshots: [],
        dropped: { events: 0, snapshots: 0 },
        players: new Map(roster.map((r) => [r.key, newPlayerState(r)])),
      };
      lastEval = -Infinity;
    }

    const rel = (t) => Math.round(t - round.t0);

    function event(type, t, data) {
      if (round.events.length >= C.MAX_EVENTS) { round.dropped.events++; return; }
      round.events.push({ type, t: rel(t), ...data });
    }

    // ------------------------------------------------------------- attempts
    function openAttempt(P, eye, t, F) {
      const A = {
        id: P.nextAttempt++, eye: eye.id, eyeR: eye.eyeR, reach: eye.reach,
        t0: t, p: 0, peak: 0, locked: 0, off: 0, state: "locked",
        brk: null, breaks: [], censored: false, censorReason: null, censorT: null,
        acq: { search: r3(P.acqSearch), homing: r3(P.acqHoming) },
        liveEyes: F.liveCount, dwell: F.dwell,
        pos: { x: eye.x, y: eye.y },
      };
      P.acqSearch = 0; P.acqHoming = 0;
      P.open.set(eye.id, A);
      return A;
    }

    function censor(P, A, reason, t) {
      if (A.censored) return;
      A.censored = true; A.censorReason = reason; A.censorT = rel(t);
    }

    function startBreak(P, A, t, toEye) {
      A.state = "off";
      A.brk = {
        t0: t, p0: A.p, off: 0, cls: null, kin: null,
        switchTo: toEye && toEye.id !== A.eye ? toEye.id : null,
      };
    }

    function classify(P, A, t, F) {
      const b = A.brk;
      const eye = F.eyesById.get(A.eye);
      const ex = eye ? eye.x : A.pos.x, ey = eye ? eye.y : A.pos.y;
      let peak = 0, maxD = 0, n = 0, lastBefore = null;
      for (const s of P.recent) {
        if (s.t < b.t0 - C.LOOKBEHIND_MS || s.t > t) { if (s.t < b.t0) lastBefore = s; continue; }
        if (s.speed != null) peak = Math.max(peak, s.speed);
        if (s.t >= b.t0) { maxD = Math.max(maxD, Math.hypot(s.cx - ex, s.cy - ey)); n++; }
        else lastBefore = s;
      }
      if (!n && lastBefore) maxD = Math.hypot(lastBefore.cx - ex, lastBefore.cy - ey);
      const sacc = C.SACCADE[P.kind] || C.SACCADE.neon;
      const distR = maxD / Math.max(1, A.reach);
      const kinematic = classifyKinematics(peak, distR, sacc, C.FAR);
      b.kin = { peakSpeed: Math.round(peak), maxDistR: r3(distR), samples: n, kinematic };
      b.cls = b.switchTo ? "switch" : kinematic;
    }

    function endBreak(P, A, outcome, t, F) {
      const b = A.brk;
      if (!b) return;
      if (!b.cls) classify(P, A, t, F);
      if (outcome === "recovered" && !A.censored) {
        P.m.rec[b.cls].n += 1;
        P.m.rec[b.cls].off += b.off;
      }
      event("break", t, {
        k: P.key, attempt: A.id, eye: A.eye, t0: rel(b.t0), off: r3(b.off),
        progress: r3(b.p0 / A.dwell), cls: b.cls, ...b.kin,
        switchTo: b.switchTo, outcome, censored: A.censored,
      });
      A.breaks.push({ cls: b.cls, outcome, off: r3(b.off) });
      A.brk = null;
      if (outcome === "recovered") A.state = "locked";
    }

    // Every way an attempt can end (correction 9):
    //   success    the player's stare completed the dwell
    //   fail       progress drained to zero after a break (the break's class)
    //   preempted  the eye was petrified by someone else meanwhile
    //   joint      cooperative: petrified by the pair before this player's own
    //              solo-equivalent dwell was complete
    //   censored   a gap, a round end, a lost pointer, a setting changed
    // Only uncensored success and fail are evidence; the rest are kept in the
    // log, and their locked time up to the censoring point stays in exposure.
    function closeAttempt(P, A, outcome, t, F, extra = {}) {
      if (A.brk) endBreak(P, A, outcome === "fail" ? "terminal" : outcome, t, F);
      const last = A.breaks[A.breaks.length - 1];
      const cls = outcome === "fail" && last ? last.cls : null;
      const countable = !A.censored && (outcome === "success" || outcome === "fail");
      const near = outcome === "fail" && A.peak >= C.NEAR_PEAK;
      const skillNear = near && SKILL.has(cls);
      if (countable) {
        if (outcome === "fail") P.m.term[cls] += 1;
        P.history.push({ o: outcome === "success" ? "S" : "F", near: skillNear, cls });
        if (P.history.length > 50) P.history.shift();
      }
      P.counts[A.censored && (outcome === "success" || outcome === "fail") ? "censored" : outcome] += 1;
      if (outcome === "success") {
        event("success", t, {
          k: P.key, attempt: A.id, tryingSince: r3(P.tryClock - P.lastSuccessTry),
          availSince: r3(P.availSec - (P.lastSuccessAvail == null ? 0 : P.lastSuccessAvail)),
          first: P.lastSuccessAvail == null, censored: A.censored,
        });
        P.lastSuccessTry = P.tryClock;
        P.lastSuccessAvail = P.availSec;
        P.intervals += 1;
      }
      event("attempt", t, {
        k: P.key, id: A.id, eye: A.eye, eyeR: r1(A.eyeR), reach: r1(A.reach),
        t0: rel(A.t0), dur: Math.round(t - A.t0), locked: r3(A.locked), off: r3(A.off),
        peak: r3(A.peak), progress: r3(A.p / A.dwell), dwell: A.dwell,
        outcome, cls, near, skillNear, countable,
        censored: A.censored, censorReason: A.censorReason, censorT: A.censorT,
        breaks: A.breaks.length, acq: A.acq, liveEyes: A.liveEyes, mode: cfg ? cfg.mode : null,
        ...extra,
      });
      P.open.delete(A.eye);
    }

    // ---------------------------------------------------------- lock episodes
    // One accuracy-proxy UNIT per lock episode on a small eye: the median
    // distance of its still samples from the eye's centre. Episodes, not
    // samples or frames, are the unit (correction 10): consecutive samples in
    // one look are the same measurement repeated.
    function endLock(P, t) {
      const L = P.lock;
      P.lock = null;
      if (!L) return;
      if (L.eyeR >= C.SMALL_EYE_PX) return;
      if (L.ds.length < C.EPISODE_MIN_SAMPLES || L.stillMs < C.EPISODE_MIN_STILL_MS) return;
      const d = median(L.ds);
      P.units.push({ d, R: L.R, t: rel(t) });
      if (P.units.length > 200) P.units.shift();
    }

    // ------------------------------------------------------------- samples
    function ingest(P, s, obs, eye) {
      if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.t)) return;
      // The same sample seen again (a render frame between samples, or the
      // aggregator re-publishing its last position) is not a new observation.
      if (s.seq != null && P.lastSeq != null && s.seq <= P.lastSeq) { P.repeatsIgnored++; return; }
      if (s.seq == null && P.lastSampleT != null && s.t <= P.lastSampleT) { P.repeatsIgnored++; return; }
      const cx = s.x + (obs.calX || 0), cy = s.y + (obs.calY || 0);
      let speed = null;
      for (let i = P.recent.length - 1; i >= 0; i--) {
        const q = P.recent[i];
        const gap = s.t - q.t;
        if (gap >= C.SPEED_BASELINE_MS) {
          if (gap <= C.SPEED_BASELINE_MAX_MS) speed = Math.hypot(s.x - q.x, s.y - q.y) / (gap / 1000);
          break;
        }
      }
      const prev = P.recent[P.recent.length - 1];
      // Precision: sample-to-sample RMS between CONSECUTIVE samples, both still.
      if (prev && speed != null && speed < C.STILL_SPEED && prev.speed != null && prev.speed < C.STILL_SPEED &&
          s.t - prev.t <= 100 && (s.seq == null || prev.seq == null || s.seq - prev.seq === 1)) {
        const d2 = (s.x - prev.x) ** 2 + (s.y - prev.y) ** 2;
        P.prec.n += 1; P.prec.ss += d2;
        P.prec.win.push({ t: s.t, d2 });
        while (P.prec.win.length && P.prec.win[0].t < s.t - 5000) P.prec.win.shift();
      }
      const rec = { t: s.t, x: s.x, y: s.y, cx, cy, seq: s.seq, speed };
      P.recent.push(rec);
      while (P.recent.length && P.recent[0].t < s.t - C.RECENT_MS) P.recent.shift();
      P.nSamples += 1;
      if (s.seq != null) P.lastSeq = s.seq;
      P.lastSampleT = s.t;
      // Residual for the accuracy proxy, from still samples while locked.
      if (eye && P.lock && P.lock.eye === eye.id && speed != null && speed < C.STILL_SPEED) {
        P.lock.ds.push(Math.hypot(cx - eye.x, cy - eye.y));
        if (prev) P.lock.stillMs += Math.min(100, s.t - prev.t);
      }
    }

    function causeOf(obs, t) {
      const s = (obs && obs.source) || {};
      if (!obs || !obs.present) return "no pointer";
      if (s.kind === "mouse") return "no pointer";
      if (s.streaming === false) return "bridge not streaming";
      if (s.unwornAt && t - s.unwornAt < 1000) return "glasses off";
      if (s.markers === 0) return "screen not found (0/4 tags)";
      return "no samples (network, or gaze off the screen)";
    }

    function anyOpenBreak(P) {
      for (const A of P.open.values()) if (A.state === "off") return true;
      return false;
    }

    function uncovered(P, obs, t, dt, age, F) {
      P.uncovSec += dt;
      if (obs && obs.present && !obs.held) P.frozenFreshSec += dt;
      const cause = F.longFrame ? "not observed (page in the background, or the estimator paused)" : causeOf(obs, t);
      if (!P.gap) {
        const from = P.lastSampleT != null ? P.lastSampleT : t;
        P.gap = {
          t0: F.longFrame ? Math.min(from, t - F.longMs) : from, cause,
          during: anyOpenBreak(P) ? "break" : P.lock ? "lock" : "unlocked", censored: false,
        };
        P.diag.gaps += 1;
      } else {
        P.gap.cause = cause;
      }
      if (!P.gap.censored && (age >= C.GAP_CENSOR_MS || F.longFrame)) {
        P.gap.censored = true;
        for (const A of P.open.values()) censor(P, A, "gap", t);
        P.done.clear();
        endLock(P, t);
        if (P.gap.during === "break") P.diag.censorGapsInBreak += 1;
        else if (P.gap.during === "lock") P.diag.censorGapsInLock += 1;
        else P.diag.censorGapsUnlocked += 1;
      }
    }

    function closeGap(P, t) {
      const g = P.gap;
      P.gap = null;
      event("gap", t, { k: P.key, t0: rel(g.t0), dur: Math.round(t - g.t0), cause: g.cause, during: g.during, censoring: g.censored });
    }

    // ------------------------------------------------------- per-frame step
    function step(P, obs, F) {
      const t = F.t, dt = F.dt;
      if (obs && obs.source && obs.source.kind) P.kind = obs.source.kind;

      if (!obs || !obs.present) {
        // The game drops a vanished pointer's progress outright (dwell.js).
        for (const A of [...P.open.values()]) {
          censor(P, A, "pointer lost", t);
          closeAttempt(P, A, "censored", t, F);
        }
        endLock(P, t);
        if (P.started) {
          P.presentSec += dt;
          P.covWin.push(t, dt, 0);
          P.lockWin.push(t, dt, 0);
          uncovered(P, obs, t, dt, Infinity, F);
        }
        return;
      }

      let eye = obs.focus != null ? F.eyesById.get(obs.focus) : null;
      if (eye && !eye.live) eye = null;

      // Lock episodes follow the arbiter.
      if (P.lock && (!eye || P.lock.eye !== eye.id)) endLock(P, t);
      if (eye && !P.lock) P.lock = { eye: eye.id, R: eye.reach, eyeR: eye.eyeR, ds: [], stillMs: 0 };

      for (const s of obs.samples || []) ingest(P, s, obs, eye);

      const age = P.lastSampleT == null ? Infinity : t - P.lastSampleT;
      const covered = age <= C.COVER_MS && !F.longFrame;
      if (!P.started) {
        if (!covered) return;
        P.started = true; P.t0 = t;
        P.rung = nearestRung(F.dwell);
        event("player-start", t, { k: P.key, kind: P.kind, rung: P.rung });
      }

      P.presentSec += dt;
      if (obs.held) P.heldSec += dt;
      P.covWin.push(t, dt, covered ? 1 : 0);
      P.lockWin.push(t, dt, covered && eye ? 1 : 0);
      if (!covered) { uncovered(P, obs, t, dt, age, F); return; }
      if (P.gap) closeGap(P, t);

      P.covSec += dt;
      P.availSec += dt;
      const latest = P.recent[P.recent.length - 1];
      if (latest && latest.speed != null && latest.speed < C.STILL_SPEED) P.stillSec += dt;
      if (obs.fixating != null) { P.fixKnownSec += dt; if (obs.fixating) P.fixSec += dt; }

      // Trying: data flowing, something to look at, and on an eye at least a
      // fifth of the time. Only this clock runs the rescue timer.
      // Waiting on an eye already completed (cooperative) is not trying.
      const waiting = !!(eye && P.done.has(eye.id));
      const trying = !waiting && F.liveCount > 0 && P.covWin.mean() >= C.AVAIL_OK && P.lockWin.mean() >= C.TRYING_LOCKED;
      if (trying) P.tryClock += dt;

      // Search and homing, while not locked.
      if (!eye && latest) {
        let near = false;
        for (const e of F.eyes) {
          if (!e.live) continue;
          if (Math.hypot(latest.cx - e.x, latest.cy - e.y) <= C.FAR * e.reach) { near = true; break; }
        }
        if (near) { P.homingSec += dt; P.acqHoming += dt; } else { P.searchSec += dt; P.acqSearch += dt; }
      }

      // Progress, mirroring the game's dwell (shared/dwell.js) on covered time.
      const D = F.dwell, delta = F.decay;
      let lockedA = null;
      if (eye && P.done.has(eye.id)) {
        P.done.set(eye.id, D);
        P.diag.waitDoneSec += dt;
      } else if (eye) {
        let A = P.open.get(eye.id);
        if (!A) A = openAttempt(P, eye, t, F);
        else if (A.state === "off") endBreak(P, A, "recovered", t, F);
        A.p = Math.min(D, A.p + dt);
        A.locked += dt;
        if (!A.censored) P.m.L += dt;
        A.peak = Math.max(A.peak, Math.min(1, A.p / D));
        A.pos = { x: eye.x, y: eye.y };
        lockedA = A;
      }
      for (const A of [...P.open.values()]) {
        if (A === lockedA) continue;
        if (A.state === "locked") startBreak(P, A, t, eye);
        else if (A.brk && !A.brk.cls && eye && eye.id !== A.eye && !A.brk.switchTo) A.brk.switchTo = eye.id;
        A.p -= delta * dt;
        A.off += dt;
        A.brk.off += dt;
        if (A.p <= 1e-9) { A.p = 0; closeAttempt(P, A, "fail", t, F); }
      }
      for (const A of P.open.values()) {
        if (A.brk && !A.brk.cls && t - A.brk.t0 >= C.LOOKAHEAD_MS) classify(P, A, t, F);
      }
      // Cooperative modes have no per-player dwell in the game; there a
      // player's attempt succeeds on its solo-equivalent dwell. Competitive
      // success is the game's own petrification (see petrified()).
      if (lockedA && F.mode !== "compete" && lockedA.p >= D - 1e-9) {
        closeAttempt(P, lockedA, "success", t, F, { by: "solo-equivalent dwell" });
        P.done.set(lockedA.eye, D);
      }
      for (const [id, left] of [...P.done]) {
        if (eye && eye.id === id) continue;
        const e = F.eyesById.get(id);
        if (!e || !e.live || left - delta * dt <= 1e-9) P.done.delete(id);
        else P.done.set(id, left - delta * dt);
      }
    }

    function nearestRung(D) {
      let best = 0;
      C.LADDER.forEach((x, i) => { if (Math.abs(x - D) < Math.abs(C.LADDER[best] - D)) best = i; });
      return best;
    }

    // ------------------------------------------------------------ evaluation
    function posterior(P, skill) {
      const pick = (k) => !skill || SKILL.has(k);
      let term = 0, recN = 0, recOff = 0;
      for (const k of CLASSES) {
        if (!pick(k)) continue;
        term += P.m.term[k]; recN += P.m.rec[k].n; recOff += P.m.rec[k].off;
      }
      const L = P.m.L;
      return {
        h: { a: C.PRIOR.h[0] + term, b: C.PRIOR.h[1] + L },
        v: { aL: C.PRIOR.lambda[0] + recN, bL: C.PRIOR.lambda[1] + L, c: C.PRIOR.invM[0] + recN, d: C.PRIOR.invM[1] + recOff },
        raw: {
          term, recN, recOff,
          // Point estimates, NaN-free (correction 4): no exposure → null;
          // v ≤ 0 → p̂ = 0, reported, never divided by.
          h: L > 0 ? term / L : null,
          v: L > 0 ? 1 - cfg.decay * (recOff / L) : null,
        },
      };
    }

    // E[v] = 1 − δ·E[λ]·E[m], with E[m] = d/(c−1) for 1/m ~ Gamma(c, d).
    function vMean(v, delta) {
      return 1 - delta * (v.aL / v.bL) * (v.d / (v.c - 1));
    }

    function rawSuccess(raw, D) {
      if (raw.h == null || raw.v == null) return null;
      if (raw.v <= 0) return 0;
      return Math.exp((-raw.h * D) / raw.v);
    }

    function evaluate(P, F) {
      const t = F.t;
      const delta = F.decay;
      const all = posterior(P, false), sk = posterior(P, true);
      const gAll = S.progressGrid(all.v, delta, C.GRID_N);
      const gSk = S.progressGrid(sk.v, delta, C.GRID_N);
      const ladder = C.LADDER.map((D) => ({
        D,
        skill: S.meanSuccess(sk.h, gSk, D),
        all: S.meanSuccess(all.h, gAll, D),
        below: S.probBelow(sk.h, gSk, D, C.EASE_BELOW),
        above: S.probAbove(sk.h, gSk, D, C.HARDEN_ABOVE),
      }));
      const nowAll = S.meanSuccess(all.h, gAll, F.dwell);

      // Accuracy proxy: e50/e90 over lock-episode units, shrunk towards the
      // prior, then the would-be tolerance (slew-limited).
      const ds = P.units.map((u) => u.d);
      const e50 = quantile(ds, 0.5), e90 = quantile(ds, 0.9);
      const n = ds.length;
      const priorE90 = C.TOL_PRIOR_PX / C.TOL_K;
      const shrunk = (n * (e90 == null ? priorE90 : e90) + C.TOL_SHRINK_N * priorE90) / (n + C.TOL_SHRINK_N);
      const target = Math.max(C.TOL_MIN_PX, Math.min(C.TOL_MAX_PX, C.TOL_K * shrunk));
      const since = P.tolAvail == null ? 0 : P.availSec - P.tolAvail;
      const maxStep = C.TOL_SLEW_PX_S * Math.max(0, since);
      const prevTol = P.tolerance;
      if (P.availSec >= C.START_WINDOW_S) {
        P.tolerance += Math.max(-maxStep, Math.min(maxStep, target - P.tolerance));
      }
      P.tolAvail = P.availSec;
      if (Math.abs(P.tolerance - prevTol) >= 5) {
        event("would-tolerance", t, { k: P.key, from: Math.round(prevTol), to: Math.round(P.tolerance), e90: r1(e90), units: n, applied: false });
      }
      const trunc = n ? P.units.filter((u) => u.d > 0.8 * u.R).length / n : null;

      // Precision.
      const rms = P.prec.n ? Math.sqrt(P.prec.ss / P.prec.n) : null;
      const rms5 = P.prec.win.length ? Math.sqrt(P.prec.win.reduce((s, x) => s + x.d2, 0) / P.prec.win.length) : null;

      // ------------------------------------------- would-be decision (shadow)
      const q = C.Q0 + C.Q_RISE * (1 - Math.exp(-P.availSec / C.Q_TAU_S));
      const rung = P.rung;
      const cur = ladder[rung], next = ladder[rung + 1] || null;
      const lastN = P.history.slice(-C.NEAR_OF);
      const nearCount = lastN.filter((h) => h.near).length;
      const sinceSuccess = P.tryClock - P.lastSuccessTry;
      const triggers = [];
      if (cur.below > q) triggers.push("p<" + C.EASE_BELOW);
      if (nearCount >= C.NEAR_NEED) triggers.push(`near-successes ${nearCount}/${lastN.length}`);
      if (sinceSuccess >= C.RESCUE_S) triggers.push("rescue");
      let action = triggers.length ? "ease" : "hold";
      if (action === "hold" && next && next.above > q) { action = "harden"; triggers.push("p>" + C.HARDEN_ABOVE + " at next"); }
      const cov3 = P.covWin.mean();
      let suppressed = null;
      if (action !== "hold") {
        if (P.availSec < C.START_WINDOW_S) suppressed = "start window";
        else if (cov3 < C.AVAIL_OK) suppressed = "availability";
        else if (P.lastChangeAvail != null && P.availSec - P.lastChangeAvail < C.MIN_GAP_S) suppressed = "min gap";
        else if (action === "ease" && rung === 0) suppressed = "floor";
        else if (F.mode === "compete") suppressed = "competitive: dwell is not adapted";
      }
      if (action !== "hold" && !suppressed) {
        const from = rung;
        P.rung = rung + (action === "ease" ? -1 : 1);
        P.lastChangeAvail = P.availSec;
        event("would-change", t, {
          k: P.key, action, from: C.LADDER[from], to: C.LADDER[P.rung], triggers, q: r3(q),
          below: r3(cur.below), above: next ? r3(next.above) : null, near: nearCount,
          sinceSuccess: r3(sinceSuccess), applied: false,
        });
        // What the active controller would do next: judge the new dwell on
        // fresh evidence, and restart the rescue clock.
        P.history = [];
        P.lastSuccessTry = P.tryClock;
      }

      // ----------------------------------------------------- availability alert
      if (cov3 < C.ALERT_BELOW) {
        if (P.belowSince == null) P.belowSince = t;
        if (!P.alert && t - P.belowSince >= C.ALERT_AFTER_S * 1000) {
          P.alert = { since: P.belowSince, cause: P.gap ? P.gap.cause : causeOf(F.obsByKey.get(P.key), t) };
          event("alert", t, { k: P.key, cause: P.alert.cause, coverage: r3(cov3) });
        } else if (P.alert && P.gap) P.alert.cause = P.gap.cause;
      } else {
        P.belowSince = null;
        if (P.alert && cov3 >= C.AVAIL_OK) { event("alert-cleared", t, { k: P.key }); P.alert = null; }
      }

      const life = Math.max(1e-9, P.presentSec);
      const snap = {
        t: rel(t), k: P.key, availSec: r3(P.availSec),
        avail: {
          cov3: r3(cov3), cov: r3(P.covSec / life), hz: P.covSec > 0 ? r1(P.nSamples / P.covSec) : null,
          frozenFresh: r3(P.frozenFreshSec / life), held: r3(P.heldSec / life),
          repeats: P.repeatsIgnored,
          // Behaviour, NOT availability: shares of the covered time.
          still: P.covSec > 0 ? r3(P.stillSec / P.covSec) : null,
          fix: P.fixKnownSec > 0 ? r3(P.fixSec / P.fixKnownSec) : null,
          cause: P.gap ? P.gap.cause : null,
        },
        prec: { rms5: r1(rms5), rms: r1(rms), n: P.prec.n },
        acc: {
          proxy: true, off: F.obsByKey.get(P.key) ? r1(Math.hypot(F.obsByKey.get(P.key).calX || 0, F.obsByKey.get(P.key).calY || 0)) : null,
          e50: r1(e50), e90: r1(e90), units: n, trunc: r3(trunc),
          homing: P.covSec > 0 ? r3(P.homingSec / P.covSec) : null,
          search: P.covSec > 0 ? r3(P.searchSec / P.covSec) : null,
          tol: Math.round(P.tolerance),
        },
        att: { open: P.open.size, ...P.counts },
        brk: {
          rec: Object.fromEntries(CLASSES.map((k) => [k, P.m.rec[k].n])),
          term: { ...P.m.term },
        },
        model: {
          L: r3(P.m.L),
          all: { h: all.h, v: all.v, hMean: r3(all.h.a / all.h.b), vMean: r3(vMean(all.v, delta)), hRaw: r3(all.raw.h), vRaw: r3(all.raw.v) },
          skill: {
            h: sk.h, v: sk.v, hMean: r3(sk.h.a / sk.h.b), vMean: r3(vMean(sk.v, delta)), hRaw: r3(sk.raw.h), vRaw: r3(sk.raw.v),
            h10: r3(S.gammaQuantile(sk.h.a, sk.h.b, 0.1)), h90: r3(S.gammaQuantile(sk.h.a, sk.h.b, 0.9)),
            v10: r3(S.vQuantile(sk.v, delta, 0.1)), v90: r3(S.vQuantile(sk.v, delta, 0.9)),
            pNonPos: r3(gSk.pNonPositive),
          },
        },
        p: {
          ladder: C.LADDER,
          skill: ladder.map((x) => r3(x.skill)),
          all: ladder.map((x) => r3(x.all)),
          below: ladder.map((x) => r3(x.below)),
          above: ladder.map((x) => r3(x.above)),
          now: r3(nowAll), nowRaw: r3(rawSuccess(all.raw, F.dwell)), dwell: F.dwell,
        },
        decision: {
          q: r3(q), rung: C.LADDER[rung], action, triggers, suppressed,
          near: nearCount, of: lastN.length, sinceSuccess: r3(sinceSuccess), tryClock: r3(P.tryClock),
          after: C.LADDER[P.rung], applied: false,
        },
        alert: P.alert ? P.alert.cause : null,
        diag: { ...P.diag },
      };
      P.last = snap;
      return snap;
    }

    function pairRung(F) {
      const ps = [...round.players.values()].filter((P) => P.started);
      if (!ps.length) return null;
      if (F.mode === "compete") return null;       // dwell is not adapted when competing
      if (F.mode === "hold") {
        const s = ps.find((P) => P.role !== "hold");
        return s ? C.LADDER[s.rung] : null;
      }
      return C.LADDER[Math.min(...ps.map((P) => P.rung))];
    }

    // --------------------------------------------------------------- public
    function frame(input) {
      const F = {
        t: input.t,
        dt: Math.max(0, Number(input.dt) || 0),
        longFrame: false, longMs: 0,
        dwell: input.dwell,
        decay: input.decay,
        mode: input.mode || "compete",
        eyes: (input.eyes || []).map((e) => ({ ...e })),
      };
      // A long frame was not watched: it censors like a gap, but its length
      // is not time without data, so no clock or window counts it.
      if (F.dt > C.MAX_FRAME_DT_S) { F.longFrame = true; F.longMs = F.dt * 1000; F.dt = 0; }
      F.eyesById = new Map(F.eyes.map((e) => [e.id, e]));
      F.liveCount = F.eyes.filter((e) => e.live).length;
      F.obsByKey = new Map((input.players || []).map((p) => [p.key, p]));

      const next = { dwell: F.dwell, decay: F.decay, mode: F.mode, captureRadius: input.captureRadius == null ? null : input.captureRadius };
      if (!round) { cfg = next; startRound(F.t, "start"); }
      else if (cfg.dwell !== next.dwell || cfg.decay !== next.decay || cfg.mode !== next.mode || cfg.captureRadius !== next.captureRadius) {
        // A setting changed under the open attempts: their conditions are no
        // longer one condition, so they stop counting.
        for (const P of round.players.values()) {
          for (const A of P.open.values()) censor(P, A, "setting changed", F.t);
          P.done.clear();
        }
        event("config", F.t, { from: cfg, to: next });
        cfg = next;
      }

      for (const P of round.players.values()) step(P, F.obsByKey.get(P.key), F);

      if (F.t - lastEval >= C.EVAL_MS) {
        lastEval = F.t;
        const pr = pairRung(F);
        for (const P of round.players.values()) {
          if (!P.started) continue;
          const snap = evaluate(P, F);
          snap.decision.pair = pr;
          if (round.snapshots.length < C.MAX_SNAPSHOTS) round.snapshots.push(snap);
          else round.dropped.snapshots++;
        }
      }
    }

    // A petrification, as the game reported it. `by` are the player keys it
    // credited (one competing, the pair when cooperating).
    function petrified({ t, eyeId, by = [] }) {
      if (!round) return;
      const F = { t, eyesById: new Map(), mode: cfg ? cfg.mode : "compete", dwell: cfg ? cfg.dwell : 1 };
      event("petrified", t, { eye: eyeId, by });
      for (const P of round.players.values()) {
        P.done.delete(eyeId);
        if (P.lock && P.lock.eye === eyeId) endLock(P, t);
        const A = P.open.get(eyeId);
        if (!A) continue;
        const credited = by.includes(P.key);
        if (credited && F.mode === "compete") closeAttempt(P, A, "success", t, F, { by: "game", virtualProgress: r3(A.p / A.dwell) });
        else if (credited) closeAttempt(P, A, "joint", t, F);
        else closeAttempt(P, A, "preempted", t, F);
      }
    }

    function finishRound(t, reason) {
      if (!round) return null;
      const F = { t, eyesById: new Map(), mode: cfg ? cfg.mode : "compete" };
      for (const P of round.players.values()) {
        for (const A of [...P.open.values()]) { censor(P, A, reason, t); closeAttempt(P, A, "censored", t, F); }
        if (P.gap) closeGap(P, t);
        endLock(P, t);
        event("player-end", t, {
          k: P.key, started: P.started, availSec: r3(P.availSec), presentSec: r3(P.presentSec),
          samples: P.nSamples, repeatsIgnored: P.repeatsIgnored, counts: { ...P.counts },
          m: { L: r3(P.m.L), rec: P.m.rec, term: P.m.term }, units: P.units, diag: P.diag,
          tryClock: r3(P.tryClock), sinceLastSuccessTrying: r3(P.tryClock - P.lastSuccessTry),
          lastIntervalCensored: true,
        });
      }
      const done = exportRound(round);
      done.header.endedAt = new Date().toISOString();
      done.header.endReason = reason;
      archive.push(done);
      return done;
    }

    function exportRound(r) {
      return { header: { ...r.header }, events: r.events.slice(), snapshots: r.snapshots.slice(), dropped: { ...r.dropped } };
    }

    return {
      version: VERSION,
      constants: C,
      frame,
      petrified,
      // End the round now (archived) and begin a fresh one at the next frame.
      newRound(t, reason = "new round") {
        const done = finishRound(t, reason);
        round = null;
        return done;
      },
      // The current round so far, as it would be saved.
      current() { return round ? exportRound(round) : null; },
      rounds() { return archive.slice(); },
      view() {
        if (!round) return [];
        return [...round.players.values()].map((P) => ({
          key: P.key, label: P.label, role: P.role, started: P.started, kind: P.kind,
          cov3: P.covWin.mean(), gap: P.gap ? P.gap.cause : null, last: P.last,
        }));
      },
    };
  }

  return { VERSION, DEFAULTS, create, classifyKinematics, SKILL: [...SKILL], CLASSES };
});
