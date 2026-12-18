// PetrifEye — stone gaze, real webcam eye tracking.
// Blob-eyes drift across a fur field and petrify when stared at, driven by
// the WebGazer pipeline in shared/gaze/ — index.html wires up
// gaze-controller.js, which handles the permission/calibration flow and
// feeds real gaze samples into Tracking.setExternalPointers(). This sketch
// never touches WebGazer directly; it only reads Tracking.getPointers()
// (shared/tracking.js), so swapping the tracking library later means
// writing one new file matching shared/gaze/webgazer-source.js's small
// interface — nothing here changes. See README.md for the full rundown.
//
// DWELL_SECONDS is longer and NUM_BLOBS lower than you'd use for a mouse-
// driven version: webcam gaze is noisier/slower (jitter shouldn't
// accidentally petrify a blob) and shares CPU with the gaze-prediction
// loop.
//
// MIN_RADIUS / MAX_RADIUS / DWELL_SECONDS are `let`, not `const` — the
// tuning panel (index.html, wired up in initTuningPanel below) adjusts them
// live so eye size and petrify sensitivity can be dialed in against a real
// face without editing code.

let MIN_RADIUS = 28;
let MAX_RADIUS = 100;
let DWELL_SECONDS = 1.0;
// How far from a blob's centre a GAZE pointer can land and still be
// understood as looking at it (see shared/attention.js). Live-tunable, and
// re-derived from real measured error whenever a calibration finishes.
//
// Why it has to be this big: a blob body is 28-46px, while webcam gaze
// lands ~175px from truth. Requiring the estimate inside the body makes the
// game unplayable for reasons that have nothing to do with the visitor. The
// arbiter only ever awards ONE blob per pointer, so a wide radius doesn't
// mean sloppy multi-select — it means "closest wins", which is a question
// the tracker CAN answer reliably.
let GAZE_ASSIST_RADIUS = 170;
const MOUSE_ASSIST_RADIUS = 0; // a mouse is genuinely pixel-accurate — no assist

// Which pointers are precise enough to need no assist: the mouse, and the
// arrow-key stand-in used for testing. EVERYTHING ELSE IS GAZE, whatever it is
// called — and the naming differs per app, which is where this went wrong.
// Single player publishes one pointer called "gaze"; multiplayer and the
// analysis version publish "player-0", "player-1". Testing only for the literal
// id "gaze" therefore left every multiplayer session on the mouse's zero-assist
// radius, so gaze had to land inside a 28-46px blob — far below the tracker's
// own error. Staring at an eye then did nothing unless the visitor chased the
// on-screen marker onto it, which is exactly the symptom this fixes.
const PRECISE_POINTER_IDS = new Set(["mouse", "sim2"]);
// Progress drains at 1.5x the rate it builds: fast enough that deliberately
// looking away frees the blob in well under a second, slow enough that the
// constant single-frame dropouts of a webcam estimate cost almost nothing.
const DWELL_DECAY = 1.5;
const UNFREEZE_SECONDS = 10;
const NUM_BLOBS = 9;

// How the eyes distribute themselves. The piece wants nine of them spread
// across the whole screen and drifting — NOT a flock, which is what the
// original boids rules produced: cohesion pulled them into one clump and
// alignment then walked the clump into a corner. Measured on a 1504x813
// canvas, the median gap between nearest neighbours fell from 235px to 86px
// in 90 seconds, while the centre of mass slid from 44% to 70% of the width.
//
// What is left is mutual avoidance plus a wander, which settles into even
// spacing on its own. The range is derived from the room each blob has rather
// than a fixed number of pixels, so it holds on a laptop and on a projector.
// Avoidance alone is not enough, and the way it fails is not obvious from the
// numbers: with a long range every blob pushes every other across the whole
// screen, so they end up ringing the edges with an empty middle — spread, but
// not evenly, and it only showed up in a screenshot. The soft wall force below
// is what holds them off the edges. These four were chosen by running five
// simulated minutes over six different starting layouts: mean distance to the
// nearest edge lands at 198-225px against the 191px a perfect 3x3 grid would
// give, the centre of mass stays near half the width, nearest neighbours never
// come closer than ~208px, and they are still moving at the end.
const SEPARATION_RANGE = 0.6;   // x the ideal spacing, sqrt(area / blobs)
const SEPARATION_FORCE = 1.8;   // x maxForce
const WALL_MARGIN = 0.5;        // x the ideal spacing: how far in the edges push
const WALL_FORCE = 0.6;         // x maxForce, at the very edge
const WANDER_TURN = 0.35;       // radians of heading change per frame, at most
const WANDER_FORCE = 0.01;
// Clearance kept between an eye's edge and a corner AprilTag, so an eye never
// parks where the visitor cannot see it.
const MARKER_CLEARANCE = 8;     // px beyond the eye's own radius
const MARKER_FORCE = 3.0;       // x maxForce at the tag's edge

// The four tag squares, in canvas pixels — empty when the tags are not drawn,
// so nothing is avoided during a mouse test or once they are dismissed.
// Recomputed every frame on purpose: the size slider changes them live, and
// so does a resize.
//
// This mirrors the layout in shared/gaze/markers.js (an <img> of SIZE pixels
// inset by MARGIN at each corner) and therefore the geometry the bridge solves
// against in marker_verts(). If those ever move, this follows them through
// Markers.size / Markers.margin rather than repeating the numbers.
function markerRects() {
  if (!(window.Markers && Markers.shown)) return [];
  const s = Markers.size, m = Markers.margin;
  return [
    { x: m, y: m, w: s, h: s },
    { x: width - m - s, y: m, w: s, h: s },
    { x: width - m - s, y: height - m - s, w: s, h: s },
    { x: m, y: height - m - s, w: s, h: s },
  ];
}

// The avoidance force cannot act before a tag exists, so the one way an eye can
// START completely covered is a tag appearing on top of it — when the markers
// are switched on, or when the size slider grows one onto an eye. Pushing out
// from dead centre takes 2.4 seconds (measured), which is 2.4 seconds of an eye
// nobody can see, so that single case is settled at once instead of drifting.
//
// Only fully covered eyes are moved. A partial overlap is still visible, and
// letting it drift out on its own looks like the piece rather than a glitch.
function evictFromMarkers() {
  if (!Array.isArray(blobs) || !blobs.length) return;
  for (const r of markerRects()) {
    for (const b of blobs) {
      const covered = b.pos.x - b.radius >= r.x && b.pos.x + b.radius <= r.x + r.w &&
                      b.pos.y - b.radius >= r.y && b.pos.y + b.radius <= r.y + r.h;
      if (!covered) continue;
      const pad = b.radius + MARKER_CLEARANCE;
      // Every way out, nearest first — but a tag sits in a corner, so the two
      // closest exits lead off the screen. Take the nearest one that does not.
      const exits = [
        { x: r.x - pad, y: b.pos.y, d: b.pos.x - r.x },
        { x: r.x + r.w + pad, y: b.pos.y, d: r.x + r.w - b.pos.x },
        { x: b.pos.x, y: r.y - pad, d: b.pos.y - r.y },
        { x: b.pos.x, y: r.y + r.h + pad, d: r.y + r.h - b.pos.y },
      ].sort((p, q) => p.d - q.d);
      const fits = exits.find((p) => p.x >= b.radius && p.x <= width - b.radius &&
                                     p.y >= b.radius && p.y <= height - b.radius);
      const to = fits || exits[exits.length - 1];
      b.pos.set(constrain(to.x, b.radius, width - b.radius),
                constrain(to.y, b.radius, height - b.radius));
    }
  }
}

