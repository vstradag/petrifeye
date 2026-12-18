// An experience's start-up question can depend on an earlier answer:
// MEDUSA's game-mode question is asked for the Classic and Line looks, not
// for MIT, whose rooms pick solo or team play by who is looking.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function ask(search, questions) {
  const ctx = {
    console, URLSearchParams,
    location: { search, pathname: "/games/medusa-analysis.html" },
    localStorage: { getItem: () => null, setItem() {} },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    dispatchEvent: () => true,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const f = "shared/gaze/session-setup.js";
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../..", f), "utf8"), ctx, { filename: f });
  return ctx.SessionSetup.ask({ app: "medusa", questions });
}

const LOOK = { key: "look", options: [{ value: "classic" }, { value: "line" }, { value: "mit" }] };
const MODE = { key: "mode", when: (a) => a.look !== "mit",
               options: [{ value: "compete" }, { value: "coop" }, { value: "hold" }] };

test("MIT skips the mode question", async () => {
  const c = await ask("?sim&look=mit", [LOOK, MODE]);
  assert.equal(c.look, "mit");
  assert.equal("mode" in c, false);
});

test("the other looks still ask it", async () => {
  const c = await ask("?sim&look=line&mode=hold", [LOOK, MODE]);
  assert.equal(c.look, "line");
  assert.equal(c.mode, "hold");
});
