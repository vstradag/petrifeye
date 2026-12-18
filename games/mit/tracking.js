// Input layer: where everyone is looking. The game never reads the mouse or
// a tracker directly — only the players this file hands it.
//
// PetrifEye: Bernat's shared/tracking.js (Gazeboard, 25 Nov 2026), renamed
// from window.Tracking to window.BoardTracking because MEDUSA's page already
// has a Tracking (shared/tracking.js). games/medusa-mit.js feeds it the Neon
// bridges' samples through BoardTracking.gaze().
//
// ── Plugging in eye tracking (glasses) ──────────────────────────────────
// Send every gaze sample you get, for each person, as it arrives (any rate):
//
//   BoardTracking.gaze(id, x, y)                         // pixels, origin top-left
//   BoardTracking.gaze(id, x, y, { confidence: 0.93 })   // 0…1, low ones are dropped
//
// `id` is anything that stays the same for one person (e.g. the glasses'
// serial). Glasses usually give gaze *normalized to the screen* (0…1); say so
// once:  BoardTracking.configure({ coords: "normalized", flipY: true })   (flipY when
// their y points up, e.g. Pupil Labs surfaces). Stop sending for a person
// (or call BoardTracking.lost(id)) when you lose them: after T.STALE s without a
// sample they count as unseen, after T.LEAVE s they've left. Samples are
// lightly smoothed (One Euro filter, T.SMOOTH_*). See INTEGRATION.md.
// The old call still works: setExternalPointers([{ id?, x, y }, …]) each frame.
//
// ── What the game gets ──────────────────────────────────────────────────
// Self-standing: players join and leave on their own, no keys needed.
//   A person seen for JOIN s becomes a player; one unseen for LEAVE s stops
//   being one (a short tracker dropout doesn't count as leaving). 0 players =
//   idle, 1 = single player, 2 = multiplayer. When p1 leaves, p2 becomes p1.
// getPointers() returns the players' current positions [{ id, x, y }] in
// page pixels (origin top-left); a player who is briefly unseen is left out.
// players() returns how many players there are; events() the joins and
// leaves of the last update: [{ type: "join" | "leave", id, x, y }].
//
// Testing in the browser: the mouse is a person while it's in the window
// (until gaze data arrives). WASD or the arrow keys walk a second person in;
// p sends them away again. With a tracker driving p1, p adds the mouse as p2.
(function () {
  const T = {
    JOIN: 1.0,   // s a person must be seen to become a player
    LEAVE: 3.0,  // s a player may go unseen before they've left
    STALE: 0.25, // s without a gaze sample before a person counts as unseen
    MIN_CONFIDENCE: 0.6,     // samples below this confidence are dropped (blinks, bad pupil fits)
    SMOOTH_MIN_CUTOFF: 1.5,  // Hz: One Euro filter — lower = steadier when the gaze rests…
    SMOOTH_BETA: 0.01,       // …higher = less lag when it jumps (saccades). 0 cutoff = no smoothing
  };
  const cfg = { coords: "px", flipY: false };   // BoardTracking.configure()

  const state = {
    mode: "mouse", // "mouse" | "external"
    pointers: [],
    gaze: new Map(),  // id → { x, y (smoothed), rx, ry (raw), t, conf, fx, fy, n, rate }
    mouse: null,
    duo: false,
    sim: { x: 0, y: 0 },
    keys: new Set(),
    taps: [],         // presses since the last step: each quick tap moves one step
    slots: [],        // players: { id, key, x, y, seen }, index 0 = p1
    pending: [],      // people not yet players: { key, x, y, since }
    events: [],
  };

  window.addEventListener("pointermove", (e) => {
    state.mouse = { x: e.clientX, y: e.clientY };
  });
  document.addEventListener("pointerleave", () => {
    state.mouse = null;
  });
  // The keyboard person: WASD or arrows. The first press brings them in, at the room's middle.
  const MOVE = { arrowleft: "L", a: "L", arrowright: "R", d: "R", arrowup: "U", w: "U", arrowdown: "D", s: "D" };
  window.addEventListener("keydown", (e) => {
    const m = MOVE[e.key.toLowerCase()];
    if (!m || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!state.keys.has(m)) state.taps.push(m);
    state.keys.add(m);
    e.preventDefault();
    if (!state.duo && state.mode !== "external") {
      state.duo = true;
      state.sim = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 };
    }
  });
  window.addEventListener("keyup", (e) => { const m = MOVE[e.key.toLowerCase()]; if (m) state.keys.delete(m); });
  window.addEventListener("blur", () => state.keys.clear());

  function simStep() {
    const v = 9, step = { L: [-v, 0], R: [v, 0], U: [0, -v], D: [0, v] };
    // Held keys glide every frame; taps that came and went between frames still count, one step each.
    const moves = [...state.keys, ...state.taps.filter((m) => !state.keys.has(m))];
    for (const m of moves) { state.sim.x += step[m][0]; state.sim.y += step[m][1]; }
    state.taps = [];
    state.sim.x = Math.max(0, Math.min(window.innerWidth, state.sim.x));
    state.sim.y = Math.max(0, Math.min(window.innerHeight, state.sim.y));
  }

  // One Euro filter (Casiez et al. 2012): smooths jitter when the gaze rests,
  // follows fast when it jumps. One per axis per person.
  function oneEuro() {
    let x = null, dx = 0;
    const alpha = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    return (v, dt) => {
      if (x == null || T.SMOOTH_MIN_CUTOFF <= 0 || dt <= 0) { x = v; return v; }
      dx += alpha(1, dt) * ((v - x) / dt - dx);
      const cutoff = T.SMOOTH_MIN_CUTOFF + T.SMOOTH_BETA * Math.abs(dx);
      x += alpha(cutoff, dt) * (v - x);
      return x;
    };
  }

  function ingest(id, x, y, opt = {}) {
    if (x == null || y == null || !Number.isFinite(+x) || !Number.isFinite(+y)) return;
    state.mode = "external";
    const now = performance.now() / 1000, conf = opt.confidence ?? 1;
    let g = state.gaze.get(id);
    if (!g) state.gaze.set(id, g = { fx: oneEuro(), fy: oneEuro(), t: 0, n: 0, rate: 0, rateT: now });
    if ((opt.normalized ?? cfg.coords === "normalized")) {
      x = x * window.innerWidth;
      y = (cfg.flipY ? 1 - y : y) * window.innerHeight;
    }
    g.rx = +x; g.ry = +y; g.conf = conf;
    g.n++;
    if (now - g.rateT >= 1) { g.rate = g.n / (now - g.rateT); g.n = 0; g.rateT = now; }   // samples per second
    if (conf < T.MIN_CONFIDENCE) return;   // dropped: doesn't count as seen
    const dt = g.t ? now - g.t : 0;
    g.x = g.fx(g.rx, dt); g.y = g.fy(g.ry, dt);
    g.t = now;
  }

  // Everyone visible this frame: [{ key, x, y }]. `key` follows a person
  // from frame to frame (the tracker's id, or its order in the list).
  function people() {
    const out = [];
    if (state.mode === "external") {
      const now = performance.now() / 1000;
      for (const [id, g] of state.gaze) if (g.t && now - g.t <= T.STALE) out.push({ key: "t" + id, x: g.x, y: g.y });
    } else if (state.mouse) out.push({ key: "mouse", x: state.mouse.x, y: state.mouse.y });
    if (state.duo) {
      if (state.mode === "external" && state.mouse) out.push({ key: "mouse", x: state.mouse.x, y: state.mouse.y });
      else if (state.mode !== "external") { simStep(); out.push({ key: "keys", x: state.sim.x, y: state.sim.y }); }
    }
    return out;
  }

  window.BoardTracking = {
    T,
    // Call once per frame.
    update() {
      const now = performance.now() / 1000;
      state.events = [];
      const seen = people();

      // Seen people update their player, or wait to join.
      const used = new Set();
      for (const pl of state.slots) {
        const m = seen.find((q) => q.key === pl.key);
        if (m) { used.add(m); pl.x = m.x; pl.y = m.y; pl.seen = now; }
      }
      const pending = [];
      for (const q of seen) {
        if (used.has(q)) continue;
        const was = state.pending.find((w) => w.key === q.key);
        pending.push({ ...q, since: was ? was.since : now });
      }
      state.pending = pending;

      // Unseen too long → left. If p1 leaves, p2 moves up.
      for (const pl of [...state.slots]) {
        if (now - pl.seen <= T.LEAVE) continue;
        state.slots.splice(state.slots.indexOf(pl), 1);
        state.events.push({ type: "leave", id: pl.id, x: pl.x, y: pl.y });
      }
      state.slots.forEach((pl, i) => {
        const id = "p" + (i + 1);
        if (pl.id !== id) { state.events.push({ type: "move", from: pl.id, id }); pl.id = id; }
      });

      // Seen long enough → joins (two players at most).
      for (const q of state.pending) {
        if (now - q.since < T.JOIN || state.slots.length >= 2) continue;
        const pl = { id: "p" + (state.slots.length + 1), key: q.key, x: q.x, y: q.y, seen: now };
        state.slots.push(pl);
        state.pending.splice(state.pending.indexOf(q), 1);
        state.events.push({ type: "join", id: pl.id, x: pl.x, y: pl.y });
      }

      state.pointers = state.slots.filter((pl) => pl.seen === now).map((pl) => ({ id: pl.id, x: pl.x, y: pl.y }));
      return state.pointers;
    },

    players() {
      return state.slots.length;
    },

    events() {
      return state.events;
    },

    getPointers() {
      return state.pointers;
    },

    isExternal() {
      return state.mode === "external";
    },

    isDuo() {
      return state.duo;
    },

    toggleDuo() {
      state.duo = !state.duo;
      state.sim = { x: window.innerWidth * 0.75, y: window.innerHeight * 0.5 };
      return state.duo;
    },

    // One gaze sample for one person (see the top of this file).
    gaze(id, x, y, opt) {
      ingest(String(id), x, y, opt);
    },

    // This person is gone (optional: without samples they go unseen after T.STALE s anyway).
    lost(id) {
      state.gaze.delete(String(id));
    },

    // { coords: "px" | "normalized", flipY: bool } — how your gaze coordinates come in.
    configure(opt) {
      Object.assign(cfg, opt);
      return { ...cfg };
    },

    // Older call: everyone at once, every frame. Leaving a person out = unseen.
    setExternalPointers(pointers) {
      (pointers || []).forEach((p, i) => p && ingest(String(p.id ?? i), p.x, p.y, { confidence: p.confidence }));
    },

    // Back to the mouse (and keyboard player).
    releaseExternal() {
      state.mode = "mouse";
      state.gaze.clear();
    },

    // For the debug overlay (key i): every tracked person's raw and smoothed gaze.
    debugInfo() {
      const now = performance.now() / 1000;
      return [...state.gaze].map(([id, g]) => ({ id, x: g.x, y: g.y, rx: g.rx, ry: g.ry, conf: g.conf, rate: g.rate, age: g.t ? now - g.t : Infinity }));
    },
  };
})();