window.addEventListener("markers-visibility", (e) => {
  if (e.detail && e.detail.shown) evictFromMarkers();
});
window.addEventListener("markers-size", evictFromMarkers);

// Presentation chrome, separate from the piece itself. A page sets
// window.PetrifEyeShow BEFORE this script loads to run clean for an
// audience; the defaults here keep the developer view unchanged.
const Show = (window.PetrifEyeShow = Object.assign(
  {
    hud: true,             // bottom-left diagnostics + pointer id labels
    pointerMarker: true,   // the ring marking where each pointer is looking
    markerDiameter: 44,    // px. Big enough to find at a glance across a room.
    markerColor: [57, 255, 20], // neon green — reads on both fur and stone
    // The fur field is the body of the piece; without it the blobs float on
    // flat black and it reads as an empty screen rather than a work. Off by
    // default only because it was originally a debug toggle.
    fur: false,
    // How the piece looks, and nothing else: "classic" (lit eyeballs, fur,
    // stone photos) or "line" (white line drawing on black, drawn by
    // games/medusa-line.js). The game underneath is the same either way.
    // "mit" is another game (Bernat's Gazeboard, games/medusa-mit.js): this
    // sketch then stands still.
    look: "classic",
  },
  window.PetrifEyeShow || {}
));

// The line look, when it is chosen and its renderer is on the page.
function lineLook() {
  return Show.look === "line" && !!window.MedusaLine;
}

// Applied from draw(), not when the look is chosen: the choice can arrive
// (from the start-up pop-up, or ?look= in the URL) before p5 has a canvas.
let appliedLook = null;
function applyLook() {
  const look = lineLook() ? "line" : "classic";
  if (look === appliedLook) return;
  appliedLook = look;
  // Fine lines need every pixel a retina screen has; the classic stays at 1,
  // which is what the fur's cost was measured at.
  const density = look === "line" ? Math.min(2, displayDensity()) : 1;
  if (pixelDensity() !== density) pixelDensity(density);
  // No fur under the line drawing. Through setFurEnabled, so the analysis
  // screen's background snapshot knows to send a plain one.
  setFurEnabled(look === "line" ? false : Show.fur);
  // The line look draws the mouse's own mark (P1's circle), so the arrow
  // would only sit on top of it.
  drawingContext.canvas.style.cursor = look === "line" ? "none" : "";
  document.body.classList.toggle("look-line", look === "line");
}

// The rules, set the same way as Show and read every frame, so a page can
// change them after this loads (the multiplayer page does, from its start-up
// pop-up).
//
// lookersNeeded is how many players must look at an eye AT THE SAME TIME to
// petrify it. 1 is MEDUSA as it always was: any one stare does it, and the
// one who stared scores. 2 is cooperative MEDUSA: an eye builds towards stone
// only while both are on it, for the same dwell time, and one player alone
// on it only marks it — "waiting for P2" — so the other knows where to look.
//
// holdStrike is the other cooperative MEDUSA, after the medusa room of
// Bernat's Gazeboard (25 Nov 2026): roles instead of a joint stare. The
// holder's gaze holds every eye near it still (HOLD_RADIUS); the strikers
// petrify, by the usual dwell, but only an eye that is being held. roleOf
// (pointerId) -> "hold" | "strike" says who is who.
//
// playerOf(pointerId) -> { label, color } names whoever is behind a pointer,
// for that mark. Without it the mark is drawn in white and names nobody.
const Rules = (window.PetrifEyeRules = Object.assign(
  {
    lookersNeeded: 1,
    holdStrike: false,
    roleOf: null,
    playerOf: null,
    players: [],          // [{ label, color }] — who could be waited for
  },
  window.PetrifEyeRules || {}
));

// Hold & strike: how far from the holder's gaze an eye is held, in px to the
// eye's centre, plus HOLD_MARGIN of its radius so a big eye is caught at its
// edge. Bernat's room uses 100px for a mouse; gaze needs more. The eye the
// holder is locked on to (gaze assist) is always held, however far.
let HOLD_RADIUS = 150;
const HOLD_MARGIN = 0.4;
const STONE_PATHS = [
  "/textures/stone_1.jpeg",
  "/textures/stone_2.jpeg",
  "/textures/stone_3.jpeg",
  "/textures/stone_4.jpeg",
  "/textures/stone_5.jpeg",
  "/textures/stone_6.jpeg",
  "/textures/stone_7.jpeg",
];

let stoneImages = [];
let blobs = [];
let fur;
let furEnabled = Show.fur;
let attention;
// pointerId -> blobId for this frame. Each Blob's dwell hitTest reads this
// rather than doing its own distance check, so exactly one blob can be
// armed per pointer.
let focus = new Map();
let measuredAccuracyPx = null; // last validated gaze error, null until calibrated

function preload() {
  stoneImages = STONE_PATHS.map((p) => loadImage(p));
}

function setup() {
  const cnv = createCanvas(windowWidth, windowHeight);
  // Pinned to the viewport, under everything else: anything left in the page
  // flow — the settings panel without its stylesheet, once, on a projector —
  // used to push the whole game down, a black band over the top of the eyes.
  // z-index -1 keeps it below every overlay, as when it sat in the flow.
  Object.assign(cnv.elt.style, { position: "fixed", left: "0", top: "0", zIndex: "-1" });
  pixelDensity(1);
  for (let i = 0; i < NUM_BLOBS; i++) {
    blobs.push(new Blob(random(width), random(height)));
  }
  fur = new FurField({ width, height });
  attention = new AttentionArbiter({ captureRadius: GAZE_ASSIST_RADIUS });
  initTuningPanel();

  if (window.ControlsHint && Show.look !== "mit") {
    ControlsHint.show([
      { keys: "look / mouse", does: "stare to petrify" },
      { keys: "s", does: "tuning panel" },
      { keys: "f", does: "fur background" },
      { keys: "r", does: "reset stones" },
      { keys: "t", does: "recalibrate" },
    ], "medusa");
  }
  initAccuracyListener();
}

// The gaze controller publishes the error it actually measured during its
// held-out validation sweep. Sizing the assist radius from that (instead of
// a fixed guess) means a visitor who calibrated well gets tight, honest
// targeting, and one who calibrated badly still gets a playable piece.
function initAccuracyListener() {
  window.addEventListener("gaze-accuracy", (e) => {
    const px = e.detail && e.detail.accuracyPx;
    if (!px || !Number.isFinite(px)) return;
    measuredAccuracyPx = px;
    // 1.1x: the arbiter should catch a blob the visitor is looking at even
    // on a slightly worse-than-average sample, without reaching so far that
    // two blobs are routinely in contention.
    GAZE_ASSIST_RADIUS = constrain(px * 1.1, 90, 320);
    syncAssistSlider();
  });
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  fur.resize(width, height);
}

