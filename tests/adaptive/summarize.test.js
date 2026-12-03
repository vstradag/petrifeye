// The offline summariser reads what the page saves, and counts each round once.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { run, path: segs } = require("./sim.js");
const { collect, summarise, print } = require("../../shared/adaptive/summarize.js");

const A = { id: "A", x: 500, y: 400 };
const B = { id: "B", x: 1100, y: 400 };
const FAR = { x: 500, y: 900 };

test("summarises a saved log; a round in two files counts once", () => {
  const r = run({ durMs: 9000, mode: "coop", eyes: [A, B], players: [{ key: "p1", path: segs([
    { until: 1500, at: A }, { until: 2500, at: FAR }, { until: 3100, at: B }, { until: 4500, at: FAR }, { until: 9e9, at: A }]) }] });
  r.est.newRound(9001, "end");
  const round = r.est.rounds()[0];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adaptive-sum-"));
  const body = JSON.stringify({ estimator: "test", rounds: [round] });
  fs.mkdirSync(path.join(dir, "01-round"));
  fs.mkdirSync(path.join(dir, "02-round"));
  fs.writeFileSync(path.join(dir, "01-round", "adaptive-shadow.json"), body);
  fs.writeFileSync(path.join(dir, "02-round", "adaptive-shadow.json"), body);

  const rounds = collect([dir]);
  assert.equal(rounds.length, 1);
  const [s] = summarise(rounds);
  const p = s.players.find((x) => x.k === "p1");
  const att = round.events.filter((e) => e.type === "attempt" && e.k === "p1" && e.countable);
  assert.equal(p.attempts.success + p.attempts.fail, att.length);
  assert.equal(p.attempts.fail, 1, "the 0.6 s look at B, then away");
  assert.equal(p.wouldBe.applied, false);
  const text = print([s]);
  assert.match(text, /availability/);
  assert.match(text, /accuracy\*/);
  fs.rmSync(dir, { recursive: true, force: true });
});
