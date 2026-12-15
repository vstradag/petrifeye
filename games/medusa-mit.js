// MEDUSA's MIT look: Bernat's Gazeboard (25 Nov 2026) played inside MEDUSA's
// page, on the same Neon bridges, AprilTags and start-up questions.
//
// Gazeboard is three rooms in a row (medusa, path, lodestone). Each can be
// played alone; when a second person is seen for 1 s they join, and each room
// switches on its team move (hold & strike, the rope, one big magnet). Every
// rule is his: his own engine runs unchanged from games/mit/, on its own
// canvas, while MEDUSA's p5 sketch stands still (sketch.js draws nothing in
// this look).
//
// What this file adds:
//   connect()       every NEW Neon sample goes to his input layer
//                   (BoardTracking.gaze), which decides who is a player. The
//                   aggregator's re-published repeats are not samples, so a
//                   stalled bridge goes unseen after his 0.25 s.
//   load()          his scripts, in his order, the first time MIT is chosen.
//   tagClearance()  how far the board stays from the side edges, so it sits
//                   between the AprilTags in the corners (games/mit/main.js,
//                   layoutFrame).
//   stage()         the screen his board is laid out in: a box of the chosen
//                   ratio, 16:10 unless changed (games/medusa-mit-ratio.js).
//   step(dt)        once a frame: MEDUSA's auto-calibration learns each
//                   wearer's offset from his eyes (see learn), and connect()
//                   shifts every sample by it before his layer sees it; and
//                   a player who hasn't done what the room expects for 2 s
//                   is shown it by a ghost (games/medusa-mit-hints.js).
//
// With the mouse stand-in (?sim) the aggregator is silent and his own mouse
// and keys play: mouse = P1, WASD or arrows bring in P2, p sends them away.
(function () {
  const HERE = (document.currentScript && document.currentScript.src) || location.href;
  const BASE = new URL("mit/", HERE).href;
  // Matter.js 0.20.0, the physics his rooms are built on. His index.html
  // loads it from cdnjs; ours is vendored, so MIT runs offline.
  const MATTER = new URL("../vendor/matter.min.js", HERE).href;
  const HINTS = new URL("medusa-mit-hints.js", HERE).href;
  const RATIO = new URL("medusa-mit-ratio.js", HERE).href;
  // His index.html's order.
  const FILES = ["tracking.js", "sound.js", "elements.js", "powers.js", "eyes.js",
    "rooms.js", "settings.js", "grab.js", "render.js", "main.js"];
  // Space between a tag's inner edge and the board's frame line, px.
  const TAG_GAP = 12;

  function connect() {
    GazeAggregator.onGaze((id, x, y) => {
      if (!window.BoardTracking) return;
      const p = window.GazeAutoCalibrate ? GazeAutoCalibrate.apply([{ id, x, y }])[0] : { x, y };
      BoardTracking.gaze(id, p.x, p.y);
    });
  }

  // MEDUSA's auto-calibration (shared/gaze/auto-calibrate.js), on his eyes.
  // Glasses read a little off in one direction, differently for each wearer.
  // When a wearer's gaze settles near exactly one live eye, the gap teaches
  // their offset. Same module, gates and settings toggle as the other looks;
  // the stand-in's mouse and keys are never corrected.
  const CAPTURE_RADIUS = 170;   // px: gaze this near an eye may be on it (MEDUSA's gaze assist)
  let arbiter = null;

  function eyesOnBoard() {
    const room = window.gazeboard && gazeboard.room;
    if (!room) return [];
    return room.shapes
      .filter((b) => b.plugin.eye && !b.plugin.stone && !b.plugin.exited)
      .map((b) => ({ id: b.id, x: b.position.x, y: b.position.y, radius: b.plugin.eye.r }));
  }

  // As sketch.js does: correct first, let the arbiter pick the eye each
  // wearer attends, then learn from the corrected position it judged.
  function learn(pointers, dt) {
    if (!window.GazeAutoCalibrate || !window.AttentionArbiter) return;
    arbiter = arbiter || new AttentionArbiter({ captureRadius: CAPTURE_RADIUS });
    const eyes = eyesOnBoard();
    const aimed = GazeAutoCalibrate.apply(pointers);
    const focus = arbiter.resolve(aimed, eyes);
    GazeAutoCalibrate.observe(aimed, focus, eyes, (t) => arbiter.reach(t), dt);
  }

  function tagClearance() {
    const M = window.Markers;
    return M && M.tagsDrawn ? M.margin + M.size + TAG_GAP : 0;
  }

  function script(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.onload = resolve;
      el.onerror = () => reject(new Error(`MIT: could not load ${src}`));
      document.body.appendChild(el);
    });
  }

  // Once a frame, beside his game loop. MEDUSA's data collection reads
  // Tracking.getPointers() every frame and counts on the game to update
  // Tracking; with the sketch still, this does.
  function step(dt) {
    learn(Tracking.update(), dt);
    hint(dt);
  }

  // The hints draw on their own canvas over his board, cleared every frame.
  let hints = null, coach = null;
  function hintLayer() {
    const canvas = document.createElement("canvas");
    canvas.className = "mit-hints";
    document.body.appendChild(canvas);
    const size = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
    };
    size();
    window.addEventListener("resize", size);
    return canvas.getContext("2d");
  }
  function hint(dt) {
    if (!hints || !window.MitHints || !window.gazeboard || !window.Eyes || !window.Powers) return;
    coach = coach || new MitHints.Coach({ E: Eyes.E, W: Powers.W });
    const cues = coach.update(gazeboard.room, BoardTracking.getPointers(), dt, gazeboard.sliding);
    const dpr = window.devicePixelRatio || 1;
    hints.setTransform(dpr, 0, 0, dpr, 0, 0);
    hints.clearRect(0, 0, window.innerWidth, window.innerHeight);
    MitHints.draw(hints, cues, performance.now() / 1000);
  }

  function keepTrackingFresh() {
    let last = performance.now();
    const frame = (now) => {
      step(Math.min(0.1, (now - last) / 1000));
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // His board is laid out when a room starts (and on resize). Tags shown,
  // hidden or resized move the board, so lay it out again the way a resize
  // does.
  function followMarkers() {
    const relayout = () => window.dispatchEvent(new Event("resize"));
    window.addEventListener("markers-visibility", relayout);
    window.addEventListener("markers-size", relayout);
  }

  let loading = null;
  function load() {
    if (loading) return loading;
    document.body.classList.add("look-mit");
    const canvas = document.createElement("canvas");
    canvas.id = "c";                  // his main.js draws on #c
    canvas.className = "mit-board";
    document.body.appendChild(canvas);
    hints = hintLayer();
    keepTrackingFresh();
    followMarkers();
    loading = [RATIO, MATTER, ...FILES.map((f) => BASE + f), HINTS]
      .reduce((p, src) => p.then(() => script(src)), Promise.resolve())
      .then(() => MitRatio.mount());
    loading.catch((err) => console.error(err));
    return loading;
  }

  function stage() {
    const W = window.innerWidth, H = window.innerHeight;
    return window.MitRatio ? MitRatio.fit(W, H, MitRatio.get()) : { x: 0, y: 0, w: W, h: H };
  }

  window.MedusaMIT = { connect, load, step, tagClearance, stage };
})();