function draw() {
  // The MIT look is Bernat's Gazeboard on its own canvas (games/medusa-mit.js):
  // this sketch stands still under it.
  if (Show.look === "mit") { noLoop(); return; }
  applyLook();
  if (lineLook()) background(0);
  else background(8, 10, 16);
  const dt = deltaTime / 1000;
  // Already filtered and lead-corrected inside Tracking.update(), so every
  // consumer sees the same settled pointer. Filtering again here would stack
  // two adaptive filters and reintroduce the lag the tuning removed.
  const pointers = Tracking.update();

  // Hole radius has to match the body's actual visible size (this.radius —
  // what blobShapePoints uses to draw it), not the smaller eyeRadius(). It
  // was sized off eyeRadius() from an earlier version that had no body
  // disc; with the disc back, a hole smaller than it hid the whole
  // displacement ring underneath it — invisible, covered by the body.
  //
  // noiseSeed/noiseTime are the same values Blob.organicShapePoints uses
  // to draw the body/stone's actual wobbly, non-circular silhouette —
  // passing them lets FurField shape the hole to match that silhouette
  // instead of a perfect circle around it. (Petrified blobs stop
  // advancing noiseTime in move(), so this naturally stays locked to
  // whatever shape the stone mask was frozen at.)
  const holes = blobs.map((b) => ({
    x: b.pos.x, y: b.pos.y, radius: b.radius,
    noiseSeed: b.noiseSeed, noiseTime: b.noiseTime,
  }));

  if (furEnabled) {
    const nudges = pointers.map((p) => ({ x: p.x, y: p.y, radius: 55, push: 1.0 }));
    // Fur flexing along each moving eye's direction of travel — separate
    // from the hard rim-bunching in `holes`, this sways nearby strand
    // tips (a wider radius than the eye itself) like grass bending as
    // something brushes through, not just parting symmetrically. Only
    // applies to blobs actually moving; petrified ones are stationary.
    const flexes = blobs
      .filter((b) => !b.petrified && b.vel.magSq() > 0.0004)
      .map((b) => {
        const dir = b.vel.copy().normalize();
        return {
          x: b.pos.x, y: b.pos.y,
          radius: b.radius * 2.4,
          push: 0,
          dirX: dir.x, dirY: dir.y,
          dirStrength: Math.min(b.vel.mag() * 20, 6),
        };
      });
    fur.update(dt, nudges.concat(flexes), holes);
    fur.display();
  }

  for (const b of blobs) b.flock(blobs);
  for (const b of blobs) b.move(dt);
  resolveCollisions(blobs);

  // Decide what each pointer is attending to BEFORE any dwell runs, so the
  // per-blob hitTests below all agree on a single winner. Petrified blobs
  // are excluded outright — they're finished, and leaving them in would let
  // a stone sitting nearer the gaze steal the lock from the live blob the
  // visitor is actually trying to petrify.
  const gazeMode = pointers.some((p) => !PRECISE_POINTER_IDS.has(p.id));
  attention.captureRadius = gazeMode ? GAZE_ASSIST_RADIUS : MOUSE_ASSIST_RADIUS;
  const live = blobs
    .filter((b) => !b.petrified)
    .map((b) => ({ id: b.id, x: b.pos.x, y: b.pos.y, radius: b.radius }));

  // Correct for the wearer's own bias BEFORE anything judges where they are
  // looking, so the correction actually helps them hit an eye rather than just
  // describing how far off they were. Petrified eyes are already excluded from
  // `live`, so it only ever learns from an eye that can still be turned.
  const aimed = window.GazeAutoCalibrate ? GazeAutoCalibrate.apply(pointers) : pointers;

  focus = attention.resolve(aimed, live);

  // Learn AFTER the arbiter has chosen, from the corrected position it judged
  // — never from the magnetised one below, which is pulled onto the target by
  // design and would report a residual of zero forever.
  if (window.GazeAutoCalibrate) {
    GazeAutoCalibrate.observe(aimed, focus, live, (t) => attention.reach(t), dt);
  }

  // Settle the pointer onto whatever it just locked. Deliberately AFTER
  // arbitration and not fed back into it: the arbiter keeps judging the
  // unmagnetised position, so the pull can never talk the lock into staying.
  // Selection stickiness is the arbiter's switchMargin/releaseFactor; this
  // is only what the visitor sees and dwells with.
  const assisted = window.GazeAssist
    ? GazeAssist.magnetize(aimed, focus, live, (t) => attention.reach(t))
    : aimed;

  // Nothing stays held once hold & strike is off.
  if (!Rules.holdStrike) for (const b of blobs) b.heldBy = null;
  if (Rules.holdStrike) updateHoldStrike(assisted, dt);
  else if (Rules.lookersNeeded > 1) updateTogether(aimed, dt);
  else for (const b of blobs) b.dwell.update(assisted, dt);
  if (Rules.holdStrike) drawHoldAura(assisted);
  for (const b of blobs) b.display(assisted);

  // Whatever fur happens to droop over a socket's rim on its own — no
  // special push, just its ordinary length and sway — redraws in front of
  // the eye/stone now that it's on the canvas. This is what should read as
  // "growing into the fur" instead of a clean disc or a buried one.
  if (furEnabled) fur.displayOverlap(holes);

  if (lineLook()) {
    if (Show.pointerMarker) {
      MedusaLine.drawPointers(drawingContext, assisted,
        { size: Show.markerDiameter, height, playerOf: Rules.playerOf });
    }
  } else {
    drawPointerMarkers(assisted);
  }
  drawHUD(assisted);
}

// Cooperative MEDUSA's trigger, in place of each blob's own dwell: who is on
// which eye this frame, by the arbiter's choice (the same `focus` the dwell
// reads, so "looking at it" means exactly what it means alone).
//
// A held pointer is a frozen last position, not a look (shared/tracking.js),
// so it cannot make up the pair. But as with the dwell it must not cost the
// pair their progress either: while it still rests on the eye, the progress
// holds where it was instead of draining for a Wi-Fi stall.
function updateTogether(pointers, dt) {
  const on = new Map();     // blobId -> [pointerId]
  const held = new Map();   // blobId -> held pointers still resting on it
  for (const p of pointers) {
    const id = focus.get(p.id);
    if (!id) continue;
    const into = p.held ? held : on;
    if (!into.has(id)) into.set(id, []);
    into.get(id).push(p.id);
  }
  for (const b of blobs) {
    b.lookTogether(on.get(b.id) || [], (held.get(b.id) || []).length, Rules.lookersNeeded, dt);
  }
}

