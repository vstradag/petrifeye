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
//
// With the mouse stand-in (?sim) the aggregator is silent and his own mouse
// and keys play: mouse = P1, WASD or arrows bring in P2, p sends them away.
(function () {
  const BASE = (document.currentScript && document.currentScript.src)
    ? new URL("mit/", document.currentScript.src).href : "mit/";
  // Matter.js 0.20.0, the physics his rooms are built on, as his index.html
  // loads it. MIT needs it offline: vendor/matter.min.js is the next step.
  const MATTER = "https://cdnjs.cloudflare.com/ajax/libs/matter-js/0.20.0/matter.min.js";
  // His index.html's order.
  const FILES = ["tracking.js", "sound.js", "elements.js", "powers.js", "eyes.js",
    "rooms.js", "settings.js", "grab.js", "render.js", "main.js"];
  // Space between a tag's inner edge and the board's frame line, px.
  const TAG_GAP = 12;

  function connect() {
    GazeAggregator.onGaze((id, x, y) => {
      if (window.BoardTracking) BoardTracking.gaze(id, x, y);
    });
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

  // MEDUSA's data collection reads Tracking.getPointers() every frame and
  // counts on the game to update Tracking; with the sketch still, this does.
  function keepTrackingFresh() {
    const step = () => { Tracking.update(); requestAnimationFrame(step); };
    requestAnimationFrame(step);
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
    keepTrackingFresh();
    followMarkers();
    loading = [MATTER, ...FILES.map((f) => BASE + f)]
      .reduce((p, src) => p.then(() => script(src)), Promise.resolve());
    loading.catch((err) => console.error(err));
    return loading;
  }

  window.MedusaMIT = { connect, load, tagClearance };
})();
