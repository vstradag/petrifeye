// Look to grab: dwell on an element to pick it up, look around to carry it,
// hold still to drop it. One state machine per player; generous aim, since
// gaze is noisy.
(function () {
  const T = {
    HIT_PAD: 70,        // px around an element's outline that counts as "looking at it"
    GRAB_TIME: 0.8,     // s of dwell to pick up
    DROP_TIME: 1.0,     // s of holding still to put down
    STILL_RADIUS: 45,   // px the pointer may wander and still count as "still"
    UNMOVED_DROP: 2.0,  // drop time multiplier if the element hasn't been moved yet
    HOVER_DECAY: 3,     // hover timer drains this many times faster than it fills
    CARRY_EASE: 0.12,   // per physics step, how far the element moves toward its target
  };

  const players = new Map(); // pointer id -> state

  function fresh() {
    return {
      hoverEl: null, hoverT: 0,
      carryEl: null, offset: null, target: null,
      stillAnchor: null, stillT: 0, moved: false,
      locked: null,     // just-dropped element: can't be re-grabbed until the pointer leaves it
    };
  }

  function heldByOther(el, me) {
    for (const s of players.values()) if (s !== me && s.carryEl === el) return true;
    return false;
  }

  function nearest(elements, p, me) {
    let best = null, bestD = T.HIT_PAD;
    for (const el of elements) {
      if (heldByOther(el, me)) continue;
      const d = el.hitDist(p.x, p.y);
      if (d < bestD) { best = el; bestD = d; }
    }
    return best;
  }

  function dropTime(s) {
    return s.moved ? T.DROP_TIME : T.DROP_TIME * T.UNMOVED_DROP;
  }

  function updateOne(s, elements, p, dt, clamp) {
    if (s.locked && (!p || s.locked.hitDist(p.x, p.y) > T.HIT_PAD)) s.locked = null;

    if (s.carryEl) {
      if (!p) return; // lost the pointer: keep holding, wait for it to come back
      s.target = clamp({ x: p.x + s.offset.x, y: p.y + s.offset.y });
      if (!s.stillAnchor || Math.hypot(p.x - s.stillAnchor.x, p.y - s.stillAnchor.y) > T.STILL_RADIUS) {
        if (s.stillAnchor) s.moved = true;
        s.stillAnchor = { x: p.x, y: p.y };
        s.stillT = 0;
      } else {
        s.stillT += dt;
      }
      if (s.stillT >= dropTime(s)) {
        s.carryEl.settle();
        Sound.drop();
        s.locked = s.carryEl;
        s.carryEl = null; s.target = null; s.stillAnchor = null;
      }
      return;
    }

    const cand = p ? nearest(elements, p, s) : null;
    const usable = cand && cand !== s.locked ? cand : null;
    if (usable && usable === s.hoverEl) {
      s.hoverT += dt;
      if (s.hoverT >= T.GRAB_TIME) {
        const pos = usable.getPos();
        Object.assign(s, {
          carryEl: usable, offset: { x: pos.x - p.x, y: pos.y - p.y }, target: pos,
          stillAnchor: { x: p.x, y: p.y }, stillT: 0, moved: false, hoverEl: null, hoverT: 0,
        });
        Sound.grab();
      }
    } else {
      s.hoverT -= dt * T.HOVER_DECAY;
      if (s.hoverT <= 0) { s.hoverT = 0; s.hoverEl = usable; }
    }
  }

  // Per frame. `pointers` is BoardTracking.getPointers(); `clamp` keeps a position inside the frame.
  function update(elements, pointers, dt, clamp) {
    const seen = new Set();
    for (const p of pointers) {
      if (!players.has(p.id)) players.set(p.id, fresh());
      updateOne(players.get(p.id), elements, p, dt, clamp);
      seen.add(p.id);
    }
    // Pointers that vanished this frame still get a tick (hover decays, carry waits).
    for (const [id, s] of players) if (!seen.has(id)) updateOne(s, elements, null, dt, clamp);
  }

  // Per physics step: ease carried elements toward their targets.
  function step() {
    for (const s of players.values()) {
      if (!s.carryEl || !s.target) continue;
      const cur = s.carryEl.getPos();
      s.carryEl.setPos({
        x: cur.x + (s.target.x - cur.x) * T.CARRY_EASE,
        y: cur.y + (s.target.y - cur.y) * T.CARRY_EASE,
      });
    }
  }

  // A player's id changed (p2 became p1 when p1 left): their grab goes with them.
  function rename(from, to) {
    if (!players.has(from)) return;
    players.set(to, players.get(from));
    players.delete(from);
  }

  // A player left: whatever they carried stays where it is.
  function forget(id) {
    players.delete(id);
  }

  function reset() {
    players.clear();
  }

  // For rendering: every ring to draw.
  function rings() {
    const out = [];
    for (const s of players.values()) {
      if (s.hoverEl && s.hoverT > 0) out.push({ kind: "hover", el: s.hoverEl, t: s.hoverT / T.GRAB_TIME });
      if (s.carryEl) out.push({ kind: "carry", el: s.carryEl, t: s.stillT / dropTime(s) });
    }
    return out;
  }

  function isCarried(el) {
    for (const s of players.values()) if (s.carryEl === el) return true;
    return false;
  }

  window.Grab = { T, update, step, reset, rename, forget, rings, isCarried };
})();