// Hold & strike's trigger, in place of each blob's own dwell. Positions are
// the assisted ones, the same the players see and the aura is drawn around,
// so an eye is held exactly when it looks held. A stalled holder (a frozen
// last position, for at most a second or so) keeps holding; a stalled
// striker cannot strike, but as in look-together the progress waits for it.
function updateHoldStrike(pointers, dt) {
  const holders = pointers.filter((p) => roleOf(p.id) === "hold");
  const strikers = pointers.filter((p) => roleOf(p.id) !== "hold");
  for (const b of blobs) {
    const by = b.petrified ? null : holders.find((h) => holds(h, b));
    b.heldBy = by ? by.id : null;
    const on = [], stalled = [];
    for (const s of strikers) if (focus.get(s.id) === b.id) (s.held ? stalled : on).push(s.id);
    b.holdStrike(on, stalled.length, dt);
  }
}

function roleOf(pointerId) {
  return (Rules.roleOf && Rules.roleOf(pointerId)) || "strike";
}

function holds(h, b) {
  return focus.get(h.id) === b.id ||
    Math.hypot(h.x - b.pos.x, h.y - b.pos.y) < HOLD_RADIUS + b.radius * HOLD_MARGIN;
}

// The holder's reach: a dotted circle in their colour around their gaze, as
// in Bernat's room, so both players see which eyes can be struck.
function drawHoldAura(pointers) {
  const ctx = drawingContext;
  for (const h of pointers) {
    if (roleOf(h.id) !== "hold" || !Number.isFinite(h.x) || !Number.isFinite(h.y)) continue;
    const who = Rules.playerOf && Rules.playerOf(h.id);
    ctx.save();
    ctx.strokeStyle = (who && who.color) || "#ffffff";
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.setLineDash([1.5, 8]);
    ctx.beginPath();
    ctx.arc(h.x, h.y, HOLD_RADIUS, 0, TWO_PI);
    ctx.stroke();
    ctx.restore();
  }
}

// Hard collision pass so blobs bounce off each other (not just the canvas
// edges). Petrified blobs act as immovable obstacles that moving blobs
// still bounce off of.
function resolveCollisions(blobs) {
  for (let i = 0; i < blobs.length; i++) {
    for (let j = i + 1; j < blobs.length; j++) {
      const a = blobs[i];
      const b = blobs[j];
      if (a.petrified && b.petrified) continue;

      const delta = p5.Vector.sub(b.pos, a.pos); // points from a to b
      const dist = delta.mag();
      const minDist = a.radius + b.radius;
      if (dist <= 0 || dist >= minDist) continue;

      const normal = delta.div(dist);
      const overlap = minDist - dist;
      // Stones, and eyes held in hold & strike, stay where they are.
      const aMovable = !a.petrified && !a.heldBy;
      const bMovable = !b.petrified && !b.heldBy;

      if (aMovable && bMovable) {
        a.pos.sub(p5.Vector.mult(normal, overlap / 2));
        b.pos.add(p5.Vector.mult(normal, overlap / 2));
      } else if (aMovable) {
        a.pos.sub(p5.Vector.mult(normal, overlap));
      } else if (bMovable) {
        b.pos.add(p5.Vector.mult(normal, overlap));
      }

      if (aMovable) {
        const vn = a.vel.dot(normal);
        if (vn > 0) a.vel.sub(p5.Vector.mult(normal, 2 * vn));
      }
      if (bMovable) {
        const vn = b.vel.dot(normal);
        if (vn < 0) b.vel.sub(p5.Vector.mult(normal, 2 * vn));
      }
    }
  }
}

function drawPointerMarkers(pointers) {
  if (!Show.pointerMarker) return;
  const d = Show.markerDiameter;
  const arm = d * 0.64;               // crosshair arms, proportional to the ring
  const [r, g, b] = Show.markerColor;
  push();
  strokeWeight(2.5);
  for (const p of pointers) {
    if (p.id === "mouse") continue; // the OS cursor already marks this one
    noFill();
    stroke(r, g, b);
    circle(p.x, p.y, d);
    line(p.x - arm, p.y, p.x + arm, p.y);
    line(p.x, p.y - arm, p.x, p.y + arm);
    noStroke();
    fill(r, g, b);
    circle(p.x, p.y, d * 0.14); // centre dot — the crosshair alone reads faint
    // The id label is a diagnostic, not part of the piece.
    if (Show.hud) {
      textSize(11);
      textFont("monospace");
      text(p.id, p.x + arm, p.y - arm);
    }
  }
  pop();
}

function keyPressed() {
  if (Show.look === "mit") return;   // his keys (games/mit/main.js), not ours
  if (key === "r" || key === "R") blobs.forEach((b) => b.unpetrify());
  // The fur belongs to the classic look; the line look has none.
  if ((key === "f" || key === "F") && !lineLook()) setFurEnabled(!furEnabled);
  if (key === "s" || key === "S") toggleSettingsPanel();
  // Shift-C forgets what it has learned and starts again — for handing the
  // glasses to the next visitor, whose offset is their own.
  if (key === "C") { if (window.GazeAutoCalibrate) GazeAutoCalibrate.reset(); }
  else if (key === "c") setAutoCalibrate(!(window.GazeAutoCalibrate && GazeAutoCalibrate.isEnabled()));
}

function setAutoCalibrate(on) {
  if (window.GazeAutoCalibrate) GazeAutoCalibrate.setEnabled(on);
  const box = document.getElementById("toggle-autocal");
  if (box) box.checked = !!on;
}

function setFurEnabled(enabled) {
  furEnabled = enabled;
  const toggle = document.getElementById("toggle-fur");
  if (toggle) toggle.checked = enabled;
}

function toggleSettingsPanel() {
  const panel = document.getElementById("tuning-panel");
  if (panel) panel.classList.toggle("tuning-panel-hidden");
}

// Traces a closed, organic blob silhouette through curveVertex points onto
// either the main canvas (g omitted) or an offscreen p5.Graphics (g).
function traceBlobShape(pts, g) {
  const beginS = g ? g.beginShape.bind(g) : beginShape;
  const cv = g ? g.curveVertex.bind(g) : curveVertex;
  const endS = g ? g.endShape.bind(g) : endShape;
  beginS();
  cv(pts[pts.length - 1].x, pts[pts.length - 1].y);
  for (const pt of pts) cv(pt.x, pt.y);
  cv(pts[0].x, pts[0].y);
  cv(pts[1].x, pts[1].y);
  endS(CLOSE);
}

// Same closed organic silhouette as traceBlobShape, but built directly on
// the raw canvas path (moveTo + quadraticCurveTo through segment midpoints,
// the standard smooth-closed-curve-through-points trick) instead of p5's
// beginShape/curveVertex. p5's fill() only ever sets a flat color on
// drawingContext.fillStyle — to fill a shape with an actual gradient
// (needed for the body to read as lit/3D instead of a flat cutout) the
// path has to be built and filled through the raw context ourselves.
function traceOrganicPathRaw(ctx, pts) {
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const m0 = mid(pts[pts.length - 1], pts[0]);
  ctx.beginPath();
  ctx.moveTo(m0.x, m0.y);
  for (let i = 0; i < pts.length; i++) {
    const next = pts[(i + 1) % pts.length];
    const m = mid(pts[i], next);
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
  }
  ctx.closePath();
}

