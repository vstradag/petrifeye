// Gaze powers, switched on per room (rooms.js):
//   path     room 2: the gaze draws a solid stone path behind it, like a snake: eyes
//            that touch it turn to stone and stay on top, it cuts holes in the floor and walls;
//            the oldest part crumbles once it's too long
//   attract  room 3: shapes drift toward the gaze (a magnet); over the exit they turn to stone
//   petrify, tilt  older rooms' powers, not used by the current rooms
//
// Two players (room.team) add team moves on top — nothing is taken away, so a
// single player can always finish:
//   path     a stone rope hangs between the two gazes while they're close enough (instead of their own paths)
//   attract  the two magnets reach further and melt into one big blob when they come together;
//            heavy eyes appear: they sink, one magnet only drags them slowly, both together lift them; they count double
(function () {
  const { Body, Bodies, Composite } = Matter;

  const W = {
    ATTRACT_RADIUS: 260,  // px (× s) a gaze reaches
    ATTRACT_PULL: 0.32,   // px/step² (× s) at the gaze point, fading to 0 at the edge
    ATTRACT_DAMP: 0.985,  // velocity kept per step inside the reach (stops slingshots)
    ATTRACT_MAX: 7,       // px/step (× s) speed cap inside the reach
    PETRIFY_TIME: 0.5,    // s of holding the gaze still to charge a spot
    PETRIFY_STILL: 45,    // px (× s) the gaze may wander and still count as still
    PETRIFY_REACH: 2000,  // px (× s): a charged spot summons the nearest shape within this (≈ anywhere)
    PETRIFY_SPOT: 22,     // px (× s): drawn size of a charged spot
    SNAP_EASE: 0.18,      // per frame, how fast a summoned shape glides onto the spot
    STONE_GROW: 1.4,      // a stone is this much bigger than the shape it was
    STONE_LIFE: 2,        // s a stone holds, then it thaws and falls on
    STONE_WARN: 0.8,      // s before thawing that its inner outline fades
    STONES_MAX: 30,       // past this the oldest thaws early
    PATH_WIDTH: 16,       // px (× s) thickness of the stone path
    PATH_CUT: 34,         // px (× s) how far from the path the floor and walls are cut away (a hole fits an eye)
    PATH_STEP: 12,        // px (× s) the gaze moves before the next piece is laid
    PATH_JUMP: 160,       // px (× s) a jump this big starts a new path instead of joining
    PATH_LEN: 520,        // px (× s) total path kept; the oldest piece crumbles first
    // The brush tip: the path (and the rope's ends) is laid by a tip that glides
    // after the gaze, not on the gaze itself, so a trembling, jumpy gaze still
    // draws a smooth line.
    TIP_DEAD: 26,         // px (× s) the gaze can tremble this far from the tip without moving it
    TIP_FOLLOW: 7,        // how fast the tip catches up (per s; higher = closer to the gaze, less smooth)
    TIP_SPEED: 900,       // px (× s) per s, the tip's top speed
    ROPE_LEN: 560,        // px (× s) the rope's length: it hangs in a curve between the two gazes (team)
    ROPE_MAX: 620,        // px (× s) gazes further apart than this: the rope lets go
    ROPE_LINKS: 18,       // pieces the rope is made of
    ROPE_GRAVITY: 0.45,   // px/step² (× s) the rope's own weight
    ROPE_DAMP: 0.97,      // speed a rope point keeps per step (lower = it swings less)
    ROPE_STIFF: 14,       // passes pulling the links back to length per step (more = stiffer)
    CRUMBLE_EVERY: 4,     // while the rope hangs, one piece of the old paths crumbles every this many steps
    TEAM_REACH: 1.3,      // two players: each magnet reaches this much further, and near each other they melt into one blob
    FAR_PULL: 0.12,       // two players: inside the blob, a magnet still pulls this much even from beyond its own reach
    FIELD_DRAWN: 0.32,    // the magnet's outline is drawn at this share of its reach (where the pull is strong)
    HEAVY_CHANCE: 0.3,    // team: this share of lodestone's eyes are heavy…
    HEAVY_SIZE: 1.0,      // …as big as the biggest ordinary eye (still fits the exit)…
    HEAVY_ALONE: 0.22,    // …one magnet pulls them this weakly (× ATTRACT_PULL): they drag…
    HEAVY_PULL: 0.8,      // …two magnets reaching them pull this strongly, each…
    HEAVY_SINK: 0.06,     // …and they sink, px/step² (× s)
    TILT_MAX: 1.0,        // gravity strength while tilted (× the room's gravity)
    TILT_DEAD: 0.15,      // around the room's centre (fraction of the half-size): gravity stays down
    TILT_EASE: 0.05,      // per step, how fast gravity follows the gaze
  };

  // The magnets' field: 1 at a lone magnet's edge, more inside. Fields add up,
  // so two magnets near each other reach further than each alone (a metaball).
  const magnets = (pointers, R) => pointers.map((p) => ({ x: p.x, y: p.y, R }));
  const reach = (room) => W.ATTRACT_RADIUS * room.s * (room.team ? W.TEAM_REACH : 1);

  function attract(room, pointers) {
    const s = room.s, R = reach(room);
    for (const b of room.shapes) {
      if (b.isStatic) continue;
      // Stone lets go of the gaze and just drops.
      if (b.plugin.stone || b.plugin.exited) { if (b.plugin.stone) Body.setVelocity(b, { x: b.velocity.x, y: b.velocity.y + 0.3 * s }); continue; }
      // Carried into the column above the exit, it turns to stone: it lets go of the gaze and drops in.
      if (b.plugin.eye && room.exitX != null && Math.abs(b.position.x - room.exitX) < room.exitW * 0.5) {
        b.plugin.stone = true;
        Body.setVelocity(b, { x: b.velocity.x * 0.3, y: b.velocity.y });   // straight down into the hole
        Sound.stone(b.position.x);
      }
      if (b.plugin.stone) continue;
      const inside = Render.field(magnets(pointers, R), b.position.x, b.position.y) >= 1;
      // A heavy eye (while two play) sinks, and drags behind one magnet; both
      // magnets reaching it lift it properly. Left alone with one player it's like any other.
      const heavy = room.team && b.plugin.heavy;
      let hk = 1;
      if (heavy) {
        Body.setVelocity(b, { x: b.velocity.x, y: b.velocity.y + W.HEAVY_SINK * s });
        const near = pointers.filter((p) => Math.hypot(p.x - b.position.x, p.y - b.position.y) <= R).length;
        hk = near >= 2 ? W.HEAVY_PULL : W.HEAVY_ALONE;
      }
      if (!inside) continue;
      for (const p of pointers) {
        const dx = p.x - b.position.x, dy = p.y - b.position.y, d = Math.hypot(dx, dy);
        if (d < 1) continue;
        // Inside the blob every magnet pulls, a far one faintly.
        const k = W.ATTRACT_PULL * hk * s * Math.max(pointers.length > 1 ? W.FAR_PULL : 0, 1 - d / R);
        let vx = (b.velocity.x + dx / d * k) * W.ATTRACT_DAMP;
        let vy = (b.velocity.y + dy / d * k) * W.ATTRACT_DAMP;
        const v = Math.hypot(vx, vy), max = W.ATTRACT_MAX * s;
        if (v > max) { vx *= max / v; vy *= max / v; }
        Body.setVelocity(b, { x: vx, y: vy });
      }
    }
  }

  function tilt(room, pointers) {
    const f = room.frame, G = room.gravityBase;
    let want = { x: 0, y: G };
    if (pointers.length) {
      const mx = pointers.reduce((a, p) => a + p.x, 0) / pointers.length;
      const my = pointers.reduce((a, p) => a + p.y, 0) / pointers.length;
      const u = (mx - (f.x0 + f.x1) / 2) / (f.w / 2), v = (my - (f.y0 + f.y1) / 2) / (f.h / 2);
      const m = Math.hypot(u, v);
      if (m > W.TILT_DEAD) {
        // Blend from "down" toward the gaze direction as you look further out.
        const k = Math.min(1, (m - W.TILT_DEAD) / (1 - W.TILT_DEAD));
        const dx = u / m, dy = v / m;
        const bx = dx * k, by = (1 - k) + dy * k, bm = Math.hypot(bx, by) || 1;
        want = { x: bx / bm * G * W.TILT_MAX, y: by / bm * G * W.TILT_MAX };
      }
    }
    const g = room.engine.gravity;
    g.x += (want.x - g.x) * W.TILT_EASE;
    g.y += (want.y - g.y) * W.TILT_EASE;
    room.tilt = { x: g.x / G, y: g.y / G };
  }

  function petrify(room, pointers, dt) {
    const s = room.s, still = W.PETRIFY_STILL * s, reach = W.PETRIFY_REACH * s;
    room.gazeOn = room.gazeOn || new Map();   // pointer id → { x, y, t, done }
    for (const p of pointers) {
      let g = room.gazeOn.get(p.id);
      if (!g || Math.hypot(p.x - g.x, p.y - g.y) > still) {
        room.gazeOn.set(p.id, { x: p.x, y: p.y, t: 0, done: false });
        continue;
      }
      // One stone per spot: a steady gaze recharges once its stone has gone.
      if (g.done) {
        if ((room.stones || []).some((b) => Math.hypot(b.position.x - g.x, b.position.y - g.y) < still)) continue;
        g.done = false;
        g.t = 0;
      }
      g.t += dt;
      if (g.t < W.PETRIFY_TIME) continue;
      let best = null, bestD = reach;
      for (const b of room.shapes) {
        if (b.plugin.stone) continue;
        const d = Math.hypot(b.position.x - g.x, b.position.y - g.y);
        if (d < bestD) { best = b; bestD = d; }
      }
      if (best) {
        turnToStone(room, best);
        best.plugin.snap = { x: g.x, y: g.y };
        g.done = true;
      }
    }
    for (const id of [...room.gazeOn.keys()]) if (!pointers.some((p) => p.id === id)) room.gazeOn.delete(id);
    for (const b of [...(room.stones || [])]) {
      b.plugin.life -= dt;
      b.plugin.warn = Math.max(0, 1 - b.plugin.life / W.STONE_WARN); // 0 → 1 as it's about to thaw
      if (b.plugin.life <= 0) { thaw(room, b); continue; }
      const t = b.plugin.snap;
      if (!t) continue;
      const nx = b.position.x + (t.x - b.position.x) * W.SNAP_EASE, ny = b.position.y + (t.y - b.position.y) * W.SNAP_EASE;
      Body.setPosition(b, { x: nx, y: ny }, true);
      if (Math.hypot(t.x - nx, t.y - ny) < 0.5) { Body.setPosition(b, t, true); b.plugin.snap = null; }
    }
  }

  function turnToStone(room, b) {
    // Bigger and slippery, so a row of stones makes a path.
    Body.scale(b, W.STONE_GROW, W.STONE_GROW);
    Body.setStatic(b, true);
    b.plugin.stone = true;
    b.plugin.life = W.STONE_LIFE;
    b.plugin.friction = b.friction;
    b.friction = 0;
    room.stones = room.stones || [];
    room.stones.push(b);
    Sound.stone(b.position.x);
    if (room.stones.length > W.STONES_MAX) thaw(room, room.stones[0]);
  }

  // Back to an ordinary falling shape.
  function thaw(room, b) {
    room.stones.splice(room.stones.indexOf(b), 1);
    if (!room.shapes.includes(b)) return;
    Body.setStatic(b, false);
    Body.scale(b, 1 / W.STONE_GROW, 1 / W.STONE_GROW);
    Object.assign(b.plugin, { stone: false, snap: null, warn: 0 });
    b.friction = b.plugin.friction ?? 0.1;
  }


  // The gaze lays a solid stone path as it moves. An eye that touches it turns to
  // stone (and stays on top), and it cuts the floor and walls away where it passes (the holes
  // stay). Looking still lays nothing; the oldest part crumbles.
  // Each gaze's brush tip: it stays put while the gaze trembles near it (dead
  // zone), then glides toward it, eased and speed-capped; a jump farther than
  // PATH_JUMP lifts it straight there (a new path starts).
  function brushTips(room, pointers, dt) {
    const s = room.s, tips = room.tips || (room.tips = new Map());
    for (const id of tips.keys()) if (!pointers.some((p) => p.id === id)) tips.delete(id);
    return pointers.map((p) => {
      let tip = tips.get(p.id);
      const d = tip ? Math.hypot(p.x - tip.x, p.y - tip.y) : Infinity;
      if (d >= W.PATH_JUMP * s) tips.set(p.id, tip = { x: p.x, y: p.y, lifted: true });
      else {
        tip.lifted = false;
        const over = d - W.TIP_DEAD * s;
        if (over > 0) {
          const move = Math.min(over * (1 - Math.exp(-W.TIP_FOLLOW * dt)), W.TIP_SPEED * s * dt);
          tip.x += (p.x - tip.x) / d * move; tip.y += (p.y - tip.y) / d * move;
        }
      }
      return { id: p.id, x: tip.x, y: tip.y, lifted: tip.lifted };
    });
  }

  function path(room, gaze, dt) {
    const s = room.s, step = W.PATH_STEP * s, t = W.PATH_WIDTH * s;
    const pointers = brushTips(room, gaze, dt);
    room.trail = room.trail || [];
    room.pathLast = room.pathLast || new Map();
    rope(room, pointers);
    if (room.rope) {
      // The rope has taken over: the players' own paths rest and crumble away.
      room.pathLast.clear();
      if (room.trail.length && (room.crumbleT = (room.crumbleT || 0) + 1) % W.CRUMBLE_EVERY === 0) Composite.remove(room.engine.world, room.trail.shift().body);
    }
    for (const p of room.rope ? [] : pointers) {
      const last = room.pathLast.get(p.id);
      if (!last) { room.pathLast.set(p.id, { x: p.x, y: p.y }); continue; }
      const dx = p.x - last.x, dy = p.y - last.y, d = Math.hypot(dx, dy);
      if (p.lifted) { last.x = p.x; last.y = p.y; continue; }
      if (d < step) continue;
      // Solid, so eyes land on it (and turn to stone there) and stones rest on top.
      const body = Bodies.rectangle((p.x + last.x) / 2, (p.y + last.y) / 2, d + t, t, { isStatic: true, friction: 0.6, angle: Math.atan2(dy, dx) });
      Composite.add(room.engine.world, body);
      room.trail.push({ x1: last.x, y1: last.y, x2: p.x, y2: p.y, len: d, body });
      cutAlong(room, last.x, last.y, p.x, p.y);
      last.x = p.x; last.y = p.y;
    }
    let total = room.trail.reduce((a, g) => a + g.len, 0);
    while (total > W.PATH_LEN * s && room.trail.length) {
      const g = room.trail.shift();
      Composite.remove(room.engine.world, g.body);
      total -= g.len;
    }
    // Touch the path (or the rope), turn to stone.
    const segs = room.rope ? [...room.trail, ...room.rope.segs] : room.trail;
    for (const b of room.shapes) {
      const e = b.plugin.eye;
      if (!e || b.plugin.stone || b.plugin.exited) continue;
      if (segs.some((g) => segDist(b.position.x, b.position.y, g.x1, g.y1, g.x2, g.y2) < t / 2 + e.r * 0.8)) {
        b.plugin.stone = true;
        Sound.stone(b.position.x);
      }
    }
  }

  // Team: a stone rope hangs between the two gazes — pinned at both ends,
  // a curve between them (ROPE_LEN long; it lets go when the gazes are more
  // than ROPE_MAX apart). It's solid: eyes that touch it turn to stone, it
  // scoops and shoves stones, and cuts the floor and walls like the path.
  // While it hangs, the players' own paths rest (and crumble away).
  function rope(room, pointers) {
    const s = room.s, t = W.PATH_WIDTH * s, N = W.ROPE_LINKS, link = W.ROPE_LEN * s / N;
    const a = pointers.find((p) => p.id === "p1"), b = pointers.find((p) => p.id === "p2");
    const both = room.team && a && b, far = both && Math.hypot(b.x - a.x, b.y - a.y) > W.ROPE_MAX * s;
    room.ropeFar = far ? { x1: a.x, y1: a.y, x2: b.x, y2: b.y } : null;   // drawn as a faint dotted line
    if (!both || far) {
      if (room.rope) { for (const g of room.rope.segs) Composite.remove(room.engine.world, g.body); room.rope = null; }
      return;
    }
    let r = room.rope;
    if (!r) {
      // Starts straight between the gazes, then sags.
      const pts = Array.from({ length: N + 1 }, (_, i) => { const x = a.x + (b.x - a.x) * i / N, y = a.y + (b.y - a.y) * i / N; return { x, y, px: x, py: y }; });
      const segs = Array.from({ length: N }, () => ({ body: Bodies.rectangle(a.x, a.y, link + t * 0.5, t, { isStatic: true, friction: 0.6 }) }));
      Composite.add(room.engine.world, segs.map((g) => g.body));
      r = room.rope = { pts, segs };
    }
    // Verlet: every point falls and keeps its speed; then the links pull back to length.
    const pts = r.pts;
    for (const q of pts) {
      const vx = (q.x - q.px) * W.ROPE_DAMP, vy = (q.y - q.py) * W.ROPE_DAMP;
      q.px = q.x; q.py = q.y;
      q.x += vx; q.y += vy + W.ROPE_GRAVITY * s;
    }
    for (let it = 0; it < W.ROPE_STIFF; it++) {
      pts[0].x = a.x; pts[0].y = a.y; pts[N].x = b.x; pts[N].y = b.y;
      for (let i = 0; i < N; i++) {
        const p = pts[i], q = pts[i + 1], dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1, k = (l - link) / l / 2;
        if (i > 0) { p.x += dx * k; p.y += dy * k; }
        if (i < N - 1) { q.x -= dx * k; q.y -= dy * k; }
      }
    }
    pts[0].x = a.x; pts[0].y = a.y; pts[N].x = b.x; pts[N].y = b.y;
    r.segs.forEach((g, i) => {
      const p = pts[i], q = pts[i + 1];
      Object.assign(g, { x1: p.x, y1: p.y, x2: q.x, y2: q.y });
      Body.setPosition(g.body, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, true);
      Body.setAngle(g.body, Math.atan2(q.y - p.y, q.x - p.x), true);
      cutAlong(room, p.x, p.y, q.x, q.y);
    });
  }

  // The path and the rope cut the floor and the walls away where they pass.
  function cutAlong(room, x1, y1, x2, y2) {
    const cut = W.PATH_CUT * room.s;
    for (const pc of room.pieces || []) {
      if (pc.alive && segDist(pc.x, pc.y, x1, y1, x2, y2) < cut) {
        pc.alive = false;
        Composite.remove(room.engine.world, pc.body);
        if (room.pieces.filter((q) => !q.alive).length % 4 === 1) Sound.stone(pc.x);
      }
    }
  }

  const segDist = (...a) => Elements.segDist(...a);

  // The path: a white outline around a strip of rock texture.
  function drawTrail(ctx, room) {
    const t = W.PATH_WIDTH * room.s, segs = room.rope ? [...(room.trail || []), ...room.rope.segs] : room.trail || [];
    if (room.ropeFar) {
      // Two gazes too far apart for the rope: a faint dotted line shows where it would be.
      const g = room.ropeFar;
      ctx.save();
      ctx.globalAlpha = 0.35; ctx.lineWidth = 1; ctx.setLineDash([2, 10]);
      ctx.beginPath(); ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); ctx.stroke();
      ctx.restore();
    }
    // The brush tips: a small dot where the stone is being laid.
    if (room.tips && !room.rope) for (const tip of room.tips.values()) {
      ctx.beginPath(); ctx.arc(tip.x, tip.y, 3 * room.s, 0, Math.PI * 2); ctx.fill();
    }
    if (!segs.length) return;
    const stroke = (style, w) => {
      ctx.strokeStyle = style; ctx.lineWidth = w;
      ctx.beginPath();
      for (const g of segs) { ctx.moveTo(g.x1, g.y1); ctx.lineTo(g.x2, g.y2); }
      ctx.stroke();
    };
    ctx.save();
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    stroke("#fff", t + 2.4);
    const im = Eyes.TEX[room.pathTex || (room.pathTex = 0)];
    if (im.complete && im.naturalWidth) {
      const pat = ctx.createPattern(im, "repeat");
      if (pat.setTransform) pat.setTransform(new DOMMatrix().scale(0.35));
      stroke(pat, t);
    } else stroke("#777", t);
    ctx.restore();
  }

  function step(room, pointers) {
    if (room.def.attract) attract(room, pointers);
    if (room.def.tilt) tilt(room, pointers);
  }

  function update(room, pointers, dt) {
    if (room.def.petrify) petrify(room, pointers, dt);
    if (room.def.path) path(room, pointers, dt);
  }

  // Feedback: magnet reach, petrify ring, gravity compass.
  function draw(ctx, room, pointers) {
    const s = room.s, TAU = Math.PI * 2;
    ctx.lineWidth = 1;
    if (room.def.attract) {
      // The field's outline, one still dotted line, melting into one blob as two magnets meet.
      Render.blob(ctx, magnets(pointers, reach(room) * W.FIELD_DRAWN));
    }
    if (room.def.attract && room.exitX != null) {
      // The exit's petrifying column: dashes flow down from the room into the hole, strongest at the floor.
      const f = room.frame, hw = room.exitW * 0.5, t = performance.now() / 1000;
      const grad = ctx.createLinearGradient(0, f.y1, 0, f.y0);
      grad.addColorStop(0, "rgba(255,255,255,0.9)");
      grad.addColorStop(1, "rgba(255,255,255,0)");
      ctx.save();
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([2, 9 * s]);
      ctx.lineDashOffset = -t * 14 * s;   // dashes travel downward
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(room.exitX + side * hw, f.y1);
        ctx.lineTo(room.exitX + side * hw, f.y0);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // Chevrons pointing down, sinking down the middle into the hole (fading in as they near it).
      for (let i = 0; i < 5; i++) {
        const k = ((t * 0.35 + i / 5) % 1), y = f.y1 - 14 * s - (1 - k) * (f.y1 - f.y0) * 0.8, a = k * 0.8, w = hw * 0.5;
        ctx.globalAlpha = a;
        ctx.beginPath();
        ctx.moveTo(room.exitX - w, y - 5 * s); ctx.lineTo(room.exitX, y); ctx.lineTo(room.exitX + w, y - 5 * s);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (room.maze) {
      // The way out, marked: chevrons stream outward through the gap.
      const mz = room.maze, t = performance.now() / 1000, f = room.frame;
      const [dx, dy] = mz.wall === "left" ? [-1, 0] : mz.wall === "right" ? [1, 0] : [0, 1];
      const [cx, cy] = mz.wall === "bottom" ? [(mz.a + mz.b) / 2, f.y1] : [mz.wall === "left" ? f.x0 : f.x1, (mz.a + mz.b) / 2];
      const [px, py] = [-dy, dx], w = 14 * s;
      ctx.save();
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 3; i++) {
        const k = (t * 0.7 + i / 3) % 1, o = (k * 70 - 25) * s;
        ctx.globalAlpha = Math.sin(k * Math.PI);
        ctx.beginPath();
        ctx.moveTo(cx + dx * o - dx * 8 * s + px * w, cy + dy * o - dy * 8 * s + py * w);
        ctx.lineTo(cx + dx * o, cy + dy * o);
        ctx.lineTo(cx + dx * o - dx * 8 * s - px * w, cy + dy * o - dy * 8 * s - py * w);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (room.def.petrify && room.gazeOn) {
      for (const g of room.gazeOn.values()) {
        if (g.t <= 0) continue;
        const r = W.PETRIFY_SPOT * s;
        ctx.beginPath();
        ctx.arc(g.x, g.y, r, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, g.t / W.PETRIFY_TIME));
        ctx.stroke();
        if (g.t >= W.PETRIFY_TIME && !g.done) {
          ctx.beginPath();
          ctx.arc(g.x, g.y, r * 0.55, 0, TAU);
          ctx.stroke();
        }
      }
    }
    if (room.def.tilt) {
      const f = room.frame, cx = (f.x0 + f.x1) / 2, cy = f.y0 - 26 * s, R = 12 * s;
      const t = room.tilt || { x: 0, y: 1 }, m = Math.hypot(t.x, t.y) || 1;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + t.x / m * R, cy + t.y / m * R);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + t.x / m * R, cy + t.y / m * R, 2.5 * s, 0, TAU);
      ctx.fill();
    }
  }

  window.Powers = { W, step, update, draw, drawTrail };
})();
