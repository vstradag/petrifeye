// Minimal synthesized soundscape (WebAudio, no files), on a pentatonic scale:
// impacts (machine: soft bell, frame: thud, shape on shape: knock), bumper
// ping, exit notes, a per-room drone and event sounds. Starts on the first
// click or key press (browser rule).
(function () {
  let ctx = null, master = null, droneGain = null, drone = [];
  let muted = false;
  const PENTA = [0, 3, 5, 7, 10];       // minor pentatonic, semitones
  const ROOT = [38, 45, 43, 48, 50, 47, 40, 52, 46, 41]; // MIDI root note per room
  let root = ROOT[0];

  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const note = (degree, octave = 0) => {
    const d = ((degree % 5) + 5) % 5, o = Math.floor(degree / 5);
    return mtof(root + 12 * (octave + o) + PENTA[d]);
  };

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    if (!(ctx.sampleRate > 0)) { ctx = null; return; }   // no usable audio device: stay silent
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.55;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
    droneGain = ctx.createGain();
    droneGain.gain.value = 0;
    droneGain.connect(master);
    startDrone();
  }
  const unlock = () => { init(); if (ctx && ctx.state === "suspended") ctx.resume(); };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);

  // A short voice: oscillator(s) → envelope → pan.
  // `delay` s from now.
  function voice({ freq, type = "sine", gain = 0.1, attack = 0.004, decay = 0.25, pan = 0, partial = 0, partialGain = 0.3, glide = 0, delay = 0 }) {
    if (!ctx || muted) return;
    const t = ctx.currentTime + delay;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p).connect(master); } else g.connect(master);
    const oscs = [[freq, 1]];
    if (partial) oscs.push([freq * partial, partialGain]);
    for (const [f, k] of oscs) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(f, t);
      if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(20, f * glide), t + attack + decay);
      const og = ctx.createGain();
      og.gain.value = k;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + attack + decay + 0.05);
    }
  }

  // Filtered noise burst (thuds, rumble).
  function noise({ gain = 0.1, decay = 0.2, freq = 300, q = 0.7, pan = 0, attack = 0.003, type = "lowpass" }) {
    if (!ctx || muted) return;
    const t = ctx.currentTime, len = Math.ceil((attack + decay + 0.05) * ctx.sampleRate);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    src.connect(f).connect(g);
    if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p).connect(master); } else g.connect(master);
    src.start(t);
  }

  const panOf = (x) => (x / window.innerWidth) * 1.6 - 0.8;

  // Rate limits (per second); shape-on-shape knocks have their own budget.
  const limits = { main: { budget: 0, last: 0, max: 10 }, shape: { budget: 0, last: 0, max: 8 } };
  function allow(which) {
    const l = limits[which], now = performance.now();
    l.budget = Math.min(l.max, l.budget + (now - l.last) / 1000 * l.max);
    l.last = now;
    if (l.budget < 1) return false;
    l.budget -= 1;
    return true;
  }

  // size: radius in sketch px; strength 0..1; against: element | wall | shape.
  function hit(x, size, strength, against) {
    if (!ctx || muted) return;
    const pan = panOf(x), k = Math.min(1, strength);
    const degree = Math.round(Math.max(0, Math.min(9, (26 - size) / 2.2)));
    if (against === "shape") {
      if (strength < 0.2 || !allow("shape")) return;
      noise({ gain: 0.06 + 0.1 * k, decay: 0.04 + 0.03 * k, freq: 160 + 260 * (1 - size / 30), q: 2, type: "bandpass", pan });
      voice({ freq: note(degree, -2), gain: 0.03 + 0.04 * k, decay: 0.08, pan, type: "triangle" });
      return;
    }
    if (strength < 0.15 || !allow("main")) return;
    if (against === "wall") {
      noise({ gain: 0.05 + 0.12 * k, decay: 0.08 + 0.06 * k, freq: 110 + 160 * k, pan });
      voice({ freq: note(degree, -2), gain: 0.04 * k, decay: 0.12, pan });
    } else {
      voice({ freq: note(degree, -1), gain: 0.04 + 0.07 * k, decay: 0.15 + 0.2 * k, pan, partial: 2, partialGain: 0.06 });
    }
  }

  function ping(x) { voice({ freq: note(7, 0), gain: 0.09, decay: 0.5, pan: panOf(x), partial: 2.76, partialGain: 0.15 }); }
  function exit(x, i) { voice({ freq: note(i % 5, 0), gain: 0.12, attack: 0.01, decay: 0.6, pan: panOf(x), type: "triangle", glide: 0.92 }); }
  function caught(x, i) { voice({ freq: note(5 + (i % 5), 1), gain: 0.06, attack: 0.02, decay: 0.9, pan: panOf(x) }); }
  function grab() { voice({ freq: note(4, 1), gain: 0.05, decay: 0.12, glide: 1.5 }); }
  function drop() { voice({ freq: note(4, 1), gain: 0.05, decay: 0.15, glide: 0.66 }); }
  function dice() { voice({ freq: note(8 + Math.floor(Math.random() * 5), 1), gain: 0.03, decay: 0.05, type: "triangle" }); }
  function complete() {
    [0, 2, 4, 5].forEach((d, i) => voice({ freq: note(d, 1), gain: 0.07, attack: 0.05, decay: 1.6, type: "triangle", delay: i * 0.07 }));
  }
  function open() {
    noise({ gain: 0.18, attack: 0.15, decay: 1.2, freq: 140, q: 1.2 });
    voice({ freq: note(0, -1), gain: 0.1, attack: 0.1, decay: 1.4, glide: 0.7 });
  }
  function stone(x) {
    noise({ gain: 0.14, decay: 0.25, freq: 260, q: 1.5, pan: panOf(x) });
    voice({ freq: note(0, -1), gain: 0.08, attack: 0.005, decay: 0.9, pan: panOf(x), partial: 2.4, partialGain: 0.2, glide: 0.85 });
  }
  function goal(x) {
    noise({ gain: 0.12, decay: 0.3, freq: 400, pan: panOf(x) });
    voice({ freq: note(0, 0), gain: 0.1, decay: 0.7, type: "triangle", pan: panOf(x), glide: 0.8 });
  }

  function startDrone() {
    for (const [detune, gain] of [[0, 0.5], [7, 0.35]]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine";
      o.detune.value = detune;
      g.gain.value = gain;
      // slow breathing
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 0.05 + Math.random() * 0.05;
      lg.gain.value = gain * 0.5;
      lfo.connect(lg).connect(g.gain);
      o.connect(g).connect(droneGain);
      o.start(); lfo.start();
      drone.push(o);
    }
    setRoom(currentRoom);
  }

  let currentRoom = 0;
  function setRoom(i) {
    currentRoom = i;
    root = ROOT[i % ROOT.length];
    if (!ctx) return;
    const t = ctx.currentTime;
    drone[0].frequency.setTargetAtTime(mtof(root - 12), t, 1.5);
    drone[1].frequency.setTargetAtTime(mtof(root - 12 + 7), t, 1.5);
    droneGain.gain.setTargetAtTime(0.05, t, 2);
  }

  function toggle() {
    muted = !muted;
    if (master) master.gain.setTargetAtTime(muted ? 0 : 0.55, ctx.currentTime, 0.05);
    return !muted;
  }

  // A player joins: a rising two-note call; leaves: the same, falling.
  function join(x) {
    voice({ freq: note(0, 1), gain: 0.07, attack: 0.02, decay: 0.5, pan: panOf(x) });
    voice({ freq: note(2, 1), gain: 0.07, attack: 0.02, decay: 0.8, pan: panOf(x), delay: 0.14 });
  }
  function leave(x) {
    voice({ freq: note(2, 1), gain: 0.05, attack: 0.02, decay: 0.5, pan: panOf(x) });
    voice({ freq: note(0, 1), gain: 0.05, attack: 0.02, decay: 0.8, pan: panOf(x), delay: 0.14 });
  }

  // Self-standing: try right away. Browsers only allow it when autoplay is
  // permitted (kiosk: --autoplay-policy=no-user-gesture-required); otherwise
  // the context waits, suspended, for the first click or key.
  unlock();

  window.Sound = { join, leave, hit, ping, exit, caught, grab, drop, dice, complete, open, goal, stone, setRoom, toggle };
})();