function squareCrop(img, size) {
  const s = min(img.width, img.height);
  const sx = (img.width - s) / 2;
  const sy = (img.height - s) / 2;
  const cropped = img.get(sx, sy, s, s);
  cropped.resize(size, size);
  return cropped;
}

// Rotates a square image by a random multiple of 90deg so repeated stone
// textures (only 7, shared across up to NUM_BLOBS petrified blobs) don't
// all read as the exact same crop.
function randomlyRotatedSquare(img) {
  const size = img.width;
  const steps = floor(random(4));
  if (steps === 0) return img;
  const g = createGraphics(size, size);
  g.imageMode(CENTER);
  g.translate(size / 2, size / 2);
  g.rotate(HALF_PI * steps);
  g.image(img, 0, 0, size, size);
  return g.get(0, 0, size, size);
}

class Blob {
  constructor(x, y) {
    this.pos = createVector(x, y);
    this.vel = p5.Vector.random2D().mult(random(0.3, 0.8));
    this.acc = createVector(0, 0);
    this.radius = random(MIN_RADIUS, MAX_RADIUS);
    this.maxSpeed = random(0.4, 0.9);
    this.maxForce = 0.02;
    this.noiseSeed = random(1000);
    this.noiseTime = random(1000);
    // Each blob starts facing somewhere of its own, and noise only ever turns
    // it from there. Starting them all at 0 would reintroduce exactly the
    // shared direction this replaced.
    this.wanderAngle = random(TWO_PI);
    this.petrified = false;
    this.petrifiedElapsed = 0;
    this.stoneImg = null;
    this.id = `blob-${floor(random(1e6))}`;
    // Cooperative MEDUSA (see Rules): who is looking at this eye, in the
    // order they arrived, and how long enough of them have looked together.
    this.lookers = [];
    this.together = 0;
    // Hold & strike: the holder's pointer id while this eye is held, else null.
    this.heldBy = null;

    this.dwell = new DwellTarget({
      id: this.id,
      thresholdSec: DWELL_SECONDS,
      decayPerSec: DWELL_DECAY,
      // No distance test of its own — the frame's arbiter already picked a
      // single winner per pointer (see draw()). Asking "am I the winner?"
      // instead of "is the pointer inside me?" is what makes a 40px target
      // reachable with a ~175px-accurate signal.
      hitTest: (ptr) => !this.petrified && focus.get(ptr.id) === this.id,
      // The winning pointer is forwarded so multiplayer can attribute the
      // kill. Single player ignores it — one pointer, nobody to credit.
      onComplete: (ptr) => this.petrify(ptr),
    });
  }

  flock(others) {
    if (this.petrified) return;

    // Avoidance only — no cohesion, no alignment. Those two are what a flock
    // is made of, and a flock is the opposite of what this needs: see the
    // SEPARATION_* comment above for the measurements.
    //
    // The range follows the room available (sqrt of area per blob), so nine
    // eyes space themselves out the same way on any screen instead of only
    // noticing each other at a fixed 90px, which was close enough to touching
    // that nothing kept them apart.
    const ideal = Math.sqrt((width * height) / Math.max(1, NUM_BLOBS));
    const range = ideal * SEPARATION_RANGE;
    const sep = createVector();
    let count = 0;
    for (const o of others) {
      if (o === this || o.petrified) continue;
      const d = p5.Vector.dist(this.pos, o.pos);
      if (d > 0 && d < range) {
        // 1/d, so a neighbour at arm's length shoves far harder than one
        // across the room. That gradient is what produces spacing rather than
        // everything repelling everything equally and piling into the walls.
        sep.add(p5.Vector.sub(this.pos, o.pos).normalize().div(d));
        count++;
      }
    }
    if (count > 0) {
      sep.div(count).setMag(this.maxSpeed).limit(this.maxForce * SEPARATION_FORCE);
      this.acc.add(sep);
    }

    // A soft shove inwards near the edges, strongest right at the wall and
    // gone by WALL_MARGIN in. Without it, mutual avoidance alone parks every
    // blob against the sides — the same way charges spread to the surface of a
    // conductor — and leaves the middle of the screen empty. The hard bounce in
    // move() still catches anything that reaches the edge anyway; this keeps it
    // from living there.
    const margin = ideal * WALL_MARGIN;
    const wall = createVector();
    if (this.pos.x < margin) wall.x += (margin - this.pos.x) / margin;
    if (this.pos.x > width - margin) wall.x -= (this.pos.x - (width - margin)) / margin;
    if (this.pos.y < margin) wall.y += (margin - this.pos.y) / margin;
    if (this.pos.y > height - margin) wall.y -= (this.pos.y - (height - margin)) / margin;
    if (wall.magSq() > 0) this.acc.add(wall.mult(this.maxForce * WALL_FORCE));

    // Keep clear of the corner tags. An eye sitting under one is simply gone
    // as far as the visitor is concerned — and the tags cannot move or fade,
    // because the glasses' scene camera has to keep seeing them, so the eye is
    // the thing that has to give way.
    //
    // Circle against rectangle: the nearest point on the tag to this eye's
    // centre decides the direction, which makes an eye slide along a tag's
    // edge instead of being thrown back the way it came.
    const pad = this.radius + MARKER_CLEARANCE;
    for (const r of markerRects()) {
      const nx = constrain(this.pos.x, r.x, r.x + r.w);
      const ny = constrain(this.pos.y, r.y, r.y + r.h);
      let dx = this.pos.x - nx, dy = this.pos.y - ny;
      const d = Math.hypot(dx, dy);
      if (d > pad) continue;
      if (d > 0.001) {
        this.acc.add(p5.Vector.fromAngle(Math.atan2(dy, dx))
          .mult(this.maxForce * MARKER_FORCE * (1 - d / pad)));
      } else {
        // Dead centre inside the tag — there is no "away from the nearest
        // point" to use, so leave by whichever edge is closest.
        const left = this.pos.x - r.x, right = r.x + r.w - this.pos.x;
        const top = this.pos.y - r.y, bottom = r.y + r.h - this.pos.y;
        const least = Math.min(left, right, top, bottom);
        const out = createVector(
          least === left ? -1 : least === right ? 1 : 0,
          least === top ? -1 : least === bottom ? 1 : 0,
        );
        this.acc.add(out.mult(this.maxForce * MARKER_FORCE));
      }
    }

    // Perlin noise is NOT uniform: it clusters around 0.5. The old line mapped
    // it straight onto an absolute angle —
    //     fromAngle(noise(...) * TWO_PI * 2)
    // and 0.5 * TWO_PI * 2 is 2*PI, i.e. 0 radians, i.e. RIGHT. So every blob
    // was nudged rightward on every frame, forever. Measured across the nine:
    // mean wander direction 18 degrees with a bias strength of 0.18, and the
    // whole group drifting to 70% of the screen width within 90 seconds.
    //
    // Noise now steers each blob's OWN heading instead of naming a compass
    // direction. It decides how much this blob turns, never which way the
    // group goes, so there is no shared direction left to drift along.
    this.wanderAngle += (noise(this.noiseSeed, this.noiseTime) - 0.5) * WANDER_TURN;
    this.acc.add(p5.Vector.fromAngle(this.wanderAngle).mult(WANDER_FORCE));
  }

