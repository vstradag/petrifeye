#!/usr/bin/env node
// Summarises MEDUSA adaptive-difficulty SHADOW logs, for evaluating the Neon
// sessions before anything is ever switched on.
//
//   node shared/adaptive/summarize.js <file or folder> [...] [--json]
//
// Takes the settings panel's download (medusa-adaptive-shadow-*.json), a saved
// adaptive-shadow.json, or a folder: every adaptive-shadow.json under it, e.g.
// ~/petrifeye-recordings/medusa/<session>. A round found twice (the same
// round in two files) is counted once.
//
// Per round and player it prints the four quantities kept apart (availability,
// accuracy proxy, precision, proficiency), the attempts and breaks, the model,
// what the would-be controller would have done, and the "does 5–10 s predict
// the round" check: the estimate at 5 s and 10 s of available time against the
// success rate of the attempts resolved after it.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

function findLogs(p, out = []) {
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(p).sort()) {
      const q = path.join(p, name);
      const s = fs.statSync(q);
      if (s.isDirectory()) findLogs(q, out);
      else if (name === "adaptive-shadow.json" || /^medusa-adaptive-shadow-.*\.json$/.test(name)) out.push(q);
    }
  } else out.push(p);
  return out;
}

// A file holds { rounds: [...] }; an early-format file held one round.
function roundsOf(file) {
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  const rs = Array.isArray(j.rounds) ? j.rounds : j.header ? [j] : [];
  return rs.map((r) => ({ ...r, file }));
}

function collect(paths) {
  const byId = new Map();
  for (const p of paths) {
    for (const f of findLogs(p)) {
      for (const r of roundsOf(f)) {
        const id = `${r.header.startedAt}#${r.header.round}`;
        const prev = byId.get(id);
        if (!prev || r.events.length > prev.events.length) byId.set(id, r);   // the most complete copy
      }
    }
  }
  return [...byId.values()].sort((a, b) => String(a.header.startedAt).localeCompare(String(b.header.startedAt)));
}

