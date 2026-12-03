// node --test tests/adaptive/
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../../shared/adaptive/stats.js");

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ""} ${a} vs ${b} (±${tol})`);
const choose = (n, k) => { let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return r; };

test("incomplete gamma matches closed forms for integer shapes", () => {
  for (const [a, x] of [[1, 0.3], [1, 5], [2, 1.7], [3, 2.5], [5, 10], [7, 3]]) {
    let s = 0, term = 1;
    for (let k = 0; k < a; k++) { if (k) term *= x / k; s += term; }
    const P = 1 - Math.exp(-x) * s;
    close(S.gammaP(a, x), P, 1e-12, `P(${a},${x})`);
    close(S.gammaQ(a, x), 1 - P, 1e-12, `Q(${a},${x})`);
  }
  assert.equal(S.gammaP(2, 0), 0);
  assert.equal(S.gammaQ(2, 0), 1);
  assert.equal(S.gammaP(2, Infinity), 1);
});

test("incomplete beta matches the binomial sum and its identities", () => {
  for (const [a, b, x] of [[1, 1, 0.37], [2, 3, 0.4], [4, 2, 0.81], [6, 9, 0.2], [3, 3, 0.5]]) {
    const n = a + b - 1;
    let s = 0;
    for (let j = a; j <= n; j++) s += choose(n, j) * x ** j * (1 - x) ** (n - j);
    close(S.betaI(a, b, x), s, 1e-12, `I(${a},${b},${x})`);
    close(S.betaI(a, b, x), 1 - S.betaI(b, a, 1 - x), 1e-12, "symmetry");
  }
  close(S.betaI(2.5, 1, 0.3), 0.3 ** 2.5, 1e-12);
});

test("gamma quantile inverts the CDF", () => {
  close(S.gammaQuantile(1, 4, 0.5), Math.log(2) / 4, 1e-10);
  for (const [a, b, p] of [[1, 4, 0.1], [3.5, 10, 0.9], [20, 50, 0.5]]) {
    close(S.gammaP(a, b * S.gammaQuantile(a, b, p)), p, 1e-9);
  }
});

const PRIOR_V = { aL: 1, bL: 2, c: 2, d: 0.27 };

test("progress grid: weights and the v ≤ 0 mass add up to one; nodes lie in (0, 1]", () => {
  const g = S.progressGrid(PRIOR_V, 1.5, 48);
  close(g.pNonPositive + g.weight * g.nodes.length, 1, 1e-12);
  for (const v of g.nodes) assert.ok(v > 0 && v <= 1, `node ${v}`);
  // v ≤ 0 ⇔ r ≥ 1/δ, checked against the CDF directly.
  close(g.pNonPositive, 1 - S.rCdf(1 / 1.5, 1, 2, 2, 0.27), 1e-12);
});

test("v ≤ 0 is handled explicitly: p̂ = 0 there, never NaN (correction 4)", () => {
  // Data saying breaks take most of each locked second: r ≈ 0.9 > 1/δ.
  const v = { aL: 1 + 300, bL: 2 + 100, c: 2 + 300, d: 0.27 + 90 };
  const g = S.progressGrid(v, 1.5, 48);
  assert.ok(g.pNonPositive > 0.99, `pNonPositive ${g.pNonPositive}`);
  const h = { a: 2, b: 50 };
  const below = S.probBelow(h, g, 1.0, 0.6), above = S.probAbove(h, g, 1.0, 0.85), mean = S.meanSuccess(h, g, 1.0);
  for (const x of [below, above, mean]) assert.ok(Number.isFinite(x));
  assert.ok(below > 0.99 && above < 0.01 && mean < 0.01);
  // The plug-in grid for a known non-positive v gives exactly 0 success.
  assert.equal(S.meanSuccess(h, S.pointGrid(-0.2), 1.0), 0);
  assert.equal(S.probBelow(h, S.pointGrid(0), 1.0, 0.6), 1);
});

test("probBelow and probAbove are complements, and move the right way with D", () => {
  const g = S.progressGrid(PRIOR_V, 1.5, 48);
  const h = { a: 3, b: 12 };
  for (const D of [0.6, 0.8, 1.0]) close(S.probBelow(h, g, D, 0.7) + S.probAbove(h, g, D, 0.7), 1, 1e-9);
  assert.ok(S.probBelow(h, g, 1.0, 0.6) > S.probBelow(h, g, 0.6, 0.6), "a longer dwell is more likely to fall short");
  assert.ok(S.meanSuccess(h, g, 0.6) > S.meanSuccess(h, g, 1.0));
});

test("uncertainty in v is carried, not plugged in (correction 7)", () => {
  // Little data on breaks: v is uncertain. Same h. With v plugged in at its
  // posterior mean, the probability of falling short is understated.
  const vPost = { aL: 1 + 2, bL: 2 + 4, c: 2 + 2, d: 0.27 + 0.9 };
  const g = S.progressGrid(vPost, 1.5, 64);
  const vMean = g.nodes.reduce((s, x) => s + x, 0) * g.weight;   // E[v; v > 0]·P(v > 0) (≈ E[v])
  const h = { a: 1 + 1, b: 4 + 4 };
  const withV = S.probBelow(h, g, 1.0, 0.6);
  const plugIn = S.probBelow(h, S.pointGrid(vMean / (1 - g.pNonPositive)), 1.0, 0.6);
  assert.ok(withV > plugIn, `with v uncertainty ${withV} vs plug-in ${plugIn}`);
  // With a great deal of data the two agree.
  const big = { aL: 1 + 2000, bL: 2 + 4000, c: 2 + 2000, d: 0.27 + 900 };
  const gb = S.progressGrid(big, 1.5, 64);
  const vb = 1 - 1.5 * (2001 / 4002) * (900.27 / 2001);
  close(S.probBelow(h, gb, 1.0, 0.6), S.probBelow(h, S.pointGrid(vb), 1.0, 0.6), 0.01);
});

test("time scales agree: p̂ uses h and v per LOCKED second (correction 3)", () => {
  // With v = 1 (no recovered breaks) and a known h, p̂(D) is exactly exp(−h·D).
  const h = { a: 1e6, b: 1e6 / 0.3 };              // h ≈ 0.3 per locked second, certain
  close(S.meanSuccess(h, S.pointGrid(1), 1.0), Math.exp(-0.3), 1e-4);
  // With v = 0.5, completing D = 1.0 takes 2 locked seconds: exp(−0.3·2).
  close(S.meanSuccess(h, S.pointGrid(0.5), 1.0), Math.exp(-0.6), 1e-4);
});