  move(dt) {
    if (this.petrified) {
      this.petrifiedElapsed += dt;
      if (this.petrifiedElapsed >= UNFREEZE_SECONDS) this.unpetrify();
      return;
    }
    // Held (hold & strike): it stays put, keeping its heading for when the
    // holder looks away.
    if (this.heldBy) { this.acc.mult(0); return; }
    this.vel.add(this.acc);
    this.vel.limit(this.maxSpeed);
    this.pos.add(p5.Vector.mult(this.vel, dt * 60));
    this.acc.mult(0);
    this.noiseTime += 0.003;

    if (this.pos.x - this.radius < 0) {
      this.pos.x = this.radius;
      this.vel.x *= -1;
    } else if (this.pos.x + this.radius > width) {
      this.pos.x = width - this.radius;
      this.vel.x *= -1;
    }
    if (this.pos.y - this.radius < 0) {
      this.pos.y = this.radius;
      this.vel.y *= -1;
    } else if (this.pos.y + this.radius > height) {
      this.pos.y = height - this.radius;
      this.vel.y *= -1;
    }
  }

  blobShapePoints(t) {
    const pts = [];
    const n = 10;
    for (let i = 0; i < n; i++) {
      const angle = (TWO_PI / n) * i;
      const r = this.radius * (0.82 + 0.18 * noise(this.noiseSeed + i * 10, t));
      pts.push(createVector(cos(angle) * r, sin(angle) * r));
    }
    return pts;
  }

  // Visible eyeball radius — this.radius stays the physics/hit-test size
  // (flocking, collision, dwell); the fur-hole in draw() is sized off this
  // instead, so the clearing matches what's actually sitting in it.
  eyeRadius() {
    return this.radius * 0.42;
  }

  // One frame of cooperative MEDUSA for this eye. `on` are the pointers
  // looking at it now; `heldOn` counts stalled ones still resting on it.
  lookTogether(on, heldOn, needed, dt) {
    if (this.petrified) { this.lookers = []; this.together = 0; return; }
    // Keep arrival order: the first in the list is the one who found it, and
    // the mark is drawn in their colour for as long as they stay.
    this.lookers = this.lookers.filter((id) => on.includes(id))
      .concat(on.filter((id) => !this.lookers.includes(id)));
    if (on.length >= needed) {
      this.together += dt;
      if (this.together >= DWELL_SECONDS) this.petrify({ id: this.lookers[0] }, this.lookers);
    } else if (on.length + heldOn < needed) {
      this.together = Math.max(0, this.together - dt * DWELL_DECAY);
    }
  }

  // One frame of hold & strike for this eye. `on` are the strikers looking at
  // it now, `stalledOn` counts stalled ones still resting on it; heldBy was
  // set just before. It builds only while it is held and struck at once, and
  // the holder is credited with the striker: one shared score.
  holdStrike(on, stalledOn, dt) {
    if (this.petrified) { this.lookers = []; this.together = 0; return; }
    this.lookers = this.lookers.filter((id) => on.includes(id))
      .concat(on.filter((id) => !this.lookers.includes(id)));
    if (on.length && this.heldBy) {
      this.together += dt;
      if (this.together >= DWELL_SECONDS) this.petrify({ id: this.lookers[0] }, [...this.lookers, this.heldBy]);
    } else if (!(stalledOn && this.heldBy)) {
      this.together = Math.max(0, this.together - dt * DWELL_DECAY);
    }
  }

  // What the cooperative mark shows, for either look: null when there is
  // nothing to mark. Look-together: who is on the eye, out of lookersNeeded.
  // Hold & strike: the strikers on it, then the holder once it is held, out
  // of two; a held eye nobody strikes yet gets only the holder's ring.
  coopMark() {
    if (this.petrified) return null;
    if (Rules.holdStrike) {
      if (!this.lookers.length) return this.heldBy ? { on: [this.heldBy], needed: 1 } : null;
      return { on: this.heldBy ? [...this.lookers, this.heldBy] : this.lookers, needed: 2 };
    }
    if (Rules.lookersNeeded > 1) return { on: this.lookers, needed: Rules.lookersNeeded };
    return null;
  }

  coopProgress() {
    return Rules.holdStrike || Rules.lookersNeeded > 1 ? this.together / DWELL_SECONDS : this.dwell.maxProgress();
  }

  petrify(ptr, together) {
    if (this.petrified) return;
    this.petrified = true;
    this.petrifiedElapsed = 0;
    this.vel.mult(0);
    // Who did it. Null in single player (and if a blob is petrified
    // programmatically); multiplayer reads this to keep score. In cooperative
    // MEDUSA it is the one who found the eye, and `together` lists everyone
    // whose look petrified it.
    this.petrifiedBy = ptr ? ptr.id : null;
    window.dispatchEvent(new CustomEvent("blob-petrified", {
      detail: {
        blobId: this.id,
        pointerId: this.petrifiedBy,
        pointerIds: together ? [...together] : (this.petrifiedBy ? [this.petrifiedBy] : []),
      },
    }));
    if (fur) fur.ruffle(this.pos.x, this.pos.y);

    // The line look cuts its own stone (games/medusa-line.js) when it draws
    // this one; the classic's masked photo would only be thrown away.
    if (lineLook()) return;

    const tex = random(stoneImages);
    const d = ceil(this.radius * 2.2);
    const pts = this.blobShapePoints(this.noiseTime);

    const g = createGraphics(d, d);
    g.clear();
    g.noStroke();
    g.fill(255);
    g.push();
    g.translate(d / 2, d / 2);
    traceBlobShape(pts, g);
    g.pop();

    const stoneCopy = randomlyRotatedSquare(squareCrop(tex, d));
    stoneCopy.mask(g.get(0, 0, d, d));

    this.stoneImg = stoneCopy;
    this.stoneSize = d;
  }

  unpetrify() {
    if (!this.petrified) return;
    this.petrified = false;
    this.petrifiedBy = null;
    this.stoneImg = null;
    this.vel = p5.Vector.random2D().mult(random(0.3, 0.8));
    this.dwell.reset();
    this.lookers = [];
    this.together = 0;
  }

