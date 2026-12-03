// MEDUSA (+2 players): adaptive difficulty in SHADOW mode.
//
// Optional, off by default. Turned on from the settings panel (s), or with
// ?adapt=shadow in the address. It runs the estimator in
// shared/adaptive/estimator.js on every frame and logs what an adaptive
// controller WOULD do; it never does it. Active adaptation is not in this
// build: ?adapt=on runs shadow and says so.
//
// Like medusa-analysis.js, this file only READS the game: Tracking's
// pointers, the aggregator's numbered samples, the arbiter's `focus`, the
// eyes in `blobs`, DWELL_SECONDS and DWELL_DECAY, and the events the page
// already fires. It assigns nothing the game reads (checked by
// tests/adaptive/readonly.test.js).
//
// What it adds: an operator display (d), a shadow log saved with each
// recorded round as adaptive-shadow.json (when "collect data" was chosen) and
// downloadable from the settings panel at any time.
(function () {
  const params = new URLSearchParams(location.search);
  const requested = (params.get("adapt") || "off").toLowerCase();
  const ACTIVE_REQUESTED = requested === "on";
  if (ACTIVE_REQUESTED) {
    console.warn("[adaptive] ?adapt=on: active adaptation is disabled until the Neon recordings are evaluated. Running in shadow mode.");
  }

  let enabled = requested === "shadow" || ACTIVE_REQUESTED;
  let overlayOn = enabled;
  let est = null;
  const hook = new Map();   // player id -> { lastSeq }
  const SIM_IDS = new Set(["mouse", "sim2"]);

  const $ = (id) => document.getElementById(id);
  const keyOf = (pl) => pl.label;

  function roster() {
    const players = (typeof PLAYERS !== "undefined" ? PLAYERS : []);
    const holderId = typeof HOLDER !== "undefined" ? HOLDER.id : null;
    return players.map((p) => ({ key: keyOf(p), label: p.label, role: p.id === holderId ? "hold" : "strike" }));
  }

  // Rounds kept for the log beyond the running estimator's own:
  //   earlier  rounds of estimators the operator restarted (download only)
  //   unsaved  rounds whose log is on no disk yet. DataCollection saves a
  //            round only if it recorded fixations; an empty one is reused,
  //            not saved. Such a round (tracking dead throughout, say: just
  //            what this log is for) goes into the next saved file instead.
  const MAX_UNSAVED = 5;
  let earlier = [];
  let unsaved = [];
  let seenPart = null;      // DataCollection's part at the last frame
  let lastFrameT = null;    // this hook's own last frame: a pause (estimator
                            // off, game not started) shows as one long frame,
                            // which the estimator treats as unobserved
  const recordingNow = () => !!(window.DataCollection && DataCollection.recording);
  const keepUnsaved = (r) => {
    if (!r || !recordingNow()) return;
    unsaved.push(r);
    if (unsaved.length > MAX_UNSAVED) unsaved.shift();
  };

  function makeEstimator() {
    if (est) {
      // Restarting closes the round so far; nothing is thrown away.
      est.newRound(performance.now(), "estimator restarted");
      const rs = est.rounds();
      earlier.push(...rs);
      keepUnsaved(rs[rs.length - 1]);
    }
    est = AdaptiveEstimator.create({ players: roster() });
    hook.clear();
  }

  // ------------------------------------------------------------ per frame
  function afterDraw() {
    if (window.DataCollection) seenPart = DataCollection.part;
    if (!enabled || !est || typeof started === "undefined" || !started) return;
    const now = performance.now();
    const dt = (lastFrameT == null ? (typeof deltaTime === "number" ? deltaTime : 1000 / 60) : now - lastFrameT) / 1000;
    lastFrameT = now;
    const pointers = Tracking.getPointers();
    const agg = window.GazeAggregator ? GazeAggregator.players() : [];
    const cap = typeof attention !== "undefined" && attention ? attention.captureRadius : 0;

    const players = PLAYERS.map((pl) => {
      const ptr = pointers.find((p) => byPointer[p.id] && byPointer[p.id].id === pl.id) || null;
      const sim = !!(ptr && SIM_IDS.has(ptr.id));
      const a = agg.find((x) => x.id === pl.id) || {};
      let h = hook.get(pl.id);
      if (!h) { h = { lastSeq: a.seq || 0 }; hook.set(pl.id, h); }   // from now on, not the boot card's samples
      let samples = [];
      if (sim) {
        // A mouse is polled once a frame: each frame IS a sample.
        samples = [{ t: now, x: ptr.rawX ?? ptr.x, y: ptr.rawY ?? ptr.y, seq: null }];
      } else if (window.GazeAggregator && GazeAggregator.samples) {
        samples = GazeAggregator.samples(pl.id, h.lastSeq);
        if (samples.length) h.lastSeq = samples[samples.length - 1].seq;
      }
      const off = ptr && window.GazeAutoCalibrate && GazeAutoCalibrate.isEnabled() ? GazeAutoCalibrate.offsetFor(ptr.id) : null;
      const cal = off && off.active ? off : { x: 0, y: 0 };
      return {
        key: keyOf(pl),
        present: !!ptr,
        held: !!(ptr && ptr.held),
        samples,
        calX: cal.x, calY: cal.y,
        focus: ptr && typeof focus !== "undefined" ? focus.get(ptr.id) || null : null,
        fixating: ptr && window.MedusaAnalysis && MedusaAnalysis.fixating ? MedusaAnalysis.fixating(ptr.id) : null,
        source: {
          kind: sim ? "mouse" : a.source === "webcam" ? "webcam" : "neon",
          streaming: sim ? true : !!a.streaming,
          markers: sim ? null : (a.markers == null ? null : a.markers),
          unwornAt: a.unwornAt || 0,
        },
      };
    });

    const eyes = blobs.map((b) => ({
      id: b.id, x: b.pos.x, y: b.pos.y, r: b.radius,
      eyeR: typeof b.eyeRadius === "function" ? b.eyeRadius() : b.radius * 0.42,
      reach: typeof attention !== "undefined" && attention ? attention.reach({ radius: b.radius }) : Math.max(b.radius, cap),
      live: !b.petrified,
    }));

    est.frame({
      t: now, dt, dwell: DWELL_SECONDS, decay: DWELL_DECAY,
      mode: typeof gameMode !== "undefined" ? gameMode : "compete", captureRadius: cap, eyes, players,
    });
  }

  if (window.p5 && p5.prototype.registerMethod) p5.prototype.registerMethod("post", afterDraw);

  window.addEventListener("blob-petrified", (ev) => {
    if (!enabled || !est) return;
    const { blobId, pointerId, pointerIds } = ev.detail || {};
    const ids = pointerIds && pointerIds.length ? pointerIds : [pointerId];
    const by = [...new Set(ids.map((pid) => byPointer[pid]).filter(Boolean).map(keyOf))];
    est.petrified({ t: performance.now(), eyeId: blobId, by });
  });

  // A new round. DataCollection.newPart ran just before (synchronously up to
  // its save): if it opened a new part, the ended one was frozen with this
  // round's log in it; if it kept the same part, nothing was saved.
  window.addEventListener("medusa-new-round", () => {
    if (!est) return;
    const ended = est.newRound(performance.now(), "new round");
    const saved = recordingNow() && DataCollection.part !== seenPart;
    if (saved) unsaved = [];
    else keepUnsaved(ended);
    seenPart = window.DataCollection ? DataCollection.part : null;
  });

  // --------------------------------------------------------------- output
  function allRounds() {
    if (!est) return earlier.slice();
    const cur = est.current();
    return [...earlier, ...est.rounds(), ...(cur ? [cur] : [])];
  }

  // One shape for the saved file and the download: { estimator, rounds: [...] }.
  const logText = (rounds) => JSON.stringify({
    estimator: AdaptiveEstimator.VERSION,
    savedAt: new Date().toISOString(),
    note: "Shadow mode: nothing in this log changed the game.",
    rounds,
  });

  function download() {
    const blob = new Blob([logText(allRounds())], { type: "application/json" });
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "").replace(/(\d{8})(\d{6})/, "$1-$2");
    a.href = URL.createObjectURL(blob);
    a.download = `medusa-adaptive-shadow-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // With each recorded round, beside results.json (shared/gaze/data-collection.js):
  // this round, after any earlier ones that were not saved.
  function files() {
    if (!est) return [];
    const cur = est.current();
    const rounds = [...unsaved, ...(cur ? [cur] : [])];
    return rounds.length ? [{ name: "adaptive-shadow.json", type: "application/json", text: logText(rounds) }] : [];
  }

  // A few lines for results.json: what ran, and where the full log is.
  function summary() {
    if (!est) return { mode: "off" };
    const cur = est.current();
    return {
      // "paused": turned off in the settings during the session; the log up
      // to then is kept, and the gap is in it.
      mode: enabled ? "shadow" : "paused",
      activeRequested: ACTIVE_REQUESTED,
      estimator: AdaptiveEstimator.VERSION,
      log: "adaptive-shadow.json",
      wouldChanges: cur ? cur.events.filter((e) => e.type === "would-change").length : 0,
      alerts: cur ? cur.events.filter((e) => e.type === "alert").length : 0,
    };
  }

  // ------------------------------------------------------- operator display
  const pct = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
  const num = (x, d = 2) => (x == null || !Number.isFinite(x) ? "–" : x.toFixed(d));
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

  function colorOf(key) {
    const p = ((typeof PLAYERS !== "undefined" ? PLAYERS : [])).find((x) => keyOf(x) === key);
    return p ? p.color : "#ccc";
  }

  function playerBlock(v) {
    const s = v.last;
    const head = `<div class="ad-p"><span class="ad-name" style="color:${colorOf(v.key)}">${esc(v.label)}</span> ` +
      `<span class="ad-dim">${esc(v.kind === "mouse" && v.key !== "P1" ? "simulated" : v.kind || "")}${v.role === "hold" && typeof gameMode !== "undefined" && gameMode === "hold" ? " · holds" : ""}</span>`;
    if (!v.started) return `${head}<div class="ad-dim">waiting for gaze…</div></div>`;
    const cov = v.cov3;
    const covCls = cov >= 0.85 ? "ok" : cov >= 0.5 ? "warn" : "bad";
    if (!s) return `${head}<div class="ad-${covCls}">data ${pct(cov)}</div></div>`;
    const A = s.avail, acc = s.acc, m = s.model.skill, p = s.p, d = s.decision;
    const markers = (() => {
      const pl = ((typeof PLAYERS !== "undefined" ? PLAYERS : [])).find((x) => keyOf(x) === v.key);
      const a = pl && window.GazeAggregator ? GazeAggregator.players().find((x) => x.id === pl.id) : null;
      return a && a.markers != null && v.kind === "neon" ? ` · ${a.markers}/4 tags` : "";
    })();
    const fails = s.brk.term;
    const termTxt = ["departure", "switch", "drift", "ambiguous"].filter((k) => fails[k]).map((k) => `${k.slice(0, 3)} ${fails[k]}`).join(", ");
    const recTxt = Object.values(s.brk.rec).reduce((a, b) => a + b, 0);
    const act = d.action === "hold" ? "hold"
      : `${d.action}${d.suppressed ? ` <span class="ad-dim">(not: ${esc(d.suppressed)})</span>` : ` → ${d.after.toFixed(1)} s`}`;
    return `${head}
      <div class="ad-${covCls}" title="availability: share of time covered by fresh gaze samples (last 3 s)">data ${pct(cov)}${A.hz != null ? ` · ${Math.round(A.hz)} Hz` : ""}${markers}${v.gap ? ` · <b>${esc(v.gap)}</b>` : ""}</div>
      <div class="ad-dim" title="behaviour, not availability: shares of the covered time">fixating ${pct(A.fix)} · still ${pct(A.still)}</div>
      <div title="precision: RMS sample-to-sample distance while still (last 5 s). Accuracy is a PROXY: distance to the locked eye, truncated at the lock radius.">precision ${num(s.prec.rms5, 1)} px · acc. proxy e90 ${acc.e90 == null ? "–" : Math.round(acc.e90) + " px"} <span class="ad-dim">(n ${acc.units}${acc.trunc ? `, ${pct(acc.trunc)} near edge` : ""})</span></div>
      <div class="ad-dim">offset ${acc.off == null ? "–" : Math.round(acc.off) + " px"} · would-be tolerance ${acc.tol} px</div>
      <div>attempts ✓${s.att.success} ✗${s.att.fail}${termTxt ? ` <span class="ad-dim">(${termTxt})</span>` : ""} · ⊘${s.att.preempted + s.att.joint + s.att.censored} · breaks back ${recTxt}</div>
      <div title="skill model, per locked second: v = net dwell progress, h = rate of breaks that end an attempt; posterior means and 10–90% intervals">v ${num(m.vMean)} <span class="ad-dim">[${num(m.v10)}, ${num(m.v90)}]</span> · h ${num(m.hMean)}/s <span class="ad-dim">[${num(m.h10)}, ${num(m.h90)}]</span> <span class="ad-dim">· ${num(s.model.L, 1)} s locked</span></div>
      <div title="posterior mean success at each dwell, skill model (all-causes model below)">p̂ ${p.ladder.map((D, i) => `${D}s <b>${num(p.skill[i])}</b>`).join(" ")}</div>
      <div class="ad-dim">all causes: ${p.all.map((x) => num(x)).join(" ")} · now ${num(p.now)}</div>
      <div>would-be dwell ${d.rung.toFixed(1)} s: ${act}${d.triggers.length ? ` <span class="ad-dim">[${esc(d.triggers.join(", "))}]</span>` : ""}</div>
      <div class="ad-dim">q ${num(d.q)} · near ${d.near}/${d.of} · trying since success ${num(d.sinceSuccess, 1)} s</div>
      ${s.alert ? `<div class="ad-bad">⚠ ${esc(s.alert)}</div>` : ""}
    </div>`;
  }

  function renderOverlay() {
    const el = $("adOverlay");
    if (!el) return;
    const show = enabled && overlayOn && typeof started !== "undefined" && started;
    el.style.display = show ? "" : "none";
    if (!show || !est) return;
    const views = est.view();
    const cur = est.current();
    const t = cur && cur.snapshots.length ? cur.snapshots[cur.snapshots.length - 1].t : 0;
    const mm = Math.floor(t / 60000), ss = Math.floor((t % 60000) / 1000);
    const pair = views.find((v) => v.last) && views.find((v) => v.last).last.decision.pair;
    el.innerHTML = `<div class="ad-head">ADAPTIVE · SHADOW <span class="ad-dim">· logs only, never changes the game · round ${cur ? cur.header.round : "–"} · ${mm}:${String(ss).padStart(2, "0")}` +
      `${pair != null ? ` · pair would use ${pair.toFixed(1)} s` : ""}${ACTIVE_REQUESTED ? " · <b>?adapt=on ignored</b>" : ""}</span></div>` +
      `<div class="ad-cols">${views.map(playerBlock).join("")}</div>`;
  }

  setInterval(renderOverlay, 250);

  // ---------------------------------------------------------- settings panel
  function syncPanel() {
    const a = $("toggle-adapt-shadow"), o = $("toggle-adapt-overlay"), st = $("adStatus");
    if (a) a.checked = enabled;
    if (o) { o.checked = overlayOn; o.disabled = !enabled; }
    if (st) {
      const cur = est && est.current();
      st.textContent = !enabled ? "off — the game is unaffected either way"
        : `running · ${est ? est.rounds().length + (cur ? 1 : 0) : 0} round(s) · ${cur ? cur.events.length : 0} events`;
    }
    const note = $("adNote");
    if (note && ACTIVE_REQUESTED) note.innerHTML = "<b>?adapt=on was requested.</b> Active adaptation is disabled until the Neon recordings are evaluated; running shadow.";
  }

  function setEnabled(on) {
    const resuming = !enabled && !!on;
    enabled = !!on;
    if (enabled && !est) makeEstimator();
    // Samples that arrived while off are not read: the pause is a gap.
    else if (resuming) hook.clear();
    if (enabled) overlayOn = true;
    syncPanel();
    renderOverlay();
  }

  function setOverlay(on) {
    overlayOn = !!on;
    syncPanel();
    renderOverlay();
  }

  function wire() {
    const a = $("toggle-adapt-shadow"), o = $("toggle-adapt-overlay");
    if (a) a.onchange = (e) => setEnabled(e.target.checked);
    if (o) o.onchange = (e) => setOverlay(e.target.checked);
    if ($("adDownload")) $("adDownload").onclick = download;
    if ($("adRestart")) $("adRestart").onclick = () => { if (enabled) { makeEstimator(); syncPanel(); } };
    syncPanel();
    setInterval(syncPanel, 1000);
  }

  window.addEventListener("keydown", (e) => {
    if ((e.key === "d" || e.key === "D") && enabled) setOverlay(!overlayOn);
  });

  if (enabled) makeEstimator();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();

  window.AdaptiveShadow = {
    get enabled() { return enabled; },
    setEnabled, setOverlay, download, files, summary,
    estimator: () => est,
    rounds: allRounds,
  };
})();
