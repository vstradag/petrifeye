// Numerical pieces for the adaptive-difficulty estimator (shared/adaptive/
// estimator.js). Pure functions, no DOM: loaded by the page as
// window.AdaptiveStats and by the Node tests through require().
//
// THE MODEL THESE SERVE (docs: shared/adaptive/README.md)
//
// Everything is measured on ONE clock, the player's LOCKED time: seconds in
// which fresh gaze samples arrived and the arbiter held one live eye for that
// player. On that clock:
//
//   h  terminal-break hazard: breaks that end an attempt in failure, per
//      locked second. Posterior Gamma(aH, bH), shape/rate.
//   λ  recovered-break rate: breaks the player came back from, per locked
//      second. Posterior Gamma(aL, bL).
//   m  mean length of a recovered break, in seconds. 1/m ~ Gamma(c, d).
//   r = λ·m   seconds spent off the eye per locked second (recovered breaks)
//   v = 1 − δ·r   net dwell progress per locked second (δ = the game's drain
//                 rate, 1.5). v ≤ 1 always; v ≤ 0 means progress never builds.
//
// Completing dwell D needs D / v locked seconds, so with a constant hazard
//
//   p̂(D) = exp(−h·D / v)   for v > 0,      p̂(D) = 0   for v ≤ 0.
//
// h and (λ, m) are estimated from disjoint events over the same exposure, so
// their posteriors are independent given the data. The uncertainty of BOTH is
// carried into every probability by integrating over v: r is a scaled
// beta-prime variable, since λ·m = (d/bL)·(G1/G2) with G1 ~ Gamma(aL),
// G2 ~ Gamma(c), and G1/(G1+G2) ~ Beta(aL, c).
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.AdaptiveStats = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ------------------------------------------------------ special functions
  const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];

  function logGamma(x) {
    if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
    x -= 1;
    let a = LANCZOS[0];
    const t = x + 7.5;
    for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }

  const FPMIN = 1e-300;
  const EPS = 1e-14;
  const MAX_IT = 1000;

  // Regularised lower incomplete gamma P(a, x) by its series; valid for x < a+1.
  function gammaSeries(a, x) {
    let ap = a, sum = 1 / a, del = sum;
    for (let n = 0; n < MAX_IT; n++) {
      ap += 1; del *= x / ap; sum += del;
      if (Math.abs(del) < Math.abs(sum) * EPS) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }

  // Regularised upper incomplete gamma Q(a, x) by its continued fraction
  // (modified Lentz); valid for x ≥ a+1.
  function gammaCF(a, x) {
    let b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (let i = 1; i < MAX_IT; i++) {
      const an = -i * (i - a);
      b += 2;
      d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  }

  function gammaP(a, x) {
    if (!(x > 0)) return 0;
    if (x === Infinity) return 1;
    return x < a + 1 ? Math.min(1, gammaSeries(a, x)) : Math.max(0, 1 - gammaCF(a, x));
  }

  function gammaQ(a, x) {
    if (!(x > 0)) return 1;
    if (x === Infinity) return 0;
    return x < a + 1 ? Math.max(0, 1 - gammaSeries(a, x)) : Math.min(1, gammaCF(a, x));
  }

  function betaCF(a, b, x) {
    const qab = a + b, qap = a + 1, qam = a - 1;
    let c = 1, d = 1 - (qab * x) / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= MAX_IT; m++) {
      const m2 = 2 * m;
      let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }

  // Regularised incomplete beta I_x(a, b).
  function betaI(a, b, x) {
    if (!(x > 0)) return 0;
    if (x >= 1) return 1;
    const lbt = logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
    const bt = Math.exp(lbt);
    if (x < (a + 1) / (a + b + 2)) return Math.min(1, (bt * betaCF(a, b, x)) / a);
    return Math.max(0, 1 - (bt * betaCF(b, a, 1 - x)) / b);
  }

  // Inverse of a monotone increasing CDF on [lo, hi] by bisection. Bisection
  // rather than Newton: slower, but it cannot leave the bracket, and the
  // estimator calls it a few hundred times a second at most.
  function invert(cdf, p, lo, hi, iters = 60) {
    for (let i = 0; i < iters; i++) {
      const mid = 0.5 * (lo + hi);
      if (cdf(mid) < p) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  // Quantile of Gamma(shape a, rate b).
  function gammaQuantile(a, b, p) {
    if (p <= 0) return 0;
    let hi = (a + 10 * Math.sqrt(a) + 10) / b;
    while (gammaP(a, b * hi) < p) hi *= 2;
    return invert((x) => gammaP(a, b * x), p, 0, hi);
  }

  // ---------------------------------------------------- the progress rate v
  // CDF of r = λ·m, with λ ~ Gamma(aL, rate bL) and 1/m ~ Gamma(c, rate d).
  function rCdf(y, aL, bL, c, d) {
    if (!(y > 0)) return 0;
    const z = (y * bL) / (d + y * bL);
    return betaI(aL, c, z);
  }

  // The posterior of v as N equal-probability nodes, plus the probability that
  // v ≤ 0 (r ≥ 1/δ) held separately: p̂ is exactly 0 there, a discontinuity a
  // quadrature rule would smear. Nodes are the midpoints of N equal slices of
  // the truncated distribution of r on [0, 1/δ), mapped to v = 1 − δ·r.
  function progressGrid({ aL, bL, c, d }, delta, n = 48) {
    const rMax = 1 / delta;
    const zMax = (rMax * bL) / (d + rMax * bL);
    const fMax = betaI(aL, c, zMax);           // P(v > 0)
    const nodes = new Array(n);
    for (let i = 0; i < n; i++) {
      const u = (fMax * (i + 0.5)) / n;
      const z = invert((zz) => betaI(aL, c, zz), u, 0, zMax, 50);
      const r = (z * d) / ((1 - z) * bL);
      nodes[i] = 1 - delta * r;
    }
    return { pNonPositive: 1 - fMax, weight: fMax / n, nodes };
  }

  // Quantile q of v (v = 1 − δ·r is decreasing in r, so it is the (1−q)
  // quantile of r). May be negative: that is the honest answer when the data
  // say progress does not build.
  function vQuantile({ aL, bL, c, d }, delta, q) {
    const p = 1 - q;
    let hi = (d / bL) * 4;
    while (rCdf(hi, aL, bL, c, d) < p && hi < 1e6) hi *= 2;
    const r = invert((y) => rCdf(y, aL, bL, c, d), p, 0, hi);
    return 1 - delta * r;
  }

  // ------------------------------------------------- predicted success p̂(D)
  // P(p̂(D) < p), with h ~ Gamma(aH, bH) and v from its grid:
  //   v ≤ 0                      → p̂ = 0 < p
  //   v > 0:  p̂ < p  ⇔  h > −ln(p)·v / D
  function probBelow(h, grid, D, p) {
    const k = -Math.log(p) / D;
    let s = 0;
    for (const v of grid.nodes) s += gammaQ(h.a, h.b * k * v);
    return grid.pNonPositive + grid.weight * s;
  }

  // P(p̂(D) > p). Complement of probBelow (the boundary has probability 0).
  function probAbove(h, grid, D, p) {
    const k = -Math.log(p) / D;
    let s = 0;
    for (const v of grid.nodes) s += gammaP(h.a, h.b * k * v);
    return grid.weight * s;
  }

  // Posterior mean of p̂(D): E[exp(−s·h)] = (b/(b+s))^a for h ~ Gamma(a, b),
  // averaged over v; v ≤ 0 contributes 0.
  function meanSuccess(h, grid, D) {
    let s = 0;
    for (const v of grid.nodes) s += Math.pow(h.b / (h.b + D / v), h.a);
    return grid.weight * s;
  }

  // The same three quantities with v treated as KNOWN (a plug-in value). Kept
  // only so the tests can show what ignoring v's uncertainty does.
  function pointGrid(v) {
    return v > 0 ? { pNonPositive: 0, weight: 1, nodes: [v] } : { pNonPositive: 1, weight: 0, nodes: [] };
  }

  return {
    logGamma, gammaP, gammaQ, betaI, invert, gammaQuantile,
    rCdf, progressGrid, vQuantile, pointGrid,
    probBelow, probAbove, meanSuccess,
  };
});