  display(pointers) {
    if (lineLook()) {
      // The same state the classic shows below — the stare's progress, the
      // eye a player is locked on to, cooperative MEDUSA's mark — drawn as
      // lines instead.
      const mark = this.coopMark();
      MedusaLine.drawBlob(drawingContext, this, pointers, {
        prog: this.petrified ? 0 : this.coopProgress(),
        locked: this.petrified ? null : pointers.find((ptr) => focus.get(ptr.id) === this.id) || null,
        waiting: mark ? { ...mark, playerOf: Rules.playerOf, players: Rules.players } : null,
        textures: stoneImages,
        dt: deltaTime / 1000,
        height,
      });
      return;
    }
    push();
    translate(this.pos.x, this.pos.y);

    if (this.petrified && this.stoneImg) {
      imageMode(CENTER);
      image(this.stoneImg, 0, 0, this.stoneSize, this.stoneSize);
    } else {
      // A flat-filled shape with zero shading always reads as a cutout
      // pasted on top, no matter how tight the fur gets or how dark a halo
      // sits behind it — there's no actual light/form information, just
      // adjacency. Real fix: shade the body itself like a lit form (light
      // upper-left highlight -> shadowed lower-right, plus a dark rim
      // where it meets the fur), via a raw-canvas gradient fill on the
      // same organic silhouette instead of a flat color.
      const ctx = drawingContext;
      const bodyPts = this.blobShapePoints(this.noiseTime);

      const grd = ctx.createRadialGradient(
        -this.radius * 0.35, -this.radius * 0.4, this.radius * 0.1,
        0, 0, this.radius * 1.05
      );
      grd.addColorStop(0, "rgb(252,248,242)");
      grd.addColorStop(0.5, "rgb(214,206,196)");
      grd.addColorStop(1, "rgb(132,120,108)");
      ctx.fillStyle = grd;
      traceOrganicPathRaw(ctx, bodyPts);
      ctx.fill();

      // Dark ambient-occlusion rim right at the edge, where body meets fur.
      const rim = ctx.createRadialGradient(0, 0, this.radius * 0.68, 0, 0, this.radius);
      rim.addColorStop(0, "rgba(18,14,12,0)");
      rim.addColorStop(1, "rgba(18,14,12,0.5)");
      ctx.fillStyle = rim;
      traceOrganicPathRaw(ctx, bodyPts);
      ctx.fill();

      let nearest = null, nd = Infinity;
      for (const ptr of pointers) {
        const d = dist(ptr.x, ptr.y, this.pos.x, this.pos.y);
        if (d < nd) { nd = d; nearest = ptr; }
      }
      const eyeR = this.eyeRadius();
      stroke(20);
      strokeWeight(1.5);
      fill(255);
      ellipse(0, 0, eyeR * 2, eyeR * 2);

      let pupilOff = createVector(0, 0);
      if (nearest) {
        pupilOff = createVector(nearest.x - this.pos.x, nearest.y - this.pos.y);
        pupilOff.limit(eyeR * 0.45);
      }
      noStroke();
      fill(15);
      ellipse(pupilOff.x, pupilOff.y, eyeR * 0.9, eyeR * 0.9);

      // Eye shine — a small offset highlight, standard trick for making a
      // flat circle read as a wet/glossy sphere instead of a painted dot.
      fill(255, 255, 255, 235);
      ellipse(pupilOff.x - eyeR * 0.28, pupilOff.y - eyeR * 0.3, eyeR * 0.26, eyeR * 0.26);

      // Locked-on feedback. With assist active the gaze marker routinely
      // sits well outside the blob it has selected, so without an explicit
      // link the choice reads as arbitrary — or worse, as the tracker being
      // broken. Drawing the tether makes the arbiter's reasoning legible:
      // "this one, because it's the closest thing to where you're looking."
      const lockedPtr = pointers.find((ptr) => focus.get(ptr.id) === this.id);
      if (lockedPtr) {
        const lx = lockedPtr.x - this.pos.x;
        const ly = lockedPtr.y - this.pos.y;
        if (Math.hypot(lx, ly) > this.radius * 1.2) {
          push();
          stroke(255, 90, 90, 90);
          strokeWeight(1);
          // p5's push/pop doesn't track raw-context state, so the dash has
          // to be cleared by hand or every later stroke inherits it.
          drawingContext.setLineDash([4, 6]);
          line(lx, ly, 0, 0);
          drawingContext.setLineDash([]);
          pop();
        }
        noFill();
        stroke(255, 90, 90, 70);
        strokeWeight(1.5);
        circle(0, 0, this.radius * 2.7);
      }

      const mark = this.coopMark();
      if (mark) this.displayWaiting(mark.needed, mark.on);
      const prog = this.coopProgress();
      if (prog > 0.02) {
        noFill();
        stroke(255, 80, 80, 220);
        strokeWeight(3);
        arc(0, 0, this.radius * 2.3, this.radius * 2.3, -HALF_PI, -HALF_PI + TWO_PI * prog);
      }
    }
    pop();
  }

