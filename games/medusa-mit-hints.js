// MIT look: quiet hints. When a player has not done what the room expects
// for 2 s, a ghost of their own mark (P1 a circle, P2 a square) shows it:
// faint, dotted, breathing like Bernat's own waiting mark, and gone the
// moment they do it. No words.
//
//   room        expected of a player                    the ghost shows
//   medusa      P1 (or alone): stare at an eye           drifting onto an eye (the one P2
//                                                        holds, if any); a ring fills round it
//               P2 (two players): hold an eye            drifting onto the nearest eye; the
//                                                        dotted aura opens round it
//   path        an eye turned to stone                   a dotted stroke down through the
//                                                        nearest eye and into the floor
//               two players too far for the rope         each mark drawing near the other
//   lodestone   carrying an eye: one inside the magnet   settling on an eye, the field ring
//               while the gaze moves                     opening, and the way to the exit
//               (two players: both on a heavy eye)
// In every room a new stone (or an eye out) counts as doing it, for everyone.
// A cue keeps its eye while that eye lasts, so the ghost doesn't hop about.
//
//   const coach = new MitHints.Coach({ E: Eyes.E, W: Powers.W });
//   const cues = coach.update(room, pointers, dt, sliding);   // once a frame
//   MitHints.draw(ctx, cues, seconds);
(function () {
  const AFTER = 2;       // s without the expected action before its cue shows
  const NEAR = 0.5;      // lodestone: an eye within this share of the magnet's reach is being pulled…
  const MOVING = 60;     // …and carried while the gaze moves faster than this, px/s (× s)
  const SPEED_TAU = 0.3; // s: how smoothly the gaze's speed is followed

  const liveEyes = (room) => room.shapes.filter((b) => b.plugin.eye && !b.plugin.stone && !b.plugin.exited);
  const dist = (p, b) => Math.hypot(p.x - b.position.x, p.y - b.position.y);
  const nearest = (list, p) => list.reduce((best, b) => (!best || dist(p, b) < dist(p, best) ? b : best), null);
  // Stones made and eyes out so far: any rise is progress.
  const progress = (room) => room.shapes.filter((b) => b.plugin.stone || b.plugin.exited).length +
    ((room.goal && room.goal.filled) || 0);
  function roomKind(room) {
    const d = room.def || {};
    return d.eyes ? "medusa" : d.path ? "path" : d.attract ? "lodestone" : null;
  }

  class Coach {
    constructor({ E, W }) {
      this.E = E;
      this.W = W;
      this.room = null;
      this.idle = new Map();   // player id -> s without the expected action
      this.kept = new Map();   // player id -> the eye their cue shows
      this.gaze = new Map();   // player id -> { x, y, speed } (px/s, smoothed)
      this.made = 0;
    }

    update(room, pointers, dt, sliding) {
      if (!room) return [];
      if (room !== this.room) { this.room = room; this.idle.clear(); this.kept.clear(); this.made = progress(room); }
      const made = progress(room), progressed = made > this.made;
      this.made = made;
      const kind = roomKind(room);
      if (!kind || room.state !== "play" || sliding) { this.idle.clear(); this.kept.clear(); return []; }

      const cues = [], here = new Set();
      for (const p of pointers) {
        here.add(p.id);
        this.track(p, dt);
        const t = progressed || this.doing(room, kind, p) ? 0 : (this.idle.get(p.id) || 0) + dt;
        this.idle.set(p.id, t);
        if (t < AFTER) { this.kept.delete(p.id); continue; }
        const cue = this.cueFor(room, kind, p, pointers);
        if (!cue) continue;
        if (cue.target) this.kept.set(p.id, cue.target);
        cues.push({ ...cue, id: p.id, from: { x: p.x, y: p.y }, age: t - AFTER });
      }
      for (const id of [...this.idle.keys()]) if (!here.has(id)) { this.idle.delete(id); this.kept.delete(id); }
      for (const id of [...this.gaze.keys()]) if (!here.has(id)) this.gaze.delete(id);
      return cues;
    }

    track(p, dt) {
      const g = this.gaze.get(p.id);
      if (!g) { this.gaze.set(p.id, { x: p.x, y: p.y, speed: 0 }); return; }
      const v = Math.hypot(p.x - g.x, p.y - g.y) / Math.max(dt, 1e-3), k = Math.min(1, dt / SPEED_TAU);
      g.speed += (v - g.speed) * k;
      g.x = p.x; g.y = p.y;
    }

    reach(room) {
      return this.W.ATTRACT_RADIUS * room.s * (room.team ? this.W.TEAM_REACH : 1);
    }

    doing(room, kind, p) {
      const eyes = liveEyes(room);
      if (kind === "medusa") {
        return room.team && p.id === "p2"
          ? eyes.some((b) => b.plugin.eye.held)
          : eyes.some((b) => b.plugin.eye.stare > 0);
      }
      if (kind === "path") return !!(room.team && room.rope);
      return this.gaze.get(p.id).speed > MOVING * room.s && eyes.some((b) => dist(p, b) < this.reach(room) * NEAR);
    }

    // The eye this player's cue already shows, if it is still one of `list`;
    // else the nearest of `list`.
    pick(list, p) {
      const kept = this.kept.get(p.id);
      return list.includes(kept) ? kept : nearest(list, p);
    }

    cueFor(room, kind, p, pointers) {
      const eyes = liveEyes(room);
      if (kind === "medusa") {
        if (room.team && p.id === "p2") {
          const target = this.pick(eyes, p);
          return target && { kind: "hold", target, radius: this.E.AURA * room.s };
        }
        const held = eyes.filter((b) => b.plugin.eye.held);
        const target = this.pick(held.length ? held : eyes, p);
        return target && { kind: "strike", target };
      }
      if (kind === "path") {
        const other = pointers.find((q) => q.id !== p.id);
        if (room.team && room.ropeFar && other) {
          return { kind: "rope", other: { id: other.id, x: other.x, y: other.y }, max: this.W.ROPE_MAX * room.s };
        }
        const target = this.pick(eyes, p);
        return target && { kind: "path", target, floorY: room.frame.y1 };
      }
      if (room.exitX == null) return null;
      const heavy = room.team ? eyes.filter((b) => b.plugin.heavy) : [];
      const target = this.pick(heavy.length ? heavy : eyes, p);
      return target && {
        kind: "magnet", target, exit: { x: room.exitX, y: room.frame.y1 },
        ring: this.W.FIELD_DRAWN * this.reach(room),
      };
    }
  }

  // ------------------------------------------------------------ drawing
  // One showing lasts PERIOD s and repeats while the cue stands.
  const TAU = Math.PI * 2;
  const PERIOD = 2.6;
  const FADE_IN = 0.6;   // s
  const ALPHA = 0.5;     // at most: a ghost, not a sign
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
  const span = (u, a, b) => ease(clamp01((u - a) / (b - a)));
  const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

  function mark(ctx, id, q) {
    ctx.beginPath();
    if (id === "p2") ctx.rect(q.x - 6, q.y - 6, 12, 12);
    else ctx.arc(q.x, q.y, 7, 0, TAU);
    ctx.stroke();
  }
  function dotted(ctx, fn, dash = [2, 4]) {
    ctx.save(); ctx.setLineDash(dash); ctx.beginPath(); fn(); ctx.stroke(); ctx.restore();
  }
  // Where a player's ghost stands while closing in for the rope.
  function ropeGhost(own, other, max, k) {
    const mid = lerp(own, other, 0.5), d = Math.hypot(own.x - mid.x, own.y - mid.y) || 1;
    const to = { x: mid.x + (own.x - mid.x) * (max * 0.3) / d, y: mid.y + (own.y - mid.y) * (max * 0.3) / d };
    return lerp(own, to, k);
  }

  const SHOW = {
    strike(ctx, c, u, t) {
      const at = c.target.position, r = c.target.plugin.eye.r;
      dotted(ctx, () => ctx.arc(at.x, at.y, r + 7 + 2 * Math.sin(t * 5), 0, TAU));   // the eye, tickled
      mark(ctx, c.id, lerp(c.from, at, span(u, 0, 0.4)));
      if (u > 0.4) {
        ctx.beginPath();
        ctx.arc(at.x, at.y, r + 12, -Math.PI / 2, -Math.PI / 2 + TAU * clamp01((u - 0.4) / 0.45));
        ctx.stroke();
      }
    },
    hold(ctx, c, u) {
      const at = c.target.position;
      mark(ctx, c.id, lerp(c.from, at, span(u, 0, 0.4)));
      if (u > 0.4) dotted(ctx, () => ctx.arc(at.x, at.y, c.radius * span(u, 0.4, 0.75), 0, TAU));
    },
    path(ctx, c, u) {
      const at = c.target.position, r = c.target.plugin.eye.r;
      const start = { x: at.x, y: Math.min(at.y - r - 30, c.floorY - 3 * r) }, end = { x: at.x, y: c.floorY + 18 };
      if (u < 0.25) { mark(ctx, c.id, lerp(c.from, start, span(u, 0, 0.25))); return; }
      const tip = lerp(start, end, span(u, 0.25, 0.8));
      ctx.save(); ctx.lineWidth = 2;
      dotted(ctx, () => { ctx.moveTo(start.x, start.y); ctx.lineTo(tip.x, tip.y); }, [2, 6]);
      ctx.restore();
      mark(ctx, c.id, tip);
    },
    rope(ctx, c, u) {
      const k = span(u, 0, 0.6);
      const mine = ropeGhost(c.from, c.other, c.max, k);
      mark(ctx, c.id, mine);
      if (c.id !== "p1") return;   // the rope between them is drawn once
      const theirs = ropeGhost(c.other, c.from, c.max, k);
      const sag = 0.25 * Math.hypot(theirs.x - mine.x, theirs.y - mine.y);
      dotted(ctx, () => {
        ctx.moveTo(mine.x, mine.y);
        ctx.quadraticCurveTo((mine.x + theirs.x) / 2, (mine.y + theirs.y) / 2 + sag, theirs.x, theirs.y);
      });
    },
    magnet(ctx, c, u) {
      const at = c.target.position, r = c.target.plugin.eye.r;
      const goal = { x: c.exit.x, y: Math.max(at.y, c.exit.y - 3 * r) };
      dotted(ctx, () => { ctx.moveTo(at.x, at.y); ctx.lineTo(goal.x, goal.y); }, [2, 10]);
      if (u < 0.3) { mark(ctx, c.id, lerp(c.from, at, span(u, 0, 0.3))); return; }
      const q = lerp(at, goal, span(u, 0.42, 0.85));
      mark(ctx, c.id, q);
      dotted(ctx, () => ctx.arc(q.x, q.y, c.ring * span(u, 0.3, 0.42), 0, TAU));
      if (u > 0.42) dotted(ctx, () => ctx.arc(q.x, q.y, r, 0, TAU), [1, 3]);   // the eye, coming along
    },
  };

  function draw(ctx, cues, t) {
    for (const c of cues) {
      const u = (c.age % PERIOD) / PERIOD;
      ctx.save();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 1.2;
      ctx.lineCap = "round";
      ctx.globalAlpha = ALPHA * clamp01(c.age / FADE_IN) * (u > 0.85 ? (1 - u) / 0.15 : 1) *
        (0.75 + 0.25 * Math.sin(t * 1.6));
      SHOW[c.kind](ctx, c, u, t);
      ctx.restore();
    }
  }

  window.MitHints = { Coach, draw, AFTER };
})();
