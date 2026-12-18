// Eyes. In every room the falling shapes are eyes that blink and watch the
// gaze; the exit turns them to stone.
//
// Medusa (room 1): a fixed number of eyes appear in the room, wander, blink, follow
// your gaze with their pupils and dodge it up close — follow one. Stare at an
// eye and it becomes a rough stone that drops; a stone stared at by an eye
// nearby wakes up as an eye again. Goal: every eye to stone.
// Team (two players): hold & strike. Player 1 petrifies as always. Player 2
// only holds: their gaze carries a hold radius (a dotted outline) that freezes
// every eye inside it (no dodging, lids open, a thick outline), so player 1
// can strike them; player 2 never petrifies. Alone (or when p1 leaves and p2
// becomes p1) nothing changes.
(function () {
  const { Bodies, Body, Composite } = Matter;
  // PetrifEye: the textures sit beside this file, wherever the page is.
  const HERE = document.currentScript ? new URL(".", document.currentScript.src).href : "";

  const E = {
    SIZE: [20, 46],       // eye radius range, px (× s): mostly small, a few big
    LEVEL: 0.0008,        // how quickly a floating eye rights itself after a bump (the tilt lingers)
    LEAN_MAX: 0.6,        // rad (≈ 35°): a floating eye never leans further than this — never on end
    LEAN: 0.0006,         // how much an eye leans into its sideways drift
    SPIN_MAX: 0.06,       // rad/step: fastest an eye turns
    SPIN_DAMP: 0.97,      // turning kept per step (0.8 while stared at)
    DRIFT: 0.03,          // wander, px/step² (× s)
    MAX_SPEED: 1.2,       // px/step (× s)
    SHY: 0.006,           // push away from a gaze within SHY_RADIUS, px/step² (× s)
    DODGE: 0.06,          // much stronger push when a gaze is within DODGE_RADIUS — follow an eye to catch it
    DODGE_RADIUS: 70,     // px (× s)
    WANDER: 0.012,        // pull toward the eye's own wandering spot, px/step² (× s)
    WANDER_TIME: [3, 8],  // s before an eye picks a new spot
    EXPLORE: 5,           // spots an eye considers when it picks a new one; it takes the emptiest (1 = any)
    SPACE: 2.6,           // eyes keep this many times their sizes apart…
    SPACE_PUSH: 0.02,     // …pushed apart this strongly, px/step² (× s) (0 = they may crowd)
    SHY_RADIUS: 160,      // px (× s)
    EDGE: 60,             // px (× s) soft walls
    STARE_TIME: 1.0,      // s of looking to turn an eye to stone
    STARE_PAD: 12,        // px (× s) around the eye that counts as looking at it
    STARE_DECAY: 2,       // the stare drains this many times faster than it fills
    AURA: 100,            // px (× s): team — player 2's hold radius
    AURA_GROW: 0.6,       // s for the aura to open when player 2 joins
    HOLD_MARGIN: 0.4,     // an eye is held once its centre is within the aura + this × its size
    HOLD_DAMP: 0.6,       // speed a held eye keeps per step (it freezes quickly)
    FALL: 0.35,           // stone gravity, px/step² (× s)
    BLINK: [2, 7],        // s between blinks
    APPEAR: 0.35,         // s between eyes appearing at the start
    EYE_REACH: 180,       // px (× s): an eye this close to a stone stares at it…
    EYE_WAKE: 4,          // …and wakes it after this many s
    DISTRACT: 200,        // px (× s): a gaze this close draws the eye's attention instead
    RESCUE: 0.3,          // chance a wandering eye heads for a spot just above a stone
    APPEAR_CLEAR: 160,    // px (× s) an eye appears away from any gaze
  };
  const TAU = Math.PI * 2;
  const GAP = 6; // px: the black gap around each eye / stone where they touch
  const rnd = (a, b) => a + Math.random() * (b - a);

  // An almond-shaped body (the open eye's outline), so eyes tumble, tip and
  // spin like any other shape.
  function almondBody(x, y, r, opts) {
    const n = 6, verts = [];
    for (let i = 0; i < n; i++) { const t = i / n; verts.push({ x: r * (2 * t - 1), y: -2 * t * (1 - t) * r }); }
    for (let i = 0; i < n; i++) { const t = i / n; verts.push({ x: r * (1 - 2 * t), y: 2 * t * (1 - t) * r }); }
    return Bodies.fromVertices(x, y, [verts], opts);
  }

  // Every eye its own: how open, iris size, a dot or slit pupil,
  // a second iris ring.
  function style() {
    return {
      open: rnd(0.45, 0.8), iris: rnd(0.28, 0.5),
      slit: Math.random() < 0.25, ring: Math.random() < 0.3,
    };
  }

  function make(x, y, s, r) {
    r = r || (E.SIZE[0] + Math.pow(Math.random(), 1.4) * (E.SIZE[1] - E.SIZE[0])) * s;
    const b = almondBody(x, y, r, { frictionAir: 0.02, friction: 0.4, restitution: 0.6 }); // grippy: bumps make it spin
    b.plugin.eye = { r, style: style(), stare: 0, blink: rnd(...E.BLINK), lid: 0, look: { x: 0, y: 0 }, spot: null, spotT: 0 }; // lid 0: opens
    return b;
  }

  // A falling eye for the machine rooms: an ordinary round body that blinks
  // and watches the gaze (see look); the exit turns it to stone.
  function ball(x, y, r, opts) {
    return dress(almondBody(x, y, r, opts), r);
  }

  // Make any body an eye (hockey's round puck).
  function dress(b, r) {
    b.plugin.eye = { r, style: style(), stare: 0, blink: rnd(...E.BLINK), lid: 1, look: { x: 0, y: 0 } };
    return b;
  }

  // Blink, and turn the pupil toward the nearest gaze (or `at`).
  function blinkAndLook(b, pointers, dt, at) {
    const e = b.plugin.eye;
    e.blink -= dt;
    if (e.blink < 0) { e.lid = Math.max(0, e.lid - dt * 12); if (e.blink < -0.15) e.blink = rnd(...E.BLINK); }
    else e.lid = Math.min(1, e.lid + dt * 8);
    if (!at) {
      let nd = Infinity;
      for (const p of pointers) { const d = Math.hypot(p.x - b.position.x, p.y - b.position.y); if (d < nd) { at = p; nd = d; } }
    }
    const d = at ? Math.hypot(at.x - b.position.x, at.y - b.position.y) || 1 : 1;
    const tx = at ? (at.x - b.position.x) / d : 0, ty = at ? (at.y - b.position.y) / d : 0;
    e.look.x += (tx - e.look.x) * 0.1; e.look.y += (ty - e.look.y) * 0.1;
  }

  const easeOutCubic = (k) => 1 - Math.pow(1 - k, 3);

  // Player 2's hold radius (team): a still, dotted outline around the gaze that
  // melts (metaball) into a bulge around every eye it's holding — stones drop out.
  const HOLD_BULGE = 10;   // px around a held eye that its bulge reaches
  function drawAura(ctx, room) {
    const a = room.aura;
    if (!a || a.r < 4) return;
    const centre = { x: a.x, y: a.y, R: a.r }, k = Math.min(1, a.r / (E.AURA * room.s));   // bulges grow with the aura
    const held = room.shapes.filter((b) => b.plugin.eye && b.plugin.eye.held)
      .map((b) => ({ x: b.position.x, y: b.position.y, R: (b.plugin.eye.r + HOLD_BULGE) * k }));
    Render.blob(ctx, [centre, ...held], [centre]);
  }

  // Every room but medusa: the falling eyes just blink and watch.
  function look(room, pointers, dt) {
    for (const b of room.shapes) if (b.plugin.eye && !b.plugin.stone && !b.plugin.exited) blinkAndLook(b, pointers, dt);
  }


  // ---- Stone textures: photo images, clipped inside each stone's outline ----
  const TEX = Array.from({ length: 7 }, (_, i) => { const im = new Image(); im.src = `${HERE}textures/stone_${i + 1}.jpg`; return im; });

  // Each stone: which image, and which part of it.
  const texLook = () => ({ img: Math.floor(Math.random() * TEX.length), ox: rnd(0.3, 0.6), oy: rnd(0.4, 0.6), sc: rnd(0.9, 1.5) });

  // Fill the current path's inside with the stone's texture, turned with the body.
  function fillTexture(ctx, x, y, angle, r, look) {
    const im = TEX[look.img];
    if (!im.complete || !im.naturalWidth) return;
    ctx.save();
    ctx.clip();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const w = r * 4 * look.sc, h = w * im.naturalHeight / im.naturalWidth;
    ctx.drawImage(im, -w * look.ox, -h * look.oy, w, h);
    ctx.restore();
  }

  // Black fill + wide black stroke of the current path: hides what's behind, leaves a gap.
  function halo(ctx) {
    ctx.save();
    ctx.fillStyle = ctx.strokeStyle = "#000";
    ctx.lineWidth = GAP;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // A rough stone outline, each one different: 6-9 corners, squat or tall.
  function roughPoly(r) {
    const n = 6 + Math.floor(Math.random() * 4), ay = rnd(0.6, 0.95), rot = rnd(0, TAU), verts = [];
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU + rnd(-0.25, 0.25);
      verts.push({ x: Math.cos(a) * r * rnd(0.75, 1.1), y: Math.sin(a) * r * ay * rnd(0.75, 1.1) });
    }
    return verts;
  }

  function swap(room, from, to) {
    Composite.remove(room.engine.world, from);
    Composite.add(room.engine.world, to);
    room.shapes[room.shapes.indexOf(from)] = to;
  }

  // A stone wakes up as an eye again, and floats up.
  function eyeFrom(room, st) {
    const b = make(st.position.x, st.position.y, room.s, st.plugin.rock.r);
    b.plugin.eye.style = st.plugin.rock.style || b.plugin.eye.style;
    Body.setVelocity(b, { x: 0, y: -1.5 * room.s });
    swap(room, st, b);
    Sound.grab();
  }

  // A rough stone with the eye's footprint, each with its own shape and texture.
  function stoneFrom(room, b) {
    const r = b.plugin.eye.r, verts = roughPoly(r);
    const st = Bodies.fromVertices(b.position.x, b.position.y, [verts], { friction: 0.6, restitution: 0.1, frictionAir: 0.005 });
    st.plugin.stone = true;
    st.plugin.rock = { r, style: b.plugin.eye.style, look: texLook() }; // the same eye wakes up again
    Body.setVelocity(st, { x: b.velocity.x * 0.3, y: 0.5 * room.s });
    swap(room, b, st);
    Sound.stone(b.position.x);
  }

  // Per physics step: drift, shyness, soft walls; stones fall.
  function physics(room, pointers) {
    const s = room.s, f = room.frame, max = E.MAX_SPEED * s, edge = E.EDGE * s;
    for (const b of room.shapes) {
      if (b.plugin.rock) { Body.setVelocity(b, { x: b.velocity.x, y: b.velocity.y + E.FALL * s }); continue; }
      if (!b.plugin.eye) continue;
      let vx = b.velocity.x + rnd(-1, 1) * E.DRIFT * s, vy = b.velocity.y + rnd(-1, 1) * E.DRIFT * s;
      if (b.plugin.eye.held) {
        // Held (team): it freezes where it is — no dodging, no wandering.
        Body.setVelocity(b, { x: b.velocity.x * E.HOLD_DAMP, y: b.velocity.y * E.HOLD_DAMP });
        Body.setAngularVelocity(b, b.angularVelocity * 0.8);
        continue;
      }
      for (const p of pointers) {
        const dx = b.position.x - p.x, dy = b.position.y - p.y, d = Math.hypot(dx, dy);
        const k = d < E.DODGE_RADIUS * s ? E.DODGE : d < E.SHY_RADIUS * s ? E.SHY : 0;
        if (d > 1 && k) { vx += dx / d * k * s; vy += dy / d * k * s; }
      }
      const { x, y } = b.position, e = b.plugin.eye;
      // Wander: drift toward a spot of its own anywhere in the room, then pick another.
      if (!e.spot || (e.spotT -= 1 / 60) <= 0 || Math.hypot(e.spot.x - x, e.spot.y - y) < 30 * s) {
        const rocks = room.shapes.filter((o) => o.plugin.rock);
        if (rocks.length && Math.random() < E.RESCUE) {
          const t = rocks[Math.floor(Math.random() * rocks.length)].position;
          e.spot = { x: t.x + rnd(-60, 60) * s, y: Math.min(t.y - 90 * s, f.y1 - edge * 2) };
        } else {
          // Explore: of a few random spots, head for the one furthest from the other eyes.
          const others = room.shapes.filter((o) => o !== b && o.plugin.eye);
          const space = (q) => others.reduce((m, o) => Math.min(m, Math.hypot(o.position.x - q.x, o.position.y - q.y), o.plugin.eye.spot ? Math.hypot(o.plugin.eye.spot.x - q.x, o.plugin.eye.spot.y - q.y) : Infinity), Infinity);
          let best = null, bestRoom = -1;
          for (let k = 0; k < Math.max(1, E.EXPLORE); k++) {
            const q = { x: rnd(f.x0 + edge, f.x1 - edge), y: rnd(f.y0 + edge * 1.5, f.y1 - edge * 2) }, d = space(q);
            if (d > bestRoom) { best = q; bestRoom = d; }
          }
          e.spot = best;
        }
        e.spotT = rnd(...E.WANDER_TIME);
      }
      // Personal space: eyes push away from eyes that come too close.
      for (const o of room.shapes) {
        if (o === b || !o.plugin.eye) continue;
        const dx = x - o.position.x, dy = y - o.position.y, d = Math.hypot(dx, dy), gap = (e.r + o.plugin.eye.r) * E.SPACE;
        if (d > 1 && d < gap) { const k = E.SPACE_PUSH * s * (1 - d / gap); vx += dx / d * k; vy += dy / d * k; }
      }
      const gx = e.spot.x - x, gy = e.spot.y - y, gd = Math.hypot(gx, gy) || 1;
      vx += gx / gd * E.WANDER * s;
      vy += gy / gd * E.WANDER * s;
      if (x < f.x0 + edge) vx += 0.05 * s;
      if (x > f.x1 - edge) vx -= 0.05 * s;
      if (y < f.y0 + edge * 1.5) vy += 0.05 * s;
      if (y > f.y1 - edge * 2) vy -= 0.05 * s;
      const v = Math.hypot(vx, vy);
      if (v > max) { vx *= max / v; vy *= max / v; }
      Body.setVelocity(b, { x: vx, y: vy });
      // Eyes lean into their drift and when bumped, then come back level; never on end.
      const a = Math.atan2(Math.sin(b.angle), Math.cos(b.angle));   // the angle, in -π…π
      if (Math.abs(a) > E.LEAN_MAX) { Body.setAngle(b, b.angle - a + Math.sign(a) * E.LEAN_MAX); Body.setAngularVelocity(b, 0); }
      else {
        const spin = e.stare > 0 ? b.angularVelocity * 0.8 : b.angularVelocity * E.SPIN_DAMP - a * E.LEVEL + b.velocity.x * E.LEAN;
        Body.setAngularVelocity(b, Math.max(-E.SPIN_MAX, Math.min(E.SPIN_MAX, spin)));
      }
    }
  }

  // Per frame: blinking, where the pupils look, staring → stone.
  function update(room, pointers, dt) {
    const s = room.s, f = room.frame;
    // Eyes appear one by one, somewhere away from the gaze.
    if (room.eyesToCome > 0 && (room.eyeT -= dt) <= 0) {
      let x, y;
      for (let i = 0; i < 30; i++) {
        x = rnd(f.x0 + 60 * s, f.x1 - 60 * s); y = rnd(f.y0 + 60 * s, f.y1 - 120 * s);
        if (pointers.every((p) => Math.hypot(p.x - x, p.y - y) > E.APPEAR_CLEAR * s)) break;
      }
      const b = make(x, y, s);
      Composite.add(room.engine.world, b);
      room.shapes.push(b);
      room.eyesToCome--;
      room.eyeT = E.APPEAR;
    }
    // Team: player 2 only holds — their gaze never petrifies; their aura (it
    // opens when they join) holds every eye inside it still.
    const p2 = room.team && pointers.find((p) => p.id === "p2");
    const strikers = p2 ? pointers.filter((p) => p !== p2) : pointers;
    const looking = (b, r) => strikers.some((p) => Math.hypot(p.x - b.position.x, p.y - b.position.y) < r + E.STARE_PAD * s);
    room.auraT = p2 ? Math.min(1, (room.auraT || 0) + dt / E.AURA_GROW) : 0;
    room.aura = p2 ? { x: p2.x, y: p2.y, r: E.AURA * s * easeOutCubic(room.auraT) } : null;
    for (const b of room.shapes) {
      const e = b.plugin.eye;
      if (e) e.held = !!room.aura && Math.hypot(b.position.x - room.aura.x, b.position.y - room.aura.y) < room.aura.r + e.r * E.HOLD_MARGIN;
    }
    for (const b of [...room.shapes]) {
      if (b.plugin.rock) {
        // Stared at by eyes nearby, a stone wakes up.
        const k = b.plugin.rock;
        const eyes = room.shapes.filter((o) => o.plugin.eye && o.plugin.eye.target === b).length;
        k.eyeStare = eyes ? (k.eyeStare || 0) + dt * eyes : Math.max(0, (k.eyeStare || 0) - dt);
        if (k.eyeStare >= E.EYE_WAKE) eyeFrom(room, b);
        continue;
      }
      const e = b.plugin.eye;
      if (!e) continue;
      // Look at the nearest gaze — unless it's far and a stone is close:
      // then stare at the stone, to wake it.
      let nd = Infinity;
      for (const p of pointers) nd = Math.min(nd, Math.hypot(p.x - b.position.x, p.y - b.position.y));
      e.target = null;
      if (nd > E.DISTRACT * s) {
        let sd = E.EYE_REACH * s;
        for (const o of room.shapes) {
          if (!o.plugin.rock) continue;
          const d = Math.hypot(o.position.x - b.position.x, o.position.y - b.position.y);
          if (d < sd) { e.target = o; sd = d; }
        }
      }
      if (e.held) { e.target = null; e.blink = Math.max(e.blink, 0.5); }   // held: lids stay open, it stares back at player 2
      blinkAndLook(b, pointers, dt, e.target ? e.target.position : e.held ? p2 : null);
      // Being stared at?
      e.stare = looking(b, e.r) ? e.stare + dt : Math.max(0, e.stare - dt * E.STARE_DECAY);
      if (e.stare >= E.STARE_TIME) stoneFrom(room, b);
    }
  }

  // Start the room: `need` stones are the goal, and `spare` more eyes than that appear.
  function setup(room, [lo, hi], spare = 0) {
    const need = lo + Math.floor(Math.random() * (hi - lo + 1));
    room.eyesToCome = need + spare;   // more eyes than stones needed
    room.eyeT = 0.5;
    const f = room.frame, s = room.s;
    const g = {
      need, filled: 0, drop: 0, dropV: 0, x: (f.x0 + f.x1) / 2, y: f.y1,
      count(shapes) {
        g.filled = Math.min(need, shapes.filter((b) => b.plugin.rock).length);
        return g.filled;
      },
      draw(ctx) {
        const gap = 9 * s;
        ctx.lineWidth = 1.2;
        for (let i = 0; i < need; i++) {
          ctx.beginPath();
          ctx.arc(g.x - (need - 1) * gap / 2 + i * gap, f.y1 + 28 * s + g.drop, 2.4 * s, 0, TAU);
          if (i < g.filled) ctx.fill();
          ctx.stroke();
        }
      },
    };
    return g;
  }

  // An eye: almond lids, iris and pupil looking toward the gaze; the iris
  // fills with solid white while it's being stared at.
  function draw(ctx, b) {
    const e = b.plugin.eye, st = e.style, { x, y } = b.position, r = e.r, h = r * st.open * e.lid;
    const almond = () => {
      ctx.beginPath();
      ctx.moveTo(-r, 0);
      ctx.quadraticCurveTo(0, -h * 1.6, r, 0);
      ctx.quadraticCurveTo(0, h * 1.6, -r, 0);
    };
    // Drawn in the body's frame, so the eye turns as it tumbles; the pupil
    // still looks toward the gaze.
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(b.angle);
    // A black halo (fill + wide stroke) so lines of eyes behind it don't show through: a gap between touching eyes.
    ctx.save();
    ctx.fillStyle = ctx.strokeStyle = "#000";
    ctx.lineWidth = GAP;
    almond();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    almond();
    const lw = ctx.lineWidth;
    if (e.held) ctx.lineWidth = 3;   // held (team): a thick outline
    ctx.stroke();
    ctx.lineWidth = lw;
    if (e.lid > 0.2) {
      // Iris and pupil, clipped to the lids.
      almond();
      ctx.clip();
      const c = Math.cos(b.angle), sn = Math.sin(b.angle);
      const lx = e.look.x * c + e.look.y * sn, ly = -e.look.x * sn + e.look.y * c;
      const ix = lx * r * 0.35, iy = ly * r * 0.15;
      const ir = r * st.iris;
      ctx.beginPath();
      ctx.arc(ix, iy, ir, 0, TAU);
      ctx.stroke();
      // Being stared at: the iris fills up with solid white, from the middle out.
      if (e.stare > 0) {
        ctx.beginPath();
        ctx.arc(ix, iy, ir * Math.min(1, e.stare / E.STARE_TIME), 0, TAU);
        ctx.fill();
      }
      if (st.ring) {
        ctx.beginPath();
        ctx.arc(ix, iy, ir * 0.72, 0, TAU);
        ctx.stroke();
      }
      // The pupil: just a dot (or a snake's slit, a thin line).
      ctx.beginPath();
      if (st.slit) { ctx.moveTo(ix, iy - ir * 0.6); ctx.lineTo(ix, iy + ir * 0.6); ctx.stroke(); }
      else { ctx.arc(ix, iy, Math.max(1.2, r * 0.05), 0, TAU); ctx.fill(); }
    }
    ctx.restore();
    if (e.target && e.lid > 0.2) {
      // Staring at a stone: a faint dotted line to it.
      const t = e.target.position, d = Math.hypot(t.x - x, t.y - y) || 1;
      ctx.save();
      ctx.globalAlpha *= 0.5;
      ctx.setLineDash([1.5, 6]);
      ctx.beginPath();
      ctx.moveTo(x + (t.x - x) / d * r, y + (t.y - y) / d * r);
      ctx.lineTo(t.x, t.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  // An eye turned to stone in the other rooms (through the exit, or the stone room):
  // a rough outline around its body, fixed per eye.
  function drawStone(ctx, b) {
    const { x, y } = b.position, k = b.plugin.rough || (b.plugin.rough = Array.from({ length: 7 }, () => rnd(0.82, 1.08)));
    const r = Math.max(...b.vertices.map((v) => Math.hypot(v.x - x, v.y - y))); // grows with a petrified (scaled) eye
    const c = Math.cos(b.angle), sn = Math.sin(b.angle);
    ctx.beginPath();
    k.forEach((m, i) => {
      const a = i / k.length * TAU, lx = Math.cos(a) * r * m * 1.05, ly = Math.sin(a) * r * m * 0.62;
      const px = x + lx * c - ly * sn, py = y + lx * sn + ly * c;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.closePath();
    halo(ctx);
    fillTexture(ctx, x, y, b.angle, r, b.plugin.look || (b.plugin.look = texLook()));
    ctx.stroke();
  }

  // A stone: just its rough outline (and a ring while it's being woken).
  function drawRock(ctx, b) {
    const v = b.vertices, k = b.plugin.rock;
    ctx.beginPath();
    ctx.moveTo(v[0].x, v[0].y);
    for (let i = 1; i < v.length; i++) ctx.lineTo(v[i].x, v[i].y);
    ctx.closePath();
    halo(ctx);
    fillTexture(ctx, b.position.x, b.position.y, b.angle, k.r, k.look);
    ctx.stroke();
    const wake = (k.eyeStare || 0) / E.EYE_WAKE;
    if (wake > 0) {
      ctx.beginPath();
      ctx.arc(b.position.x, b.position.y, k.r + 8, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, wake));
      ctx.stroke();
    }
  }

  window.Eyes = { TEX, E, drawAura, ball, dress, look, physics, update, setup, draw, drawRock, drawStone };
})();
