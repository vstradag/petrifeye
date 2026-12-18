// Elements — the machine pieces. All share one small interface, so grab.js
// and render.js don't care which kind they hold:
//   type, bodies, constraints, getPos(), setPos(p), settle(), step?(shapes),
//   hitDist(x, y), bounds(), draw(ctx)        (a beam or belt exposes `handles` instead)
// Static bodies move with updateVelocity, so they shove shapes rather than
// teleport through them. Sizes are in sketch px × s (s = frame height / 590).
(function () {
  const { Bodies, Body, Constraint, Vertices } = Matter;
  const WALL_CATEGORY = 0x0002; // the frame walls (main.js)
  const BOWL_CATEGORY = 0x0010; // drift's bowls: only stones collide with them

  // ---------- geometry helpers ----------

  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    let t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function partsOf(b) {
    return b.parts.length > 1 ? b.parts.slice(1) : [b];
  }

  function distToBody(b, x, y) {
    let best = Infinity;
    for (const p of partsOf(b)) {
      if (p.circleRadius) {
        best = Math.min(best, Math.max(0, Math.hypot(x - p.position.x, y - p.position.y) - p.circleRadius));
        continue;
      }
      if (Vertices.contains(p.vertices, { x, y })) return 0;
      const v = p.vertices;
      for (let i = 0; i < v.length; i++) {
        const a = v[i], c = v[(i + 1) % v.length];
        best = Math.min(best, segDist(x, y, a.x, a.y, c.x, c.y));
      }
    }
    return best;
  }

  function boundsOf(bodies, extraPts = []) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of bodies) {
      minX = Math.min(minX, b.bounds.min.x); minY = Math.min(minY, b.bounds.min.y);
      maxX = Math.max(maxX, b.bounds.max.x); maxY = Math.max(maxY, b.bounds.max.y);
    }
    for (const p of extraPts) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
    }
    return { minX, minY, maxX, maxY };
  }

  function drawPoly(ctx, verts) {
    ctx.beginPath();
    ctx.moveTo(verts[0].x, verts[0].y);
    for (let i = 1; i < verts.length; i++) ctx.lineTo(verts[i].x, verts[i].y);
    ctx.closePath();
    ctx.stroke();
  }

  function drawCircle(ctx, x, y, r, fill) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    if (fill) ctx.fill();
    ctx.stroke();
  }

  // A thin rectangle drawn as a single line through its long axis.
  function drawBar(ctx, body, len) {
    const c = Math.cos(body.angle) * len / 2, sn = Math.sin(body.angle) * len / 2;
    ctx.beginPath();
    ctx.moveTo(body.position.x - c, body.position.y - sn);
    ctx.lineTo(body.position.x + c, body.position.y + sn);
    ctx.stroke();
  }

  // ---------- element kinds ----------

  // One static body, moved as a whole.
  function staticElement(type, body, drawFn) {
    return {
      type,
      bodies: [body],
      constraints: [],
      getPos: () => ({ x: body.position.x, y: body.position.y }),
      setPos: (p) => Body.setPosition(body, p, true),
      settle: () => Body.setPosition(body, body.position, true),
      hitDist: (x, y) => distToBody(body, x, y),
      bounds: () => boundsOf([body]),
      draw: drawFn,
    };
  }

  // Hangs from a movable pivot (seesaw, scale).
  function anchoredElement(type, bodies, constraints, anchorConstraint, drawFn) {
    const anchor = anchorConstraint.pointB;
    return {
      type,
      bodies,
      constraints,
      getPos: () => ({ x: anchor.x, y: anchor.y }),
      setPos: (p) => { anchor.x = p.x; anchor.y = p.y; },
      settle: () => {},
      hitDist: (x, y) => Math.min(
        Math.max(0, Math.hypot(x - anchor.x, y - anchor.y) - 6),
        ...bodies.map((b) => distToBody(b, x, y))
      ),
      bounds: () => boundsOf(bodies, [anchor]),
      draw: drawFn,
    };
  }

  function platform(x, y, s, angle = 0) {
    const len = 262 * s;
    const body = Bodies.rectangle(x, y, len, 4 * s, { isStatic: true, angle, friction: 0.05 });
    return staticElement("platform", body, (ctx) => drawBar(ctx, body, len));
  }

  function wedge(x, y, s) {
    const body = Bodies.polygon(x, y, 3, 48 * s, { isStatic: true, angle: Math.PI / 2 });
    return staticElement("wedge", body, (ctx) => drawPoly(ctx, body.vertices));
  }

  function bumper(x, y, s) {
    const body = Bodies.circle(x, y, 37 * s, { isStatic: true, restitution: 1 });
    body.plugin.bumper = { flash: 0 };
    const el = staticElement("bumper", body, (ctx) => {
      drawCircle(ctx, body.position.x, body.position.y, body.circleRadius);
      const f = body.plugin.bumper.flash;
      if (f > 0) {
        drawCircle(ctx, body.position.x, body.position.y, body.circleRadius + 10 * s * (1 - f));
        body.plugin.bumper.flash = Math.max(0, f - 0.06);
      }
    });
    return el;
  }

  // Paddle wheel: turning blades that scoop shapes up and fling them on.
  function wheel(x, y, s, speed = 0.03, blades = 4) {
    const R = 62 * s, th = 4 * s, parts = [Bodies.circle(x, y, 9 * s)];
    for (let i = 0; i < blades; i++) {
      const a = i / blades * Math.PI * 2;
      parts.push(Bodies.rectangle(x + Math.cos(a) * R / 2, y + Math.sin(a) * R / 2, R, th, { angle: a }));
    }
    const body = Body.create({ parts, isStatic: true, friction: 0.3 });
    const el = staticElement("wheel", body, (ctx) => {
      const [hub, ...arms] = partsOf(body);
      drawCircle(ctx, hub.position.x, hub.position.y, hub.circleRadius);
      for (const p of arms) drawBar(ctx, p, R);
    });
    el.step = () => Body.setAngle(body, body.angle + speed, true);
    return el;
  }

  // A shallow curve, built from short bars.
  function arc(x, y, s, flip = 1) {
    const w = 258 * s, sag = 28 * s * flip, N = 12, th = 4 * s;
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const u = i / N * 2 - 1;
      pts.push({ x: x + u * w / 2, y: y - sag * (1 - u * u) });
    }
    const parts = [];
    for (let i = 0; i < N; i++) {
      const a = pts[i], b = pts[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y) + th * 0.5; // overlap: no seams
      parts.push(Bodies.rectangle((a.x + b.x) / 2, (a.y + b.y) / 2, len, th, {
        angle: Math.atan2(b.y - a.y, b.x - a.x),
      }));
    }
    const body = Body.create({ parts, isStatic: true, friction: 0.05 });
    const local = pts.map((p) => ({ x: p.x - body.position.x, y: p.y - body.position.y }));
    return staticElement("arc", body, (ctx) => {
      ctx.beginPath();
      local.forEach((p, i) => {
        const px = body.position.x + p.x, py = body.position.y + p.y;
        i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      });
      ctx.stroke();
    });
  }

  function seesaw(x, y, s, angle = 0.5) {
    const len = 178 * s;
    const body = Bodies.rectangle(x, y, len, 4 * s, { angle, density: 0.006, frictionAir: 0.02, friction: 0.3 });
    const pin = Constraint.create({ bodyA: body, pointA: { x: 0, y: 0 }, pointB: { x, y }, stiffness: 1, length: 0 });
    return anchoredElement("seesaw", [body], [pin], pin, (ctx) => {
      drawBar(ctx, body, len);
      drawCircle(ctx, pin.pointB.x, pin.pointB.y, 3 * s);
    });
  }

  // Balance scale: a lipped beam hanging from a pivot above its centre of
  // mass — it tips when one side is loaded, spills, and rights itself.
  function scale(x, y, s, len = 150) {
    const L = len * s, th = 4 * s, lip = 16 * s, stem = 16 * s;
    const opts = { density: 0.003 };
    const parts = [
      Bodies.rectangle(x, y, L, th, opts),
      Bodies.rectangle(x - L / 2 + th / 2, y - lip / 2, th, lip, opts),
      Bodies.rectangle(x + L / 2 - th / 2, y - lip / 2, th, lip, opts),
      Bodies.rectangle(x, y - stem / 2, th * 0.6, stem, opts),
    ];
    const body = Body.create({ parts, frictionAir: 0.03, friction: 0.3 });
    const bx = x - body.position.x, by = y - body.position.y; // beam centre, body frame
    const pin = Constraint.create({
      bodyA: body, pointA: { x: x - body.position.x, y: y - stem - body.position.y },
      pointB: { x, y: y - stem }, stiffness: 1, length: 0,
    });
    return anchoredElement("scale", [body], [pin], pin, (ctx) => {
      const ca = Math.cos(body.angle), sa = Math.sin(body.angle);
      const pt = (lx, ly) => [body.position.x + lx * ca - ly * sa, body.position.y + lx * sa + ly * ca];
      ctx.beginPath();
      ctx.moveTo(...pt(bx - L / 2, by - lip));
      ctx.lineTo(...pt(bx - L / 2, by));
      ctx.lineTo(...pt(bx + L / 2, by));
      ctx.lineTo(...pt(bx + L / 2, by - lip));
      ctx.moveTo(...pt(bx, by));
      ctx.lineTo(pin.pointB.x, pin.pointB.y);
      ctx.stroke();
      drawCircle(ctx, pin.pointB.x, pin.pointB.y, 2.5 * s, true);
    });
  }

  // Conveyor belt: whatever lies on top is carried along it. Each belt has
  // its own direction (its chevrons: toward screen-left or screen-right) and
  // keeps it wherever you put it. Grab it in the middle to move it, or by an
  // end roller to swing and stretch it (like the beam).
  function belt(x, y, s, dir = 1, angle = 0, len = 230) {
    const th = 12 * s, SPEED = 2.4 * s, GRIP = 0.25, MIN = 70 * s;
    const ends = [
      { x: x - Math.cos(angle) * len * s / 2, y: y - Math.sin(angle) * len * s / 2 },
      { x: x + Math.cos(angle) * len * s / 2, y: y + Math.sin(angle) * len * s / 2 },
    ];
    let L = len * s, phase = 0;
    const body = Bodies.rectangle(x, y, L, th, { isStatic: true, angle, friction: 0.6 });

    // Along the belt, pointing rightward; and "up" off its top run.
    const axis = () => {
      let ux = Math.cos(body.angle), uy = Math.sin(body.angle);
      if (ux < 0 || (ux === 0 && uy > 0)) { ux = -ux; uy = -uy; }
      return { ux, uy, nx: uy, ny: -ux };
    };

    function place() {
      const [a, b] = ends;
      const len2 = Math.max(MIN, Math.hypot(b.x - a.x, b.y - a.y));
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      if (Math.abs(len2 - L) > 0.5) {
        Body.setAngle(body, 0);
        Body.scale(body, len2 / L, 1);
        Object.assign(body, { mass: Infinity, inverseMass: 0, inertia: Infinity, inverseInertia: 0 });
        L = len2;
      }
      Body.setPosition(body, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, true);
      Body.setAngle(body, ang);
    }
    const settle = () => { Body.setPosition(body, body.position, true); Body.setAngularVelocity(body, 0); };

    const end = (i) => ({
      type: "belt-end",
      getPos: () => ({ x: ends[i].x, y: ends[i].y }),
      setPos(p) {
        const o = ends[1 - i], d = Math.hypot(p.x - o.x, p.y - o.y);
        if (d < MIN) p = d > 0 ? { x: o.x + (p.x - o.x) / d * MIN, y: o.y + (p.y - o.y) / d * MIN } : { x: o.x + MIN, y: o.y };
        ends[i].x = p.x; ends[i].y = p.y;
        place();
      },
      settle,
      hitDist: (px, py) => Math.max(0, Math.hypot(px - ends[i].x, py - ends[i].y) - 12 * s),
      bounds: () => ({ minX: ends[i].x - th, minY: ends[i].y - th, maxX: ends[i].x + th, maxY: ends[i].y + th }),
    });
    const whole = {
      type: "belt",
      getPos: () => ({ x: (ends[0].x + ends[1].x) / 2, y: (ends[0].y + ends[1].y) / 2 }),
      setPos(p) {
        const c = whole.getPos();
        for (const e of ends) { e.x += p.x - c.x; e.y += p.y - c.y; }
        place();
      },
      settle,
      // The middle part only: near the ends, the end handles win.
      hitDist(px, py) {
        const c = whole.getPos(), { ux, uy } = axis();
        const lx = (px - c.x) * ux + (py - c.y) * uy;
        return Math.abs(lx) > L / 2 - 25 * s ? Infinity : distToBody(body, px, py);
      },
      bounds: () => boundsOf([body]),
    };

    return {
      type: "belt",
      bodies: [body],
      constraints: [],
      handles: [whole, end(0), end(1)],
      getPos: whole.getPos, setPos: whole.setPos, settle, hitDist: whole.hitDist,
      bounds: () => boundsOf([body]),
      step(shapes) {
        phase += dir * SPEED * 0.15; // the chevrons drift slowly
        const { ux, uy, nx, ny } = axis(), c = body.position;
        for (const b of shapes) {
          const dx = b.position.x - c.x, dy = b.position.y - c.y;
          const lx = dx * ux + dy * uy, up = dx * nx + dy * ny;
          const r = b.plugin.eye ? b.plugin.eye.r : 12 * s;
          if (Math.abs(lx) > L / 2 || up < 0 || up > th / 2 + r + 4 * s) continue;
          // Pull its speed along the belt toward the belt's speed.
          const vt = b.velocity.x * ux + b.velocity.y * uy, dv = (dir * SPEED - vt) * GRIP;
          Body.setVelocity(b, { x: b.velocity.x + dv * ux, y: b.velocity.y + dv * uy });
        }
      },
      draw(ctx) {
        const { ux, uy, nx, ny } = axis(), c = body.position;
        const pt = (lx, up) => [c.x + lx * ux + up * nx, c.y + lx * uy + up * ny];
        const H = L / 2 - th / 2, R = th / 2, a = Math.atan2(uy, ux);
        // The loop: top and bottom runs, and a roller at each end (its hub: the handle).
        ctx.beginPath();
        ctx.moveTo(...pt(-H, R)); ctx.lineTo(...pt(H, R));
        ctx.moveTo(...pt(-H, -R)); ctx.lineTo(...pt(H, -R));
        ctx.stroke();
        ctx.beginPath(); ctx.arc(...pt(H, 0), R, a - Math.PI / 2, a + Math.PI / 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(...pt(-H, 0), R, a + Math.PI / 2, a + Math.PI * 1.5); ctx.stroke();
        drawCircle(ctx, ...pt(-H, 0), R * 0.4);
        drawCircle(ctx, ...pt(H, 0), R * 0.4);
        // Chevrons on the top run, drifting the way it runs.
        const gap = 22 * s;
        ctx.beginPath();
        for (let lx = -H + ((phase % gap) + gap) % gap; lx < H; lx += gap) {
          ctx.moveTo(...pt(lx - dir * 3 * s, R - 3 * s));
          ctx.lineTo(...pt(lx + dir * 2 * s, R - 6 * s));
        }
        ctx.stroke();
      },
    };
  }

  // ---------- goals: count(shapes), need, filled, draw(ctx) ----------

  // A gap in the floor (main.js leaves it open); each shape through counts.
  function exit(x, floorY, s, need, w) {
    const g = {
      need, filled: 0, drop: 0, dropV: 0, x, w, n: 0,
      count(shapes) {
        for (const b of shapes) {
          if (!b.plugin.exited && b.position.y > floorY + 6 * s && Math.abs(b.position.x - x) < w / 2 + 12 * s) {
            b.plugin.exited = true;
            g.n += b.plugin.heavy ? 2 : 1;   // a heavy eye counts double (they only appear while two play)
          }
        }
        g.filled = Math.min(need, g.n);
        return g.filled;
      },
      draw(ctx) {
        const dy = g.drop;
        const ay = floorY + 2 * s + dy, ah = 8 * s;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x - ah, ay);
        ctx.lineTo(x, ay + ah);
        ctx.lineTo(x + ah, ay);
        ctx.stroke();
        // The count sits beside the exit, toward the middle, so it never
        // covers the eyes falling out and turning to stone.
        const r = 2.4 * s, gap = 8 * s, side = x < window.innerWidth / 2 ? 1 : -1;
        const x0 = x + side * (w / 2 + 16 * s);
        ctx.lineWidth = 1.2;
        for (let i = 0; i < need; i++) {
          const row = Math.floor(i / 10), col = i % 10;
          ctx.beginPath();
          ctx.arc(x0 + side * col * gap, floorY + 14 * s + row * gap + dy, r, 0, Math.PI * 2);
          if (i < g.filled) ctx.fill();
          ctx.stroke();
        }
      },
    };
    return g;
  }

  // A closed room: stones that get out through holes cut in the floor or
  // walls (powers.js path) are what count.
  function escape(frame, s, need) {
    const { x0, x1, y1 } = frame;
    const g = {
      need, filled: 0, drop: 0, dropV: 0, x: (x0 + x1) / 2, n: 0,
      count(shapes) {
        for (const b of shapes) {
          const { x, y } = b.position;
          if (!b.plugin.escaped && (y > y1 + 8 * s || x < x0 - 8 * s || x > x1 + 8 * s)) {
            b.plugin.escaped = true;
            b.plugin.stone = true;
            g.n++;
          }
        }
        g.filled = Math.min(need, g.n);
        return g.filled;
      },
      draw(ctx) {
        const gap = 9 * s;
        ctx.lineWidth = 1.2;
        for (let i = 0; i < need; i++) {
          ctx.beginPath();
          ctx.arc(g.x - (need - 1) * gap / 2 + i * gap, y1 + 28 * s + g.drop, 2.4 * s, 0, Math.PI * 2);
          if (i < g.filled) ctx.fill();
          ctx.stroke();
        }
      },
    };
    return g;
  }

  // A ring to herd fish into; only herded ones (flock.js) are caught, and stay.
  function pen(x, y, s, r, need) {
    const R = r * s;
    const g = {
      need, filled: 0, drop: 0, dropV: 0, x, y, R,
      count(shapes) {
        let n = 0;
        for (const b of shapes) {
          if (!b.plugin.caught && b.plugin.herded > 0 && Math.hypot(b.position.x - x, b.position.y - y) < R * 0.9) {
            b.plugin.caught = g;
            b.plugin.stone = true; // turns to stone, falls and piles in the bowl
            b.friction = 0.6; b.restitution = 0.1; b.frictionAir = 0.005;
            b.collisionFilter.mask = 0xFFFFFFFF; // now the bowl holds it
            Sound.stone(b.position.x);
          }
          if (b.plugin.caught === g) n++;
        }
        g.filled = Math.min(need, n);
        return g.filled;
      },
      draw(ctx) {
        const dy = g.drop;
        // A bowl: the lower half is solid, the open top is dotted.
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y + dy, R, 0, Math.PI);
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 6]);
        ctx.beginPath();
        ctx.arc(x, y + dy, R, Math.PI, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        for (let i = 0; i < need; i++) {
          const a = -Math.PI / 2 + i / need * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(x + Math.cos(a) * (R + 12 * s), y + dy + Math.sin(a) * (R + 12 * s), 2.6 * s, 0, Math.PI * 2);
          ctx.lineWidth = 1.2;
          if (i < Math.min(g.filled, need)) ctx.fill();
          ctx.stroke();
        }
      },
    };
    return g;
  }

  // Several pens act as one goal: the total of what each has caught.
  function pens(list) {
    const g = {
      need: list.reduce((a, p) => a + p.need, 0), filled: 0, drop: 0, dropV: 0, x: list[0].x, y: list[0].y, R: list[0].R,
      count(shapes) {
        let n = 0;
        for (const p of list) {
          const before = p.filled;
          n += p.count(shapes);
          if (p.filled > before) { g.x = p.x; g.y = p.y; g.R = p.R; }
        }
        g.filled = n;
        return n;
      },
      draw(ctx) { for (const p of list) { p.drop = g.drop; p.draw(ctx); } },
    };
    return g;
  }

  // Peg pyramid (Galton board). Gaps (~50 px) are wider than any shape.
  function pegs(x, y, s, rows = 5) {
    const gap = 100 * s, r = 4 * s, parts = [];
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j <= i; j++) {
        parts.push(Bodies.circle(x + (j - i / 2) * gap, y + (i - (rows - 1) / 2) * gap * 0.87, r));
      }
    }
    const body = Body.create({ parts, isStatic: true, restitution: 0.5, friction: 0.02 });
    return staticElement("pegs", body, (ctx) => {
      for (const p of partsOf(body)) drawCircle(ctx, p.position.x, p.position.y, p.circleRadius);
    });
  }

  // Beam — the two-player element: two handles, each grabbed on its own and
  // free in 2D; the line stretches between them.
  function beam(x, y, s, len = 300, angle = 0) {
    const th = 4 * s, MIN = 50 * s;
    const ends = [
      { x: x - Math.cos(angle) * len * s / 2, y: y - Math.sin(angle) * len * s / 2 },
      { x: x + Math.cos(angle) * len * s / 2, y: y + Math.sin(angle) * len * s / 2 },
    ];
    let L = len * s;
    const body = Bodies.rectangle(x, y, L, th, { isStatic: true, angle, friction: 0.05 });

    // Resize: un-rotate, scale x, re-rotate. Body.scale gives a static body
    // finite mass (reset), and the angular velocity is set by hand.
    function place() {
      const [a, b] = ends;
      const len2 = Math.max(MIN, Math.hypot(b.x - a.x, b.y - a.y));
      const ang = Math.atan2(b.y - a.y, b.x - a.x), prev = body.angle;
      if (Math.abs(len2 - L) > 0.5) {
        Body.setAngle(body, 0);
        Body.scale(body, len2 / L, 1);
        Object.assign(body, { mass: Infinity, inverseMass: 0, inertia: Infinity, inverseInertia: 0 });
        L = len2;
      }
      Body.setPosition(body, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, true);
      Body.setAngle(body, ang);
      Body.setAngularVelocity(body, ang - prev);
    }

    const handle = (i) => ({
      type: "beam-end",
      getPos: () => ({ x: ends[i].x, y: ends[i].y }),
      setPos(p) {
        const o = ends[1 - i], d = Math.hypot(p.x - o.x, p.y - o.y);
        if (d < MIN) {
          p = d > 0
            ? { x: o.x + (p.x - o.x) / d * MIN, y: o.y + (p.y - o.y) / d * MIN }
            : { x: o.x + MIN, y: o.y };
        }
        ends[i].x = p.x; ends[i].y = p.y;
        place();
      },
      settle() {
        Body.setPosition(body, body.position, true);
        Body.setAngularVelocity(body, 0);
      },
      hitDist: (px, py) => Math.max(0, Math.hypot(px - ends[i].x, py - ends[i].y) - 10 * s),
      bounds: () => ({ minX: ends[i].x - 8 * s, minY: ends[i].y - 8 * s, maxX: ends[i].x + 8 * s, maxY: ends[i].y + 8 * s }),
    });

    return {
      type: "beam",
      bodies: [body],
      constraints: [],
      handles: [handle(0), handle(1)],
      bounds: () => boundsOf([body]),
      draw(ctx) {
        const [a, b] = ends;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        drawCircle(ctx, a.x, a.y, 5 * s);
        drawCircle(ctx, b.x, b.y, 5 * s);
      },
    };
  }

  const FACTORIES = { platform, wedge, bumper, wheel, arc, seesaw, scale, belt, pegs, beam };

  // spec: { type, at: [fx, fy] (frame fractions), args, size }
  function make(spec, frame) {
    const s = frame.h / 590 * (spec.size || 1);
    const x = frame.x0 + spec.at[0] * frame.w, y = frame.y0 + spec.at[1] * frame.h;
    return FACTORIES[spec.type](x, y, s, ...(spec.args || []));
  }

  window.Elements = { BOWL_CATEGORY, segDist, make, exit, escape, pen, pens, partsOf, drawCircle, WALL_CATEGORY };
})();
