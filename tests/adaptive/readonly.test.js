// The shadow mode must not be able to change the game. These checks read the
// source: the estimator has no access to the page at all, and the page hook
// never assigns game state or calls anything that would.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..", "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8")
  // comments say what is NOT done; only code counts
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

test("the estimator and its statistics never touch the page", () => {
  for (const f of ["shared/adaptive/estimator.js", "shared/adaptive/stats.js"]) {
    const src = read(f);
    for (const g of ["window.", "document.", "Tracking", "GazeAggregator", "blobs", "focus.get", "DWELL_SECONDS", "localStorage"]) {
      assert.ok(!src.includes(g), `${f} mentions ${g}`);
    }
  }
});

test("the page hook assigns no game state", () => {
  const src = read("games/medusa-adaptive.js");
  const globals = ["DWELL_SECONDS", "DWELL_DECAY", "GAZE_ASSIST_RADIUS", "HOLD_RADIUS", "MIN_RADIUS", "MAX_RADIUS",
    "focus", "blobs", "scores", "teamScore", "started", "gameMode", "coop", "simMode", "attention", "furEnabled"];
  for (const g of globals) {
    const re = new RegExp(`(^|[^.\\w])${g}\\s*(=(?!=)|\\+=|-=|\\+\\+|--)`);
    assert.ok(!re.test(src), `assigns ${g}`);
  }
  const props = ["thresholdSec", "decayPerSec", "captureRadius", "switchMargin", "releaseFactor", "radius", "petrified",
    "heldBy", "together", "lookers", "pos", "vel", "lookersNeeded", "holdStrike", "pointerMarker"];
  for (const p of props) {
    const re = new RegExp(`\\.${p}\\s*(=(?!=)|\\+=|-=|\\+\\+|--)`);
    assert.ok(!re.test(src), `writes .${p}`);
  }
});

test("the page hook calls nothing that changes play", () => {
  const src = read("games/medusa-adaptive.js");
  const calls = ["petrify", "unpetrify", "Tracking.update", "resolve", "magnetize", "observe", "setExternalPointers",
    "releaseExternal", "releaseHeld", "setPublishing", "setSource", "setMarkerSize", "setSurfaceSource", "useProfile",
    "toggleSimSecondPointer", "newPart", "GazeAutoCalibrate.setEnabled", "GazeAssist.setEnabled", "GazeAutoCalibrate.reset",
    "GazeAssist.reset", "DataCollection.begin", "DataCollection.calibrate"];
  for (const c of calls) {
    const re = new RegExp(`(\\.|\\b)${c.replace(".", "\\.")}\\s*\\(`);
    assert.ok(!re.test(src), `calls ${c}(`);
  }
});

test("there is no active mode: ?adapt=on falls back to shadow", () => {
  const src = read("games/medusa-adaptive.js");
  assert.ok(/requested === "shadow" \|\| ACTIVE_REQUESTED/.test(src));
  assert.ok(!/apply(Dwell|Tolerance)|setDwell|setTolerance/.test(src));
});
