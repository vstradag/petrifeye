// Canvas renderer: white strokes on black, nothing else.
(function () {
  const TAU = Math.PI * 2;

  function ringAround(ctx, el, t, pad, width) {
    const b = el.bounds();
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    const r = Math.max(b.maxX - b.minX, b.maxY - b.minY) / 2 + pad;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, t));
    ctx.stroke();
  }

  // A shape's outline; a stone (stone room) gets a second one inside.
  function shape(ctx, b) {
    if (b.plugin.eye) return b.plugin.stone || b.plugin.exited ? Eyes.drawStone(ctx, b) : Eyes.draw(ctx, b);
    if (b.plugin.rock) return Eyes.drawRock(ctx, b);
    const scales = b.plugin.stone ? [1, 0.55] : [1];
    const alpha = ctx.globalAlpha;
    for (const k of scales) {
      if (k < 1) ctx.globalAlpha = alpha * (1 - (b.plugin.warn || 0)); // fades before thawing
      if (b.circleRadius) {
        ctx.beginPath();
        ctx.arc(b.position.x, b.position.y, b.circleRadius * k, 0, TAU);
        ctx.stroke();
        continue;
      }
      for (const p of Elements.partsOf(b)) {
        const v = p.vertices, cx = p.position.x, cy = p.position.y;
        const pt = (q) => [cx + (q.x - cx) * k, cy + (q.y - cy) * k];
        ctx.beginPath();
        ctx.moveTo(...pt(v[0]));
        for (let i = 1; i < v.length; i++) ctx.lineTo(...pt(v[i]));
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.globalAlpha = alpha;
  }

  // Effects: a fading ring (exit, pen, hockey goal) and a small screen shake.
  const RING_LIFE = 0.5, MAX_RINGS = 24;
  let shakeAmt = 0;

  function ring(room, x, y, r) {
    room.rings = room.rings || [];
    if (room.rings.length >= MAX_RINGS) room.rings.shift();
    room.rings.push({ x, y, r, born: performance.now() });
  }
  function shake(px) { shakeAmt = Math.max(shakeAmt, px); }

  function drawRings(ctx, room) {
    if (!room.rings) return;
    const now = performance.now();
    room.rings = room.rings.filter((g) => now - g.born < RING_LIFE * 1000);
    ctx.lineWidth = 1;
    for (const g of room.rings) {
      const k = (now - g.born) / (RING_LIFE * 1000);
      ctx.globalAlpha = (1 - k) * 0.7;
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r * (0.4 + k * 0.9), 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // One room, shifted vertically by dy (for the slide between rooms).
  function drawRoom(ctx, room, dy, interactive, debug) {
    const f = room.frame;
    ctx.save();
    ctx.translate(0, dy);

    // Frame: gaps for the holes and the exit; hockey draws its own sides.
    ctx.lineWidth = 2;
    ctx.beginPath();
    const xs = [f.x0];
    for (const g of [...room.holes].sort((a, b) => a - b)) xs.push(g - room.holeW / 2, g + room.holeW / 2);
    xs.push(f.x1);
    for (let i = 0; i < xs.length; i += 2) { ctx.moveTo(xs[i], f.y0); ctx.lineTo(xs[i + 1], f.y0); }
    if (room.pieces) {
      // Floor and walls in pieces; the cut ones are gone.
      for (const p of room.pieces) {
        if (!p.alive || (p.kind === "floor" && room.floorOpen)) continue;
        ctx.moveTo(p.a[0], p.a[1]); ctx.lineTo(p.b[0], p.b[1]);
      }
    } else {
      const mz = room.maze;   // the hooked exit: a gap in the left / right / bottom wall
      if (!room.def.pong) {
        if (mz && mz.wall === "left") { ctx.moveTo(f.x0, f.y0); ctx.lineTo(f.x0, mz.a); ctx.moveTo(f.x0, mz.b); ctx.lineTo(f.x0, f.y1); }
        else { ctx.moveTo(f.x0, f.y0); ctx.lineTo(f.x0, f.y1); }
        if (mz && mz.wall === "right") { ctx.moveTo(f.x1, f.y0); ctx.lineTo(f.x1, mz.a); ctx.moveTo(f.x1, mz.b); ctx.lineTo(f.x1, f.y1); }
        else { ctx.moveTo(f.x1, f.y0); ctx.lineTo(f.x1, f.y1); }
      }
      if (!room.floorOpen) {
        if (room.exitX == null) {
          if (mz && mz.wall === "bottom") { ctx.moveTo(f.x0, f.y1); ctx.lineTo(mz.a, f.y1); ctx.moveTo(mz.b, f.y1); ctx.lineTo(f.x1, f.y1); }
          else { ctx.moveTo(f.x0, f.y1); ctx.lineTo(f.x1, f.y1); }
        } else {
          // Floor up to the exit, each side turning up into the lip.
          const ex = room.exitW / 2, lip = room.lip;
          const fl = room.flare;
          ctx.moveTo(f.x0, f.y1); ctx.lineTo(room.exitX - ex, f.y1); ctx.lineTo(room.exitX - ex - fl, f.y1 - lip);
          ctx.moveTo(room.exitX + ex + fl, f.y1 - lip); ctx.lineTo(room.exitX + ex, f.y1); ctx.lineTo(f.x1, f.y1);
        }
      }
      if (mz) for (const l of mz.lines) { ctx.moveTo(l[0], l[1]); ctx.lineTo(l[2], l[3]); }
    }
    ctx.stroke();

    if (room.pong) Pong.draw(ctx, room);

    ctx.lineWidth = 2;
    room.goal.draw(ctx);

    if (room.trail) Powers.drawTrail(ctx, room);
    if (room.aura) Eyes.drawAura(ctx, room);

    ctx.lineWidth = 1.2;
    for (const b of room.shapes) {
      ctx.globalAlpha = 1 - Math.min(1, b.plugin.fade || 0);
      shape(ctx, b);
    }
    ctx.globalAlpha = 1;

    for (const el of room.elements) {
      const carried = interactive && (el.handles || [el]).some(Grab.isCarried);
      ctx.lineWidth = carried ? 3 : 1.5;
      el.draw(ctx);
    }

    drawRings(ctx, room);

    if (interactive) {
      // Thin ring: dwelling to grab. Thick ring: holding still to drop.
      for (const r of Grab.rings()) {
        if (r.kind === "hover") ringAround(ctx, r.el, r.t, 14, 1.2);
        else if (r.t > 0) ringAround(ctx, r.el, r.t, 14, 2.5);
      }
    }

    if (debug && interactive) {
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 5]);
      for (const el of room.grabbables) {
        const b = el.bounds(), pad = Grab.T.HIT_PAD;
        ctx.strokeRect(b.minX - pad, b.minY - pad, b.maxX - b.minX + pad * 2, b.maxY - b.minY + pad * 2);
      }
      ctx.setLineDash([]);
      ctx.font = "12px ui-monospace, monospace";
      ctx.fillText(`${room.def.name}  shapes ${room.shapes.length}  goal ${room.goal.filled}/${room.goal.need}  ${BoardTracking.isExternal() ? "gaze" : "mouse"}  players ${BoardTracking.players()}`, f.x0, f.y1 + 20);
    }
    ctx.restore();
  }

  // The die; a ring fills while it's stared at.
  function drawDice(ctx, d) {
    const h = d.size / 2, r = d.size * 0.09;
    ctx.save();
    ctx.translate(d.x, d.y);
    if (d.rolling) ctx.rotate((performance.now() / 60) % (Math.PI * 2));
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-h, -h, d.size, d.size, d.size * 0.18);
    ctx.stroke();
    const q = d.size * 0.27;
    const PIPS = {
      1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]],
      4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
      6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
      7: [[-1, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [1, 1]],
      8: [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]],
      9: [[-1, -1], [0, -1], [1, -1], [-1, 0], [0, 0], [1, 0], [-1, 1], [0, 1], [1, 1]],
      10: [[-1, -1], [0, -1], [1, -1], [-1, 0], [-0.33, 0], [0.33, 0], [1, 0], [-1, 1], [0, 1], [1, 1]],
    };
    for (const [px, py] of PIPS[d.face] || []) {
      ctx.beginPath();
      ctx.arc(px * q, py * q, r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    if (d.t > 0) {
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.size * 0.95, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, d.t));
      ctx.stroke();
    }
  }

  // scene: { views: [{room, dy}], active, pointers, debug, roomIndex, roomCount, dice }
  function draw(ctx, scene) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);
    ctx.strokeStyle = "#fff";
    ctx.fillStyle = "#fff";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    ctx.save();
    if (shakeAmt > 0.2) {
      ctx.translate((Math.random() - 0.5) * shakeAmt, (Math.random() - 0.5) * shakeAmt);
      shakeAmt *= 0.88;
    } else shakeAmt = 0;
    for (const v of scene.views) drawRoom(ctx, v.room, v.dy, v.room === scene.active && v.dy === 0, scene.debug);
    ctx.restore();

    // Room dots (top right) and dice — not in a single-room build.
    const f = scene.active.frame, s = scene.active.s;
    ctx.lineWidth = 1.2;
    for (let i = 0; i < scene.roomCount && scene.roomCount > 1; i++) {
      ctx.beginPath();
      ctx.arc(f.x1 - (scene.roomCount - 1 - i) * 14 * s, f.y0 - 22 * s, 3 * s, 0, TAU);
      if (i === scene.roomIndex) ctx.fill();
      ctx.stroke();
    }

    if (scene.roomCount > 1) {
      drawDice(ctx, scene.dice);
      // ‹ dice ›: stare at an arrow to go to the previous / next room.
      for (const a of scene.arrows) {
        const h = a.size / 2;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(a.x - a.dir * h * 0.4, a.y - h);
        ctx.lineTo(a.x + a.dir * h * 0.4, a.y);
        ctx.lineTo(a.x - a.dir * h * 0.4, a.y + h);
        ctx.stroke();
        if (a.t > 0) {
          ctx.beginPath();
          ctx.arc(a.x, a.y, a.size * 0.95, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, a.t));
          ctx.stroke();
        }
      }
    }

    if (scene.views.length === 1) Powers.draw(ctx, scene.active, scene.pointers);

    // One player: a second player's mark waits, breathing, beside the room —
    // an invitation. Two: circle and square, joined.
    if (scene.players && scene.views.length === 1) {
      const f = scene.active.frame, s = scene.active.s, x = (f.x0 + f.x1) / 2 - 10 * s, y = f.y0 - 22 * s, q = 6 * s;
      const t = performance.now() / 1000, two = scene.players >= 2;
      ctx.save();
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(x, y, q, 0, TAU); ctx.stroke();
      if (two) { ctx.beginPath(); ctx.moveTo(x + q, y); ctx.lineTo(x + 20 * s - q, y); ctx.stroke(); }
      else { ctx.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 1.6)); ctx.setLineDash([2, 4]); }
      ctx.strokeRect(x + 20 * s - q, y - q, q * 2, q * 2);
      ctx.restore();
    }

    // A player joins: their mark (circle p1, square p2) ripples out from
    // their gaze; leaves: it closes in on where they last looked.
    for (const c of scene.cues || []) {
      const k = c.type === "join" ? c.t : 1 - c.t;
      const r = 8 + k * 110;
      ctx.globalAlpha = c.type === "join" ? 1 - c.t : c.t < 0.15 ? c.t / 0.15 : 1 - c.t;
      ctx.lineWidth = 1.5;
      for (const d of [0, 18]) {
        if (r - d <= 0) continue;
        ctx.beginPath();
        if (c.id === "p2") ctx.rect(c.x - (r - d), c.y - (r - d), 2 * (r - d), 2 * (r - d));
        else ctx.arc(c.x, c.y, r - d, 0, TAU);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Debug (key i): every tracked person's raw gaze (a cross) and smoothed
    // gaze (a dot), with its sample rate, confidence and input status.
    if (scene.debug) {
      ctx.save();
      ctx.font = "11px ui-monospace, monospace";
      ctx.lineWidth = 1;
      const info = BoardTracking.debugInfo();
      info.forEach((g, i) => {
        const live = g.age <= BoardTracking.T.STALE;
        ctx.globalAlpha = live ? 1 : 0.35;
        if (g.rx != null) { ctx.beginPath(); ctx.moveTo(g.rx - 5, g.ry - 5); ctx.lineTo(g.rx + 5, g.ry + 5); ctx.moveTo(g.rx + 5, g.ry - 5); ctx.lineTo(g.rx - 5, g.ry + 5); ctx.stroke(); }
        if (g.x != null) { ctx.beginPath(); ctx.arc(g.x, g.y, 2.5, 0, TAU); ctx.fill(); }
        ctx.fillText(`${g.id}  ${g.rate.toFixed(0)} Hz  conf ${(g.conf ?? 1).toFixed(2)}  ${live ? "seen" : "unseen"}`, 12, 18 + i * 14);
      });
      ctx.globalAlpha = 1;
      const ws = window.GazeWS && GazeWS.url ? `  ws ${GazeWS.status}` : "";
      ctx.fillText(`input ${BoardTracking.isExternal() ? "gaze" : "mouse"}${ws}  players ${BoardTracking.players()}`, 12, 18 + info.length * 14);
      ctx.restore();
    }

    // Pointers: player 1 a circle, player 2 a square.
    for (const p of scene.pointers) {
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (p.id === "p2") ctx.rect(p.x - 6, p.y - 6, 12, 12);
      else ctx.arc(p.x, p.y, 7, 0, TAU);
      ctx.stroke();
      if (scene.debug) {
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.arc(p.x, p.y, Grab.T.STILL_RADIUS, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  // A metaball field: Σ R²/d² over `balls` ({ x, y, R }). It's 1 on a lone
  // ball's rim, and balls near each other melt into one blob.
  function field(balls, x, y) {
    let f = 0;
    for (const c of balls) f += c.R * c.R / Math.max(1, (c.x - x) ** 2 + (c.y - y) ** 2);
    return f;
  }

  // The blob's outline as one still dotted line (room 1's hold, room 3's magnets).
  // Traced along evenly spaced rays from each `centres` ball: march out until
  // the field drops below 1, then refine. Each part of the outline is drawn
  // only by the centre nearest to it, so the dots never double up.
  const BLOB = { RAYS: 160, STEP: 6, DOTS: [0.1, 7], WIDTH: 1.4, MAX: 4 };
  function blob(ctx, balls, centres = balls) {
    ctx.save();
    ctx.lineWidth = BLOB.WIDTH;
    ctx.lineCap = "round";
    ctx.setLineDash(BLOB.DOTS);
    if (balls.length === 1) {   // a lone ball's outline is just its circle
      const c = balls[0];
      ctx.beginPath(); ctx.arc(c.x, c.y, c.R, 0, TAU); ctx.stroke();
      ctx.restore();
      return;
    }
    for (const c of centres) {
      const n = BLOB.RAYS, rs = [];
      for (let i = 0; i < n; i++) {
        const cx = Math.cos(i / n * TAU), cy = Math.sin(i / n * TAU), at = (r) => field(balls, c.x + cx * r, c.y + cy * r);
        let r = c.R * 0.6;
        while (r < c.R * BLOB.MAX && at(r) >= 1) r += BLOB.STEP;
        let lo = r - BLOB.STEP;                              // the rim is between lo and r: halve it 3 times
        for (let k = 0; k < 3 && r < c.R * BLOB.MAX; k++) { const m = (lo + r) / 2; if (at(m) >= 1) lo = m; else r = m; }
        rs.push(r);
      }
      const pts = rs.map((r, i) => {
        const sr = (rs[(i + n - 1) % n] + 2 * r + rs[(i + 1) % n]) / 4;   // a little smoothing
        const x = c.x + Math.cos(i / n * TAU) * sr, y = c.y + Math.sin(i / n * TAU) * sr;
        const mine = r < c.R * BLOB.MAX && centres.every((o) => o === c || Math.hypot(o.x - x, o.y - y) >= Math.hypot(c.x - x, c.y - y));
        return { x, y, mine };
      });
      ctx.beginPath();
      let on = false;
      for (let i = 0; i <= n; i++) {
        const q = pts[i % n];
        if (!q.mine) { on = false; continue; }
        on ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y);
        on = true;
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  window.Render = { draw, ring, shake, field, blob };
})();
