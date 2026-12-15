// Settings: tuning values saved by the /config page (settings.json, next to
// this file) applied over the defaults written in the code. Each value has a
// path: "Eyes.E.STARE_PAD", "Powers.W.ROPE_LEN", "BoardTracking.T.JOIN", or
// "ROOMS.medusa.spare" (a room by name). Most are read live, so a change
// applies at once; room values apply from the next room.
(function () {
  // PetrifEye: settings.json sits beside this file, wherever the page is.
  const HERE = document.currentScript ? new URL(".", document.currentScript.src).href : "";
  const defaults = {};   // path → the code's own value, kept the first time it's changed

  function find(path) {
    const [root, ...rest] = path.split(".");
    let o = window[root];
    if (root === "ROOMS") return [o && o.find((r) => r.name === rest[0]), rest[1]];
    for (const k of rest.slice(0, -1)) o = o && o[k];
    return [o, rest[rest.length - 1]];
  }

  const Settings = {
    get(path) { const [o, k] = find(path); return o ? o[k] : undefined; },
    set(path, v) {
      const [o, k] = find(path);
      if (!o) return;
      if (!(path in defaults)) defaults[path] = o[k];
      o[k] = v;
    },
    codeDefault(path) { return path in defaults ? defaults[path] : Settings.get(path); },
    saved: {},             // what settings.json held at load
  };

  Settings.ready = fetch(HERE + "settings.json?v=" + Date.now())
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}))
    .then((saved) => {
      Settings.saved = saved;
      for (const [path, v] of Object.entries(saved)) Settings.set(path, v);
    });

  window.Settings = Settings;
})();