  // Cooperative MEDUSA's mark, drawn while anyone is on this eye. A ring with
  // one slot per player needed: the finder's slot in their colour, the slots
  // still missing dashed and empty. While it is waiting, a slow pulse in the
  // finder's colour — big enough to catch from the corner of the other
  // player's eye — and a label naming who it waits for. Once enough are on
  // it every slot is filled and the red dwell arc shows the stare completing.
  displayWaiting(needed, on = this.lookers) {
    if (!on.length) return;
    const who = on.map((id) => (Rules.playerOf && Rules.playerOf(id)) || null);
    const finder = (who[0] && who[0].color) || "#ffffff";
    const waiting = on.length < needed;
    const r = this.radius * 1.5;
    const ctx = drawingContext;
    ctx.save();
    ctx.lineCap = "round";

    if (waiting) {
      const k = 0.5 + 0.5 * Math.sin((millis() / 1000) * TWO_PI * 0.9);
      ctx.strokeStyle = finder;
      ctx.globalAlpha = 0.25 + 0.55 * k;
      ctx.lineWidth = 2 + 3 * k;
      ctx.beginPath(); ctx.arc(0, 0, r + 8 + 8 * k, 0, TWO_PI); ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.lineWidth = 3;
    for (let i = 0; i < needed; i++) {
      const a0 = -HALF_PI + (i * TWO_PI) / needed + 0.2;
      const a1 = -HALF_PI + ((i + 1) * TWO_PI) / needed - 0.2;
      const filled = i < on.length;
      ctx.strokeStyle = filled ? ((who[i] && who[i].color) || "#ffffff") : "rgba(255,255,255,.4)";
      ctx.setLineDash(filled ? [] : [4, 6]);
      ctx.beginPath(); ctx.arc(0, 0, r, a0, a1); ctx.stroke();
    }
    ctx.setLineDash([]);

    if (waiting) {
      // Name the missing player when that is unambiguous (two players, one
      // on it); with more players than needed, anyone can complete it.
      const missing = (Rules.players || []).filter((p) => !who.includes(p));
      const short = needed - on.length;
      const named = missing.length === short;
      const label = named ? `waiting for ${missing.map((p) => p.label).join(" + ")}`
                          : `waiting for ${short} more`;
      ctx.font = "600 13px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      // Below the eye, or above it when that would leave the screen.
      const gap = r + 30;
      const y = this.pos.y + gap + 12 < height ? gap : -gap;
      const w = ctx.measureText(label).width + 16;
      ctx.fillStyle = "rgba(8,9,14,.8)";
      ctx.fillRect(-w / 2, y - 11, w, 22);
      ctx.fillStyle = named && missing.length === 1 ? missing[0].color : "#e8e6e2";
      ctx.fillText(label, 0, y);
    }
    ctx.restore();
  }
}

function drawHUD(pointers) {
  if (!Show.hud) return;
  push();
  fill(255, 180);
  noStroke();
  textSize(12);
  textFont("monospace");
  let y = height - 14 * (pointers.length + 3) - 8;
  text("PETRIFEYE // real webcam gaze turns blobs to stone", 12, y); y += 16;
  text("f: fur  m: mouse  e: eye  t: train  s: settings  r: reset", 12, y); y += 16;
  const acc = measuredAccuracyPx == null ? "uncalibrated" : `±${measuredAccuracyPx.toFixed(0)}px`;
  text(`gaze error: ${acc}   assist: ${GAZE_ASSIST_RADIUS.toFixed(0)}px`, 12, y); y += 16;
  for (const p of pointers) {
    const locked = focus.get(p.id);
    text(`${p.id}: ${p.x.toFixed(0)}, ${p.y.toFixed(0)}${locked ? "  -> " + locked : ""}`, 12, y);
    y += 14;
  }
  pop();
}

// Wires the min/max eye size and dwell-duration sliders (index.html) to the
// live sketch state. Resizing remaps each blob's radius proportionally
// within the new range (rather than re-randomizing) so blobs don't jump
// around while a slider is being dragged.
function initTuningPanel() {
  const minSlider = document.getElementById("slider-min-radius");
  const maxSlider = document.getElementById("slider-max-radius");
  const dwellSlider = document.getElementById("slider-dwell");
  const assistSlider = document.getElementById("slider-assist");
  const furToggle = document.getElementById("toggle-fur");
  const minLabel = document.getElementById("tv-min");
  const maxLabel = document.getElementById("tv-max");
  const dwellLabel = document.getElementById("tv-dwell");
  const assistLabel = document.getElementById("tv-assist");

  // The panel is optional chrome, not part of the piece. A page that embeds
  // this sketch without the tuning markup used to die here on a null
  // addEventListener — inside setup(), so the whole sketch never started and
  // the page rendered as an unexplained black screen. Absent panel, absent
  // controls, everything else runs.
  if (!minSlider || !maxSlider || !dwellSlider || !assistSlider || !furToggle) return;

  // Reflect the real state before wiring the handler. The checkbox was never
  // initialised from furEnabled, so the panel could sit unticked while the
  // fur was drawing (or the reverse) — and then the first click "toggled" it
  // to the value it already had, appearing to do nothing.
  furToggle.checked = furEnabled;
  furToggle.addEventListener("change", () => setFurEnabled(furToggle.checked));

  // Same treatment for auto-calibration: reflect the real state first, then
  // wire the handler, or the first click "toggles" it to the value it already
  // had and appears to do nothing.
  const calToggle = document.getElementById("toggle-autocal");
  if (calToggle && window.GazeAutoCalibrate) {
    calToggle.checked = GazeAutoCalibrate.isEnabled();
    calToggle.addEventListener("change", () => setAutoCalibrate(calToggle.checked));
  }

  function remapRadii(oldMin, oldMax, newMin, newMax) {
    for (const b of blobs) {
      const t = oldMax > oldMin ? constrain((b.radius - oldMin) / (oldMax - oldMin), 0, 1) : 0.5;
      b.radius = lerp(newMin, newMax, t);
    }
  }

  minSlider.addEventListener("input", () => {
    // Both bounds have to be captured before either gets mutated below —
    // when dragging min forces max to bump up too (keeping a 4px gap),
    // MAX_RADIUS is already the NEW value by the time remapRadii ran
    // previously, so "old max" and "new max" were the same (mutated)
    // number. That collapsed the computed range to ~nothing, compressing
    // every blob's radius into a tiny band — looked like "all eyes are
    // the same size" even though the underlying random-range logic was
    // fine.
    const oldMin = MIN_RADIUS;
    const oldMax = MAX_RADIUS;
    let next = Number(minSlider.value);
    if (next > MAX_RADIUS - 4) {
      MAX_RADIUS = next + 4;
      maxSlider.value = MAX_RADIUS;
      maxLabel.textContent = `${MAX_RADIUS}px`;
    }
    MIN_RADIUS = next;
    minLabel.textContent = `${MIN_RADIUS}px`;
    remapRadii(oldMin, oldMax, MIN_RADIUS, MAX_RADIUS);
  });

  maxSlider.addEventListener("input", () => {
    const oldMin = MIN_RADIUS;
    const oldMax = MAX_RADIUS;
    let next = Number(maxSlider.value);
    if (next < MIN_RADIUS + 4) {
      MIN_RADIUS = next - 4;
      minSlider.value = MIN_RADIUS;
      minLabel.textContent = `${MIN_RADIUS}px`;
    }
    MAX_RADIUS = next;
    maxLabel.textContent = `${MAX_RADIUS}px`;
    remapRadii(oldMin, oldMax, MIN_RADIUS, MAX_RADIUS);
  });

  dwellSlider.addEventListener("input", () => {
    DWELL_SECONDS = Number(dwellSlider.value);
    dwellLabel.textContent = `${DWELL_SECONDS.toFixed(1)}s`;
    for (const b of blobs) b.dwell.thresholdSec = DWELL_SECONDS;
  });

  assistSlider.addEventListener("input", () => {
    GAZE_ASSIST_RADIUS = Number(assistSlider.value);
    assistLabel.textContent = `${GAZE_ASSIST_RADIUS}px`;
  });

  // Hold & strike's reach. Optional: only the multiplayer page has it.
  const holdSlider = document.getElementById("slider-hold");
  const holdLabel = document.getElementById("tv-hold");
  if (holdSlider && holdLabel) {
    holdSlider.value = String(HOLD_RADIUS);
    holdLabel.textContent = `${HOLD_RADIUS}px`;
    holdSlider.addEventListener("input", () => {
      HOLD_RADIUS = Number(holdSlider.value);
      holdLabel.textContent = `${HOLD_RADIUS}px`;
    });
  }

  // Show what is actually in effect, rather than whatever number the markup
  // happens to carry. These sliders were only ever written by their own input
  // handlers, so the `value="46"` in three separate HTML files and the
  // defaults at the top of this file were independent copies that agreed by
  // luck — change one and the panel quietly describes a game you are not
  // playing. The defaults here are now the single source of truth.
  minSlider.value = String(MIN_RADIUS);
  minLabel.textContent = `${MIN_RADIUS}px`;
  maxSlider.value = String(MAX_RADIUS);
  maxLabel.textContent = `${MAX_RADIUS}px`;
  dwellSlider.value = String(DWELL_SECONDS);
  dwellLabel.textContent = `${DWELL_SECONDS.toFixed(1)}s`;
}

// Pushes a programmatic assist change (from a finished calibration) back
// into the panel, so the slider never disagrees with what's actually in
// effect.
function syncAssistSlider() {
  const slider = document.getElementById("slider-assist");
  const label = document.getElementById("tv-assist");
  if (slider) slider.value = String(Math.round(GAZE_ASSIST_RADIUS));
  if (label) label.textContent = `${Math.round(GAZE_ASSIST_RADIUS)}px`;
}
