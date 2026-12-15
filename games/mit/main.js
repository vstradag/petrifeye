// GAZEBOARD — shapes fall from a hole through a machine the viewer rearranges
// with their eyes. Each room (rooms.js) has a goal; reach it and the floor
// opens onto the next room. One Matter engine per room,
// so the old room keeps falling while the new one slides in.
(function () {
  const { Engine, Composite, Bodies, Body, Events } = Matter;

  const STEP = 1 / 60;          // fixed physics step, s
  const MAX_SHAPES = 40;        // live shapes per room (rooms can set `max`)
  const WALL = 200;             // wall thickness, outside the frame lines
  const COMPLETE_HOLD = 0.7;    // s the reached goal shows before the floor opens
  const OPEN_TIME = 1.1;        // s of falling before the slide
  const SLIDE_TIME = 1.2;       // s for the slide to the next room
  const STARE_DWELL = 1.0;      // s of staring at the dice or an arrow
  const DICE_ROLL = 0.8;        // s of tumbling
  const STARE_PAD = 50;         // px around them that counts as looking
  const REST_SPEED = 0.6;       // px/step (× s): slower than this on the floor = resting
  const LIP = 16, LIP_W = 4;    // px (× s): the exit's lip, height and width
  const REST_TIME = 10;         // s resting on the floor before a shape fades
  const FADE_TIME = 0.8;        // s to fade out
  const IDLE_RESET = 30;        // s with no players before the game starts over at room 1
  const CUE_TIME = 1.4;         // s a join/leave ripple lasts

  // Randomizer
  const SWAP = 0.4;             // chance a non-core element becomes another of the room's kinds
  const SKIP = 0.25;            // chance a non-core element is left out
  const MIN_GAP = 0.12;         // elements keep this far apart (frame fraction × size)
  const EXIT_GAP = 0.45;        // the exit is at least this far from the hole (frame fraction)
  const DRY_RUN = 20;           // s each candidate layout is dry-run…
  const DRY_LIMIT = 1;          // …and rejected if this many shapes reach the exit
  const DRY_TRIES = 10;
  const EXIT_TRIES = 30;        // layouts rolled to find one with nothing over the exit…
  const MIN_SIZE = { pegs: 1 }; // never shrink: the peg gaps must let shapes through
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const RANDOM_ARGS = {
    platform: () => [rnd(-0.6, 0.6)],
    seesaw: () => [rnd(-0.5, 0.5)],
    arc: () => [pick([-1, 1])],
    belt: () => [pick([-1, 1]), rnd(-0.18, 0.18)],
    pegs: () => [3 + Math.floor(Math.random() * 3)],
    beam: () => [rnd(200, 420), rnd(-0.7, 0.7)],
    wheel: () => [pick([-1, 1]) * rnd(0.02, 0.045), 3 + Math.floor(Math.random() * 3)],
  };
  const SWINGS = ["seesaw", "scale", "wheel"]; // turn about a pivot

  const canvas = document.getElementById("c");
  const ctx = canvas.getContext("2d");

  let roomIndex = 0;
  let active = null;            // the room being played
  let leaving = null;           // the previous room, while sliding away
  let slide = null;             // { t } while transitioning
  let last = performance.now();
  let spawning = true, debug = false;
  const dice = { t: 0, rolling: 0, face: 1, locked: false };
  const arrows = [{ dir: -1, t: 0, locked: false }, { dir: 1, t: 0, locked: false }]; // ‹ › beside the dice

  function layoutFrame() {
    const W = window.innerWidth;
    // PetrifEye: the board is laid out in a screen of the chosen ratio,
    // centred in the window (games/medusa-mit.js, stage), and sits between
    // the AprilTags in the window's corners, so neither covers the other
    // (tagClearance).
    const st = window.MedusaMIT ? MedusaMIT.stage() : { x: 0, y: 0, w: W, h: window.innerHeight };
    const clear = window.MedusaMIT ? MedusaMIT.tagClearance() : 0;
    const x0 = Math.max(st.x + st.w * 0.09, clear), x1 = Math.min(st.x + st.w * 0.92, W - clear);
    const y0 = st.y + st.h * 0.135, y1 = st.y + st.h * 0.87;
    return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0 };
  }

  function sizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ---------- a room ----------

  // A random layout that doesn't solve itself: each candidate is dry-run
  // (silently, nobody playing) and rejected if shapes already reach the exit.
  // And one that can be solved: nothing may sit over the exit (see openExit).
  function createRoom(index) {
    const def = ROOMS[index];
    let best = null, bestAt = -1;
    for (let i = 0; i < DRY_TRIES; i++) {
      const layout = openExit(index, randomLayout(def));
      if (!def.exit) return buildRoom(index, layout);
      const at = selfSolves(index, layout); // when it first let one through (Infinity: never)
      if (at === Infinity) return buildRoom(index, layout);
      if (at > bestAt) { best = layout; bestAt = at; }
    }
    return buildRoom(index, best); // none clean: the one that took longest
  }

  // Guardrail: an element whose outline reaches into the column above the exit
  // (plus room for the biggest eye on each side) would catch what should drop
  // in — the room could never be finished. Such layouts are rolled again; if
  // EXIT_TRIES all fail, the elements in the way are left out.
  function blockers(index, layout) {
    if (layout.exit == null) return [];
    const room = buildRoom(index, layout), out = [];
    const pad = Eyes.E.SIZE[1] * room.s, x0 = room.exitX - room.exitW / 2 - pad, x1 = room.exitX + room.exitW / 2 + pad;
    room.elements.forEach((el, i) => {
      const b = extent(el);
      if (b.maxX > x0 && b.minX < x1) out.push(i);
    });
    destroyRoom(room);
    return out;
  }
  function openExit(index, layout) {
    let bad = blockers(index, layout);
    for (let k = 0; k < EXIT_TRIES && bad.length; k++) bad = blockers(index, layout = randomLayout(ROOMS[index]));
    return bad.length ? { ...layout, elements: layout.elements.filter((_, j) => !bad.includes(j)) } : layout;
  }

  // How long until the layout lets DRY_LIMIT shapes through on its own.
  function selfSolves(index, layout) {
    const room = buildRoom(index, layout);
    let t = 0;
    for (; t < DRY_RUN && room.goal.filled < DRY_LIMIT; t += STEP) stepRoom(room, STEP, [], false, true);
    const solved = room.goal.filled >= DRY_LIMIT;
    destroyRoom(room);
    return solved ? t : Infinity;
  }

  // Floor and side walls in small pieces, so the gaze can cut holes (path room).
  function breakablePieces(frame, s) {
    const { x0, x1, y0, y1 } = frame, L = 12 * s, T = 60 * s, out = [];
    const add = (kind, cx, cy, w, h, ax, ay, bx, by) => {
      const body = Bodies.rectangle(cx, cy, w, h, { isStatic: true, friction: 0.2, restitution: 0, collisionFilter: { category: Elements.WALL_CATEGORY } });
      out.push({ kind, body, x: (ax + bx) / 2, y: (ay + by) / 2, a: [ax, ay], b: [bx, by], alive: true });
    };
    const nx = Math.ceil((x1 - x0) / L), dx = (x1 - x0) / nx, ny = Math.ceil((y1 - y0) / L), dy = (y1 - y0) / ny;
    for (let i = 0; i < nx; i++) add("floor", x0 + (i + 0.5) * dx, y1 + T / 2, dx + 1, T, x0 + i * dx, y1, x0 + (i + 1) * dx, y1);
    for (let i = 0; i < ny; i++) {
      add("side", x0 - T / 2, y0 + (i + 0.5) * dy, T, dy + 1, x0, y0 + i * dy, x0, y0 + (i + 1) * dy);
      add("side", x1 + T / 2, y0 + (i + 0.5) * dy, T, dy + 1, x1, y0 + i * dy, x1, y0 + (i + 1) * dy);
    }
    return out;
  }

  // The pen's bowl: its lower half, solid, so the stones pile up inside it.
  function bowlBodies(x, y, R, s) {
    const n = 18, T = 14 * s, out = [];
    for (let i = 0; i < n; i++) {
      const a0 = i / n * Math.PI, a1 = (i + 1) / n * Math.PI, am = (a0 + a1) / 2;
      const ax = Math.cos(a0) * R, ay = Math.sin(a0) * R, bx = Math.cos(a1) * R, by = Math.sin(a1) * R;
      const len = Math.hypot(bx - ax, by - ay) + 2, rr = R + T / 2;
      out.push(Bodies.rectangle(x + Math.cos(am) * rr, y + Math.sin(am) * rr, len, T, {
        isStatic: true, friction: 0.5, angle: Math.atan2(by - ay, bx - ax),
        collisionFilter: { category: Elements.BOWL_CATEGORY }, // live eyes pass through; stones don't
      }));
    }
    return out;
  }

  // The hooked exit (from the sketch): an opening in the left, right or bottom wall, with a corridor behind it.
  // Local axes: u inward from the wall, v along it. Upper bar → hanging wall; lower bar → short hook.
  // Eyes go round the end of the hanging wall, up the corridor, over the hook, into the pocket, out.
  function mazePlan(frame, s, m) {
    const SZ = { H: 200, L1: 300, D: 290, L2: 150, R: 90 };   // × s
    const { x0, x1, y0, y1 } = frame, margin = 30 * s, D = SZ.D * s;
    const [lo, hi] = m.wall === "bottom" ? [x0 + margin, x1 - margin] : [y0 + margin, y1 - margin];
    const aLo = m.fv > 0 ? lo : lo + D, aHi = m.fv > 0 ? hi - D : hi;
    const anchor = aLo + m.t * (aHi - aLo);
    const at = (u, v) => {
      u *= s; v *= s;
      return m.wall === "left" ? [x0 + u, anchor + m.fv * v] : m.wall === "right" ? [x1 - u, anchor + m.fv * v] : [anchor + m.fv * v, y1 - u];
    };
    const local = [[0, 0, SZ.L1, 0], [SZ.L1, 0, SZ.L1, SZ.D], [0, SZ.H, SZ.L2, SZ.H], [SZ.L2, SZ.H, SZ.L2, SZ.H - SZ.R]];
    const lines = local.map(([u1, v1, u2, v2]) => [...at(u1, v1), ...at(u2, v2)]);
    const g = [anchor, anchor + m.fv * SZ.H * s].sort((p, q) => p - q);
    return { wall: m.wall, lines, a: g[0], b: g[1], out: at(0, SZ.H / 2) };
  }

  // Tall exit walls leaning outward — a trapezoid  /    \  — so eyes have to be thrown in.
  function funnelWalls(exitX, exitW, y1, h, flare, s) {
    const t = 5 * s, out = [];
    for (const side of [-1, 1]) {
      const ax = exitX + side * exitW / 2, bx = ax + side * flare;
      const v = [{ x: ax, y: y1 }, { x: bx, y: y1 - h }, { x: bx + side * t, y: y1 - h }, { x: ax + side * t, y: y1 }];
      const cx = v.reduce((a, p) => a + p.x, 0) / 4, cy = v.reduce((a, p) => a + p.y, 0) / 4;
      out.push(Bodies.fromVertices(cx, cy, [v], { isStatic: true, friction: 0.2, collisionFilter: { category: Elements.WALL_CATEGORY } }));
    }
    return out;
  }

  function buildRoom(index, layout) {
    const def = ROOMS[index];
    const frame = layoutFrame();
    const { x0, x1, y0, y1, w, h } = frame;
    const s = h / 590;
    const engine = Engine.create({ positionIterations: 8, velocityIterations: 6 });
    engine.gravity.y = (def.gravity ?? 1) * layout.mood.gravity;

    const wall = (xa, ya, xb, yb) => Bodies.rectangle((xa + xb) / 2, (ya + yb) / 2, xb - xa, yb - ya, {
      isStatic: true, friction: 0.2, restitution: def.pong ? 1 : 0, collisionFilter: { category: Elements.WALL_CATEGORY },
    });
    const exitW = 110 * s;
    const exitX = layout.exit == null ? null : x0 + w * layout.exit;
    const maze = layout.maze ? mazePlan(frame, s, layout.maze) : null;
    const T = 6 * s;
    const mazeBodies = maze ? maze.lines.map(([xa, ya, xb, yb]) => wall(Math.min(xa, xb) - T / 2, Math.min(ya, yb) - T / 2, Math.max(xa, xb) + T / 2, Math.max(ya, yb) + T / 2)) : [];
    const pieces = def.breakable ? breakablePieces(frame, s) : null;
    const floor = pieces ? pieces.filter((p) => p.kind === "floor").map((p) => p.body)
      : exitX == null
      ? maze && maze.wall === "bottom" ? [wall(x0, y1, maze.a, y1 + WALL), wall(maze.b, y1, x1, y1 + WALL)] : [wall(x0, y1, x1, y1 + WALL)]
      : [wall(x0, y1, exitX - exitW / 2, y1 + WALL), wall(exitX + exitW / 2, y1, x1, y1 + WALL),
        // A low lip on each side of the exit: eyes have to fall in, not roll in
        // off the pile on the floor.
        ...(def.exitWall ? funnelWalls(exitX, exitW, y1, def.exitWall.h * s, def.exitWall.flare * s, s)
          : [wall(exitX - exitW / 2 - LIP_W * s, y1 - LIP * s, exitX - exitW / 2, y1),
            wall(exitX + exitW / 2, y1 - LIP * s, exitX + exitW / 2 + LIP_W * s, y1)])];
    if (pieces) Composite.add(engine.world, pieces.filter((p) => p.kind === "side").map((p) => p.body));
    else if (!def.pong) {
      const L = maze && maze.wall === "left", Rr = maze && maze.wall === "right";
      Composite.add(engine.world, L ? [wall(x0 - WALL, y0 - WALL, x0, maze.a), wall(x0 - WALL, maze.b, x0, y1 + WALL)] : [wall(x0 - WALL, y0 - WALL, x0, y1 + WALL)]);
      Composite.add(engine.world, Rr ? [wall(x1, y0 - WALL, x1 + WALL, maze.a), wall(x1, maze.b, x1 + WALL, y1 + WALL)] : [wall(x1, y0 - WALL, x1 + WALL, y1 + WALL)]);
    }
    Composite.add(engine.world, mazeBodies);
    Composite.add(engine.world, floor);

    const elements = layout.elements.map((spec) => fitInside(spec, frame, s));
    for (const el of elements) Composite.add(engine.world, [...el.bodies, ...el.constraints]);

    const hole = layout.hole;
    const room = {
      index, def, frame, s, engine, wall, floor, pieces, maze, elements,
      grabbables: elements.flatMap((el) => el.handles || [el]),   // a beam is grabbed by its ends
      holeX: hole == null ? null : x0 + w * hole, holeW: 100 * s, holes: [], top: [],
      // A second player opens a second hole: the mirror of the first, or 30 % along.
      hole2X: hole == null ? null : x0 + w * (Math.abs(hole - 0.5) > 0.15 ? 1 - hole : hole < 0.5 ? hole + 0.3 : hole - 0.3),
      exitX, exitW, lip: (def.exitWall ? def.exitWall.h : LIP) * s, flare: (def.exitWall ? def.exitWall.flare : 0) * s, mood: layout.mood, gravityBase: engine.gravity.y,
      shapes: [], spawned: 0, spawnT: 0, acc: 0, state: "play", t: 0, floorOpen: false,
      flocking: !!def.flock, nextIndex: null,
    };
    setHoles(room, 1);

    if (def.pong) room.goal = Pong.setup(room);
    else if (def.eyes) room.goal = Eyes.setup(room, def.eyes, def.spare);
    else if (def.pen) {
      room.pens = [layout.pen, layout.pen2].filter(Boolean).map((q) => Elements.pen(x0 + w * q[0], y0 + h * q[1], s, def.pen.r, def.pen.need));
      room.goal = room.pens.length > 1 ? Elements.pens(room.pens) : room.pens[0];
      room.bowl = room.pens.flatMap((p) => bowlBodies(p.x, p.y, p.R, s));
      Composite.add(engine.world, room.bowl);
    }
    else if (def.breakable) room.goal = Elements.escape(frame, s, def.breakable);
    else if (def.maze) room.goal = Elements.escape(frame, s, def.maze.need);
    else room.goal = Elements.exit(exitX, y1, s, def.exit, exitW);

    Events.on(engine, "collisionStart", (ev) => {
      for (const pair of ev.pairs) {
        const a = pair.bodyA.parent, b = pair.bodyB.parent;
        impact(room, pair, a, b);
        const bump = a.plugin.bumper ? a : b.plugin.bumper ? b : null;
        const other = bump === a ? b : a;
        if (!bump || other.isStatic) continue;
        const dx = other.position.x - bump.position.x, dy = other.position.y - bump.position.y;
        const d = Math.hypot(dx, dy) || 1;
        Body.setVelocity(other, { x: dx / d * 9 * s, y: dy / d * 9 * s });
        bump.plugin.bumper.flash = 1;
        if (room === active) Sound.ping(bump.position.x);
      }
    });
    return room;
  }

  // Every load is different: hole, exit and pen anywhere (exit far from the
  // hole); core elements anywhere at 60–160 % size; others may change kind or
  // be left out; 0–1 extras of the room's own kinds; and a "mood" (shape
  // size, stream rate, gravity). Elements keep clear of each other, of the
  // stream under the hole, the column above the exit and the pen.
  function randomLayout(def) {
    const R = def.random || {};
    const pool = R.pool || [...new Set(def.elements.map((e) => e.type))].filter((t) => t !== "beam");
    const area = R.area || [0.1, 0.9, 0.2, 0.85];
    const away = (from, gap, lo, hi) => {
      let x = rnd(lo, hi);
      for (let i = 0; i < 50 && from != null && Math.abs(x - from) < gap; i++) x = rnd(lo, hi);
      return x;
    };
    const maze = def.maze ? { wall: pick(["left", "right", "bottom"]), fv: pick([-1, 1]), t: Math.random() } : null;
    const hole = def.hole === false ? null : maze && maze.wall === "left" ? rnd(0.45, 0.9) : maze && maze.wall === "right" ? rnd(0.1, 0.55) : rnd(0.1, 0.9);
    const edge = def.exitWall ? 0.2 : 0.08; // a tall funnel needs room beside it
    const exit = def.exit ? away(hole, EXIT_GAP, edge, 1 - edge) : null;
    const pen = def.pen ? [away(hole, 0.25, 0.2, 0.8), rnd(0.4, 0.75)] : null;
    const pen2 = def.pen && def.pen.count === 2 ? [away(pen[0], 0.3, 0.2, 0.8), rnd(0.4, 0.75)] : null;
    const mood = { size: rnd(0.7, 1.3), every: rnd(0.75, 1.3), gravity: def.gravity === 0 ? 1 : rnd(0.8, 1.2) };

    const placed = [];
    if (hole != null) placed.push({ at: [hole, 0.12], size: 0.8 });
    if (exit != null) for (const y of [0.55, 0.75, 0.95]) placed.push({ at: [exit, y], size: 0.8 });
    if (maze) {   // keep other elements out of the hooked corridor
      const fr = layoutFrame(), plan = mazePlan(fr, fr.h / 590, maze);
      for (const [x1_, y1_, x2_, y2_] of plan.lines) {
        const n = Math.max(1, Math.round(Math.hypot(x2_ - x1_, y2_ - y1_) / (70 * fr.h / 590)));
        for (let k = 0; k <= n; k++) placed.push({ at: [(x1_ + (x2_ - x1_) * k / n - fr.x0) / fr.w, (y1_ + (y2_ - y1_) * k / n - fr.y0) / fr.h], size: 1.6 });
      }
    }
    if (pen) placed.push({ at: pen, size: 2.2 });
    if (pen2) placed.push({ at: pen2, size: 2.2 });
    const clear = (at, size) => placed.every((p) =>
      Math.hypot((p.at[0] - at[0]) * 1.8, p.at[1] - at[1]) > MIN_GAP * (size + p.size) / 2);
    const place = (spot, size) => {
      let at = spot();
      for (let i = 0; i < 40 && !clear(at, size); i++) at = spot();
      placed.push({ at, size });
      return at;
    };
    const anywhere = () => [rnd(area[0], area[1]), rnd(area[2], area[3])];
    const argsFor = (type) => (RANDOM_ARGS[type] ? RANDOM_ARGS[type]() : []);
    const sizeFor = (type, lo, hi) => Math.max(MIN_SIZE[type] || 0, rnd(lo, hi));
    const towardExit = exit == null ? 1 : Math.sign(exit - (hole ?? 0.5)) || 1;

    const out = [];
    for (const spec of def.elements) {
      if (!spec.core) {
        if (Math.random() < SKIP) continue;
        const type = Math.random() < SWAP && pool.length ? pick(pool) : spec.type;
        const size = sizeFor(type, 0.6, 1.6);
        out.push({ type, at: place(anywhere, size), args: argsFor(type), size });
        continue;
      }
      const size = sizeFor(spec.type, 0.6, 1.6);
      let args = spec.args || argsFor(spec.type);
      let spot = anywhere;
      if (spec.at === "hole") {
        placed.shift(); // it sits in the stream
        spot = () => [hole, Math.max(0.15, Math.min(0.6, spec.y + rnd(-0.08, 0.08)))];
      } else if (spec.at === "exit" && exit != null) {
        spot = () => [exit - towardExit * rnd(0.14, 0.22), rnd(0.55, 0.75)];
        args = [towardExit * rnd(0.28, 0.5)]; // +angle: right end lower
      }
      if (spec.wrongWay && exit != null) {
        if (spec.type === "beam") args = [args[0], -towardExit * rnd(0.15, 0.6)];
        if (spec.type === "belt") args = [-towardExit, args[1]];
      }
      if (spec.towardExit && spec.type === "belt") args = [towardExit, args[1]];
      out.push({ type: spec.type, at: place(spot, size), args, size });
    }
    const [lo, hi] = R.extra || [0, 1];
    for (let n = lo + Math.floor(Math.random() * (hi - lo + 1)); n > 0 && pool.length; n--) {
      const type = pick(pool), size = sizeFor(type, 0.6, 1.5);
      out.push({ type, at: place(anywhere, size), args: argsFor(type), size });
    }
    return { hole, exit, maze, pen, pen2, mood, elements: out };
  }

  // The top edge, with a gap per hole (none for the hockey court).
  function setHoles(room, n) {
    const { frame: f, holeW } = room;
    room.holes = room.holeX == null ? [] : n === 2 ? [room.holeX, room.hole2X] : [room.holeX];
    Composite.remove(room.engine.world, room.top);
    const xs = [f.x0 - WALL];
    for (const g of [...room.holes].sort((a, b) => a - b)) xs.push(g - holeW / 2, g + holeW / 2);
    xs.push(f.x1 + WALL);
    room.top = [];
    for (let i = 0; i < xs.length; i += 2) room.top.push(room.wall(xs[i], f.y0 - WALL, xs[i + 1], f.y0));
    Composite.add(room.engine.world, room.top);
  }

  // Everything an element can reach (whole swing circle for pivoting ones).
  function extent(el) {
    const b = el.bounds();
    if (!SWINGS.includes(el.type)) return b;
    const p = el.getPos();
    const r = Math.max(...[[b.minX, b.minY], [b.maxX, b.minY], [b.minX, b.maxY], [b.maxX, b.maxY]]
      .map(([x, y]) => Math.hypot(x - p.x, y - p.y)));
    return { minX: p.x - r, minY: p.y - r, maxX: p.x + r, maxY: p.y + r };
  }

  // Build an element fully inside the frame: shrink it if too big, shift it in.
  function fitInside(spec, frame, s) {
    const m = 12 * s;
    let el;
    for (let i = 0; i < 4; i++) {
      el = Elements.make(spec, frame);
      const b = extent(el);
      const k = Math.min(1, (frame.w - 2 * m) / (b.maxX - b.minX), (frame.h - 2 * m) / (b.maxY - b.minY));
      if (k < 0.98) { spec = { ...spec, size: (spec.size || 1) * k * 0.95 }; continue; }
      const dx = b.minX < frame.x0 + m ? frame.x0 + m - b.minX : b.maxX > frame.x1 - m ? frame.x1 - m - b.maxX : 0;
      const dy = b.minY < frame.y0 + m ? frame.y0 + m - b.minY : b.maxY > frame.y1 - m ? frame.y1 - m - b.maxY : 0;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return el;
      spec = { ...spec, at: [spec.at[0] + dx / frame.w, spec.at[1] + dy / frame.h] };
    }
    return el;
  }

  function destroyRoom(room) {
    Events.off(room.engine);
    Composite.clear(room.engine.world, false);
    Engine.clear(room.engine);
  }

  function spawn(room) {
    const { s, holeW, frame, def } = room;
    const x = room.holes[room.spawned % room.holes.length] + (Math.random() - 0.5) * holeW * 0.4;
    const y = frame.y0 - 30 * s;
    let b;
    if (def.falling === "fish") {
      b = Flock.make(x, y, s);
      Body.setVelocity(b, { x: (Math.random() - 0.5) * 2 * s, y: 3 * s });
    } else {
      const [lo, hi] = Eyes.E.SIZE;
      // Team, lodestone: some eyes are heavy — only both magnets together lift them, and they count double.
      const heavy = room.team && def.attract && Math.random() < Powers.W.HEAVY_CHANCE;
      const r = heavy ? hi * Powers.W.HEAVY_SIZE * s : (lo + Math.pow(Math.random(), 1.4) * (hi - lo)) * s; // medusa's sizes, in every room
      b = Eyes.ball(x, y, r, { restitution: 0.35, friction: 0.1 });
      if (heavy) b.plugin.heavy = true;
    }
    Composite.add(room.engine.world, b);
    room.shapes.push(b);
    room.spawned++;
    while (room.shapes.length > (def.max || MAX_SHAPES)) Composite.remove(room.engine.world, room.shapes.shift());
  }

  // Remove shapes that left the screen; fade ones resting on the floor.
  function cull(room, dt) {
    const H = window.innerHeight, W = window.innerWidth;
    const fades = !room.flocking && !room.pong && !room.def.eyes && !room.floorOpen;
    const floorY = room.frame.y1, near = 40 * room.s, slow = REST_SPEED * room.s;
    room.shapes = room.shapes.filter((b) => {
      b.plugin.fade = 0;
      if (fades) {
        const resting = b.position.y > floorY - near && b.position.y < floorY && b.speed < slow;
        b.plugin.rest = resting ? (b.plugin.rest || 0) + dt : Math.max(0, (b.plugin.rest || 0) - dt);
        b.plugin.fade = Math.max(0, (b.plugin.rest - REST_TIME) / FADE_TIME);
      }
      const out = b.plugin.fade >= 1 ||
        b.position.y > H + 100 || b.position.y < -150 || b.position.x < -100 || b.position.x > W + 100;
      if (out) Composite.remove(room.engine.world, b);
      return !out;
    });
  }

  // Impact sound; only the room being played makes noise.
  function impact(room, pair, a, b) {
    if (room !== active || (a.isStatic && b.isStatic)) return;
    const s = room.s;
    const strength = (Math.hypot(a.velocity.x - b.velocity.x, a.velocity.y - b.velocity.y) - 1.2 * s) / (9 * s);
    if (strength <= 0) return;
    const mover = a.isStatic ? b : !b.isStatic && b.area < a.area ? b : a;
    const other = mover === a ? b : a;
    const against = !other.isStatic ? "shape" : other.collisionFilter.category === Elements.WALL_CATEGORY ? "wall" : "element";
    const at = pair.collision.supports?.[0] || mover.position;
    Sound.hit(at.x, Math.sqrt(mover.area / Math.PI) / s, strength, against);
  }

  function openFloor(room) {
    if (room === active) { Sound.open(); Render.shake(4); }
    Composite.remove(room.engine.world, room.floor);
    if (room.bowl) Composite.remove(room.engine.world, room.bowl);
    room.floorOpen = true;
    room.flocking = false;
    room.engine.gravity.x = 0;
    room.engine.gravity.y = 1;
    for (const b of room.shapes) { b.frictionAir = 0.01; b.plugin.caught = false; }
  }

  // Finish a room: show the goal for `hold` s, open the floor, then go to
  // `next` (null = the following room).
  function endRoom(room, next, hold = COMPLETE_HOLD) {
    if (room.state !== "play") return;
    room.state = "complete";
    room.t = COMPLETE_HOLD - hold;
    room.nextIndex = next;
  }

  function stepRoom(room, dt, pointers, interactive, dry = false) {
    const playing = interactive && room.state === "play";
    if ((playing || dry) && spawning && room.holeX != null && (!room.def.total || room.spawned < room.def.total)) {
      const every = room.def.every * room.mood.every;
      for (room.spawnT += dt; room.spawnT >= every; room.spawnT -= every) spawn(room);
    }

    const pen = room.def.pen ? room.pens : null;
    for (room.acc += dt; room.acc >= STEP; room.acc -= STEP) {
      if (playing && room.def.grab !== false) Grab.step();
      if (room.flocking) Flock.step(room.shapes, room.s, interactive ? pointers : [], room.frame, pen);
      if (room.pong) Pong.step(room, interactive ? pointers : [], playing);
      if (playing) Powers.step(room, pointers);
      if (room.def.eyes && !room.floorOpen) Eyes.physics(room, interactive ? pointers : []);
      for (const el of room.elements) if (el.step) el.step(room.shapes);
      Engine.update(room.engine, STEP * 1000);
      if (room.pong) Pong.after(room, playing);
    }
    if (playing) Powers.update(room, pointers, dt);
    if (playing && room.def.eyes) Eyes.update(room, pointers, dt);
    else if (!room.def.eyes) Eyes.look(room, interactive ? pointers : [], dt);
    cull(room, dt);

    room.t += dt;
    const goal = room.goal;
    if (room.state === "play") {
      const before = goal.filled;
      const done = goal.count(room.shapes) >= goal.need;
      if (interactive && goal.filled > before && !room.pong) {
        if (pen) { Sound.caught(goal.x, goal.filled); Render.ring(room, goal.x, goal.y, goal.R); }
        else { Sound.exit(goal.x, goal.filled); Render.ring(room, goal.x, room.frame.y1, goal.w * 0.6); }
      }
      if (done) { if (interactive) Sound.complete(); endRoom(room, null); }
    } else if (room.state === "complete") {
      if (room.t >= COMPLETE_HOLD) { openFloor(room); room.state = "open"; room.t = 0; }
    } else if (room.state === "open") {
      goal.dropV += 1800 * room.s * dt;  // the goal's outline falls too
      goal.drop += goal.dropV * dt;
      if (room.t >= OPEN_TIME && !slide) startSlide();
    }
  }

  // ---------- room switching: ‹ dice › above the top-left corner ----------
  // Stare at the dice (random room) or an arrow (previous / next). A look only
  // counts above the frame, and only for the nearest of the three; look away
  // before the same one can fire again.

  function diceBox() {
    const f = active.frame, size = 24 * active.s;
    return { x: f.x0 + 30 * active.s, y: f.y0 - 26 * active.s, size };
  }

  function arrowBox(dir) {
    const d = diceBox();
    return { x: d.x + dir * 30 * active.s, y: d.y, size: 16 * active.s };
  }

  function updateSwitching(pointers, dt) {
    if (dice.rolling > 0) {
      dice.rolling -= dt;
      dice.flip = (dice.flip || 0) - dt;
      if (dice.flip <= 0) { dice.flip = 0.08; dice.face = 1 + Math.floor(Math.random() * Math.max(6, ROOMS.length)); Sound.dice(); }
      if (dice.rolling <= 0) { dice.face = dice.target + 1; endRoom(active, dice.target, 0.2); }
      return;
    }
    const targets = [[dice, diceBox()], ...arrows.map((a) => [a, arrowBox(a.dir)])];
    if (slide || active.state !== "play" || ROOMS.length < 2) { for (const [t] of targets) t.t = 0; return; }
    dice.face = roomIndex + 1;

    // Which target each pointer is looking at: the nearest, within reach.
    const looked = new Set();
    for (const p of pointers) {
      if (p.y >= active.frame.y0) continue;
      let best = null, bestD = Infinity;
      for (const [t, b] of targets) {
        const d = Math.hypot(p.x - b.x, p.y - b.y);
        if (d < b.size / 2 + STARE_PAD && d < bestD) { best = t; bestD = d; }
      }
      if (best) looked.add(best);
    }
    for (const [t] of targets) {
      if (!looked.has(t)) { t.locked = false; t.t = Math.max(0, t.t - dt * 3); continue; }
      if (t.locked || (t.t += dt) < STARE_DWELL) continue;
      t.t = 0;
      t.locked = true;
      if (t === dice) {
        dice.rolling = DICE_ROLL;
        dice.target = pick(ROOMS.map((_, i) => i).filter((i) => i !== roomIndex));
      } else {
        endRoom(active, (roomIndex + t.dir + ROOMS.length) % ROOMS.length, 0.2);
      }
    }
  }

  // ---------- transitions ----------

  function startSlide() {
    Grab.reset();
    leaving = active;
    roomIndex = leaving.nextIndex ?? (roomIndex + 1) % ROOMS.length;
    active = createRoom(roomIndex);
    Sound.setRoom(roomIndex);
    slide = { t: 0 };
  }

  function goTo(index) {
    if (leaving) destroyRoom(leaving);
    if (active) destroyRoom(active);
    leaving = null; slide = null;
    roomIndex = index;
    Grab.reset();
    active = createRoom(roomIndex);
    Sound.setRoom(roomIndex);
  }

  const easeInOutQuad = (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);

  function clampToFrame(p) {
    const f = active.frame, m = 40 * active.s;
    return { x: Math.max(f.x0 + m, Math.min(f.x1 - m, p.x)), y: Math.max(f.y0 + m, Math.min(f.y1 - m, p.y)) };
  }

  // ---------- loop ----------

  // The loop always goes on: a frame that throws is reported and skipped, so a
  // self-standing installation never freezes on one bad frame.
  let frameError = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    try {
      const pointers = BoardTracking.update();
      players(BoardTracking.events(), dt);
      tick(dt, pointers);
    } catch (e) {
      if (frameError++ < 3) console.error("frame skipped:", e);
    }
  }

  // Players join and leave on their own (shared/tracking.js): a ripple and a
  // sound mark each; nobody for IDLE_RESET s → back to room 1 for the next visitor.
  let cues = [], idleT = 0, idleDone = true;
  function players(events, dt) {
    for (const e of events) {
      if (e.type === "move") { Grab.rename(e.from, e.id); continue; }
      if (e.type === "leave") Grab.forget(e.id);
      cues.push({ ...e, t: 0 });
      if (e.type === "join") Sound.join(e.x); else Sound.leave(e.x);
      if (e.type === "join") idleDone = false;
    }
    for (const c of cues) c.t += dt / CUE_TIME;
    cues = cues.filter((c) => c.t < 1);
    idleT = BoardTracking.players() ? 0 : idleT + dt;
    if (idleT > IDLE_RESET && !idleDone) { idleDone = true; Grab.reset(); goTo(0); }
  }

  function tick(dt, pointers) {
    const views = [];
    if (slide) {
      slide.t += dt;
      const k = easeInOutQuad(Math.min(1, slide.t / SLIDE_TIME)), H = window.innerHeight;
      stepRoom(leaving, dt, [], false);
      views.push({ room: leaving, dy: -k * H }, { room: active, dy: (1 - k) * H });
      if (slide.t >= SLIDE_TIME) { destroyRoom(leaving); leaving = null; slide = null; }
    } else {
      if (active.state === "play" && active.def.grab !== false) Grab.update(active.grabbables, pointers, dt, clampToFrame);
      // Multiplayer opens a second hole; back to single player closes it.
      if (active.holeX != null && active.state === "play") {
        const want = BoardTracking.players() >= 2 ? 2 : 1;
        if (want !== active.holes.length) setHoles(active, want);
      }
      active.team = Math.max(BoardTracking.players(), pointers.length) >= 2;   // two players: the team moves switch on
      stepRoom(active, dt, pointers, true);
      views.push({ room: active, dy: 0 });
    }
    updateSwitching(pointers, dt);

    Render.draw(ctx, {
      views, active, pointers, cues, players: BoardTracking.players(), debug, roomIndex, roomCount: ROOMS.length,
      dice: { ...diceBox(), face: dice.face, t: dice.t / STARE_DWELL, rolling: dice.rolling > 0 },
      arrows: arrows.map((a) => ({ ...arrowBox(a.dir), dir: a.dir, t: a.t / STARE_DWELL })),
    });
  }

  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (k === " ") { spawning = !spawning; e.preventDefault(); }
    if (k === "r") goTo(roomIndex);
    if (k === "n" && !slide) endRoom(active, null, 0);
    if (k === "i") debug = !debug;
    if (k === "p") BoardTracking.toggleDuo();
    if (k === "m") Sound.toggle();
    if (k >= "1" && k <= String(Math.min(9, ROOMS.length))) goTo(Number(k) - 1);
    if (k === "0" && ROOMS.length >= 10) goTo(9);
  });

  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { sizeCanvas(); goTo(roomIndex); }, 200);
  });

  // Start once the saved settings (settings.json) are in.
  (window.Settings ? Settings.ready : Promise.resolve()).then(() => {
    sizeCanvas();
    goTo(0);
    requestAnimationFrame(frame);
  });

  // Console handle. advance() runs the simulation synchronously (for testing
  // in a hidden tab, where requestAnimationFrame is paused).
  window.gazeboard = {
    get room() { return active; },
    get sliding() { return !!slide; },   // PetrifEye: the hints wait while rooms slide
    goTo,
    advance(seconds, pointersFn = () => []) {
      for (let i = 0; i < seconds * 60; i++) tick(1 / 60, pointersFn(active));
    },
  };
})();