const fmt = (x, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
const pct = (x) => (x == null || !Number.isFinite(x) ? "–" : `${Math.round(x * 100)}%`);

function summarisePlayer(r, k) {
  const ev = r.events.filter((e) => e.k === k);
  const snaps = r.snapshots.filter((s) => s.k === k);
  const last = snaps[snaps.length - 1] || null;
  const attempts = ev.filter((e) => e.type === "attempt");
  const countable = attempts.filter((a) => a.countable);
  const S = countable.filter((a) => a.outcome === "success").length;
  const Fn = countable.filter((a) => a.outcome === "fail").length;
  const failsBy = {};
  for (const a of countable) if (a.outcome === "fail") failsBy[a.cls] = (failsBy[a.cls] || 0) + 1;
  const outcomes = {};
  for (const a of attempts) {
    const o = a.countable ? a.outcome : a.outcome === "success" || a.outcome === "fail" ? "censored" : a.outcome;
    outcomes[o] = (outcomes[o] || 0) + 1;
  }
  const gaps = ev.filter((e) => e.type === "gap");
  const gapBy = {};
  for (const g of gaps) {
    const c = gapBy[g.cause] || (gapBy[g.cause] = { n: 0, ms: 0, censoring: 0 });
    c.n += 1; c.ms += g.dur; if (g.censoring) c.censoring += 1;
  }
  const changes = ev.filter((e) => e.type === "would-change");
  const suppressed = {};
  for (const s of snaps) if (s.decision && s.decision.suppressed) suppressed[s.decision.suppressed] = (suppressed[s.decision.suppressed] || 0) + 1;

  // Early prediction: the estimate when 5 s and 10 s of available time had
  // passed, against the success rate of the attempts resolved after it.
  const early = [5, 10].map((sec) => {
    const s = snaps.find((x) => x.availSec >= sec);
    if (!s) return { at: sec, p: null, later: null, n: 0 };
    const after = countable.filter((a) => a.t > s.t);
    const n = after.length;
    return { at: sec, p: s.p.now, later: n ? after.filter((a) => a.outcome === "success").length / n : null, n };
  });

  return {
    k,
    availSec: last ? last.availSec : 0,
    availability: last && {
      coverage: last.avail.cov, hz: last.avail.hz, frozenFresh: last.avail.frozenFresh, held: last.avail.held,
      still: last.avail.still, fixating: last.avail.fix, repeatsIgnored: last.avail.repeats,
      alerts: ev.filter((e) => e.type === "alert").map((e) => e.cause),
      gaps: gapBy,
    },
    precision: last && { rms: last.prec.rms, n: last.prec.n },
    accuracyProxy: last && {
      e50: last.acc.e50, e90: last.acc.e90, units: last.acc.units, nearEdge: last.acc.trunc,
      offset: last.acc.off, wouldTolerance: last.acc.tol, homing: last.acc.homing, search: last.acc.search,
    },
    attempts: { outcomes, success: S, fail: Fn, failsBy, rate: S + Fn ? S / (S + Fn) : null },
    breaks: last && last.brk,
    model: last && {
      lockedSec: last.model.L,
      h: last.model.skill.hMean, h10: last.model.skill.h10, h90: last.model.skill.h90,
      v: last.model.skill.vMean, v10: last.model.skill.v10, v90: last.model.skill.v90, pNonPos: last.model.skill.pNonPos,
      hAll: last.model.all.hMean, vAll: last.model.all.vMean,
      pSkill: last.p.skill, pAll: last.p.all, ladder: last.p.ladder, pNow: last.p.now, dwell: last.p.dwell,
    },
    wouldBe: {
      changes: changes.map((c) => ({ t: c.t, action: c.action, from: c.from, to: c.to, triggers: c.triggers })),
      suppressed,
      finalRung: last ? last.decision.after : null,
      applied: changes.some((c) => c.applied) ? "YES — this must never happen in shadow mode" : false,
    },
    early,
    waitingOnCompletedSec: last && last.diag ? last.diag.waitDoneSec : null,
  };
}

function summarise(rounds) {
  return rounds.map((r) => ({
    file: r.file,
    startedAt: r.header.startedAt,
    round: r.header.round,
    estimator: r.header.estimator,
    game: r.header.game,
    dropped: r.dropped,
    players: r.header.players.map((p) => summarisePlayer(r, p.key)),
  }));
}

function print(sum) {
  const lines = [];
  for (const r of sum) {
    lines.push(`\n=== round ${r.round} · ${r.startedAt} · ${r.game ? `${r.game.mode}, dwell ${r.game.dwell} s` : ""} · ${r.estimator}`);
    lines.push(`    ${r.file}`);
    if (r.dropped && (r.dropped.events || r.dropped.snapshots)) lines.push(`    log full: ${r.dropped.events} events, ${r.dropped.snapshots} snapshots dropped`);
    for (const p of r.players) {
      lines.push(`  ${p.k} · ${fmt(p.availSec, 1)} s available`);
      if (!p.availability) { lines.push("    no data"); continue; }
      const A = p.availability;
      const gaps = Object.entries(A.gaps).map(([c, g]) => `${c} ×${g.n} (${fmt(g.ms / 1000, 1)} s, ${g.censoring} censoring)`).join("; ");
      lines.push(`    availability  data ${pct(A.coverage)} · ${fmt(A.hz, 0)} Hz · fresh-but-frozen ${pct(A.frozenFresh)} · held ${pct(A.held)}${A.alerts.length ? ` · ALERTS: ${A.alerts.join(", ")}` : ""}`);
      if (gaps) lines.push(`                  gaps: ${gaps}`);
      lines.push(`    behaviour     still ${pct(A.still)} · fixating ${pct(A.fixating)}  (not availability)`);
      lines.push(`    precision     RMS sample-to-sample ${fmt(p.precision.rms, 1)} px (n ${p.precision.n})`);
      const Q = p.accuracyProxy;
      lines.push(`    accuracy*     e50 ${fmt(Q.e50, 0)} · e90 ${fmt(Q.e90, 0)} px over ${Q.units} lock episodes · ${pct(Q.nearEdge)} near the edge · offset ${fmt(Q.offset, 0)} px · would-be tolerance ${Q.wouldTolerance} px   (*proxy)`);
      const T = p.attempts;
      lines.push(`    attempts      ${Object.entries(T.outcomes).map(([o, n]) => `${o} ${n}`).join(" · ")} · success rate ${pct(T.rate)} (${T.success}/${T.success + T.fail})${Object.keys(T.failsBy).length ? ` · fails by ${Object.entries(T.failsBy).map(([c, n]) => `${c} ${n}`).join(", ")}` : ""}`);
      if (p.breaks) lines.push(`    breaks        recovered ${JSON.stringify(p.breaks.rec)} · terminal ${JSON.stringify(p.breaks.term)}`);
      const M = p.model;
      lines.push(`    model         ${fmt(M.lockedSec, 1)} s locked · h ${fmt(M.h)}/s [${fmt(M.h10)}, ${fmt(M.h90)}] · v ${fmt(M.v)} [${fmt(M.v10)}, ${fmt(M.v90)}]${M.pNonPos > 0.001 ? ` · P(v≤0) ${fmt(M.pNonPos, 3)}` : ""}`);
      lines.push(`                  p̂ (skill) ${M.ladder.map((D, i) => `${D}s ${fmt(M.pSkill[i])}`).join("  ")} · all causes at ${M.dwell} s: ${fmt(M.pNow)}`);
      for (const e of p.early) {
        lines.push(`    at ${String(e.at).padStart(2)} s       p̂ ${fmt(e.p)} vs ${pct(e.later)} of the ${e.n} attempts resolved after`);
      }
      const W = p.wouldBe;
      lines.push(`    would-be      ${W.changes.length ? W.changes.map((c) => `${fmt(c.t / 1000, 0)}s ${c.action} ${c.from}→${c.to} (${c.triggers.join(", ")})`).join("; ") : "no change"} · ends at ${W.finalRung} s${W.applied ? ` · APPLIED: ${W.applied}` : ""}`);
      const sup = Object.entries(W.suppressed).map(([s, n]) => `${s} ${n}`).join(", ");
      if (sup) lines.push(`                  suppressed (seconds): ${sup}`);
      if (p.waitingOnCompletedSec) lines.push(`    cooperative   ${fmt(p.waitingOnCompletedSec, 1)} s waiting on completed eyes (not exposure)`);
    }
  }
  return lines.join("\n");
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const paths = args.filter((a) => a !== "--json");
  if (!paths.length) {
    console.error("usage: node shared/adaptive/summarize.js <file or folder> [...] [--json]");
    process.exit(2);
  }
  const sum = summarise(collect(paths));
  if (!sum.length) { console.error("no adaptive-shadow logs found"); process.exit(1); }
  console.log(json ? JSON.stringify(sum, null, 2) : print(sum));
}

module.exports = { collect, summarise, print };
