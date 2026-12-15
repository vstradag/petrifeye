// MIT look: the screen ratio. Bernat lays his board out in proportions of
// the screen; here the "screen" is a box of the chosen ratio, centred in the
// window (16:10 unless changed), so the board looks as it will on that
// screen whatever the window is. The AprilTags stay in the window's
// corners: the bridge maps gaze from them.
//
// A button beside the gear shows the ratio; it opens presets and two sliders
// (width and height) to set any ratio. The choice is kept in localStorage.
//
//   MitRatio.get()          { w, h }
//   MitRatio.set({ w, h })  keep it, and lay the board out again (his resize handler)
//   MitRatio.fit(W, H, r)   the largest box of ratio r.w:r.h centred in W×H
//   MitRatio.mount()        the button and its panel (MIT look only)
(function () {
  const KEY = "petrifeye.mit.ratio";
  const DEFAULT = { w: 16, h: 10 };
  const PRESETS = [[16, 10], [16, 9], [4, 3], [1, 1]];
  const RANGE = { min: 1, max: 32, step: 0.1 };

  const valid = (r) => r && Number.isFinite(r.w) && Number.isFinite(r.h) && r.w > 0 && r.h > 0;

  function read() {
    try {
      const r = JSON.parse(localStorage.getItem(KEY));
      return valid(r) ? { w: r.w, h: r.h } : null;
    } catch (e) { return null; }
  }
  let ratio = read() || { ...DEFAULT };

  function get() { return { ...ratio }; }

  function set(r) {
    if (!valid(r)) return;
    ratio = { w: r.w, h: r.h };
    try { localStorage.setItem(KEY, JSON.stringify(ratio)); } catch (e) { /* private mode: this session only */ }
    show();
    window.dispatchEvent(new Event("resize"));   // his main.js lays the room out again
  }

  function fit(W, H, r) {
    const k = Math.min(W / r.w, H / r.h);
    const w = r.w * k, h = r.h * k;
    return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  }

  // ------------------------------------------------------------ the button
  const num = (v) => String(Math.round(v * 10) / 10);
  const label = (r) => `${num(r.w)}:${num(r.h)}`;
  let button = null, panel = null, outline = null, sliders = null;

  function show() {
    if (!button) return;
    button.textContent = label(ratio);
    sliders.w.value = ratio.w; sliders.h.value = ratio.h;
    for (const k of ["w", "h"]) panel.querySelector(`[data-of="${k}"]`).textContent = num(ratio[k]);
    panel.querySelector(".mit-ratio-value").textContent = `${label(ratio)}  ·  ${(ratio.w / ratio.h).toFixed(2)}`;
    for (const b of panel.querySelectorAll("[data-preset]")) b.classList.toggle("on", b.dataset.preset === label(ratio));
    const box = fit(window.innerWidth, window.innerHeight, ratio);
    Object.assign(outline.style, { left: box.x + "px", top: box.y + "px", width: box.w + "px", height: box.h + "px" });
  }

  function open(on) {
    panel.hidden = !on;
    outline.hidden = !on;
    button.classList.toggle("open", on);
  }

  function slider(name, which) {
    const row = document.createElement("label");
    row.innerHTML = `<div class="mit-ratio-row"><span>${name}</span><span data-of="${which}"></span></div>`;
    const input = document.createElement("input");
    Object.assign(input, { type: "range", min: RANGE.min, max: RANGE.max, step: RANGE.step });
    input.oninput = () => set({ ...ratio, [which]: Number(input.value) });
    row.appendChild(input);
    return { row, input };
  }

  function mount() {
    if (button) return;
    const gear = document.getElementById("mpGear");
    button = document.createElement("button");
    button.className = "mit-ratio-btn";
    button.title = "screen ratio";
    panel = document.createElement("div");
    panel.className = "mit-ratio-panel";
    panel.hidden = true;
    panel.innerHTML = `<div class="mit-ratio-row"><span>screen ratio</span><span class="mit-ratio-value"></span></div><div class="mit-ratio-presets"></div>`;
    const presets = panel.querySelector(".mit-ratio-presets");
    for (const [w, h] of PRESETS) {
      const b = document.createElement("button");
      b.className = "ma-mini";
      b.dataset.preset = `${w}:${h}`;
      b.textContent = `${w}:${h}`;
      b.onclick = () => set({ w, h });
      presets.appendChild(b);
    }
    const win = document.createElement("button");
    win.className = "ma-mini";
    win.textContent = "window";
    win.title = "the window's own shape: the board fills it, as in Bernat's page";
    win.onclick = () => set({ w: Math.round(window.innerWidth / window.innerHeight * 100) / 10, h: 10 });
    presets.appendChild(win);
    const sw = slider("width", "w"), sh = slider("height", "h");
    sliders = { w: sw.input, h: sh.input };
    panel.append(sw.row, sh.row);
    // His keys (arrows move P2, digits change room) stay out of the sliders.
    panel.addEventListener("keydown", (e) => e.stopPropagation());
    outline = document.createElement("div");
    outline.className = "mit-ratio-outline";
    outline.hidden = true;
    button.onclick = () => open(panel.hidden);
    // After the gear, so the gear's fade reaches it (CSS: .mp-gear.idle ~ .mit-ratio-btn).
    if (gear) gear.after(button, panel, outline);
    else document.body.append(button, panel, outline);
    window.addEventListener("resize", show);
    show();
  }

  window.MitRatio = { get, set, fit, mount, DEFAULT };
})();
