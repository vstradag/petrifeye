// MIT look: hints. When a player has not done what the room expects for
// 2 s, a ghost of their own mark (P1 a circle, P2 a square) shows it: dotted,
// breathing like Bernat's own waiting mark. No words.
//
//   room        doing it (the 2 s start again)          the ghost shows
//   medusa      P1 (or alone): a stone made. Glancing   drifting onto an eye (the one being
//               from eye to eye is not                  held, else the one P2 holds, if any);
//                                                       a ring fills round it: the full second
//               P2 (two players): holding an eye        drifting onto the nearest eye; the
//                                                       dotted aura opens round it
//   path        a stone made                            a dotted stroke down through the
//               two players: the rope hanging           nearest eye and into the floor; too
//                                                       far for the rope: the marks drawing near
//   lodestone   carrying an eye toward the exit         settling on an eye, the field ring
//               (an eye out counts too)                 opening, and the way to the exit
//                                                       (two players: both on a heavy eye)
// In every room a new stone (or an eye out) counts as doing it, for everyone.
// A cue keeps its eye while that eye lasts, so the ghost doesn't hop about.
//
// Indicators, shown whatever the clock says (medusa):
//   an eye waking a stone   a dotted sightline from the eye to the stone,
//                           firmer as the stone wakes (his ring on the stone
//                           shows how far). Once a stone is a quarter awake
//                           the nearest player's ghost goes for its waker at
//                           once: P1 to petrify it, P2 to hold it (a held eye
//                           stops staring).
//
//   const coach = new MitHints.Coach({ E: Eyes.E, W: Powers.W });
//   const cues = coach.update(room, pointers, dt, sliding);   // once a frame
//   MitHints.draw(ctx, cues, seconds);
(function () {
  const AFTER = 2;       // s without the expected action before its cue shows
  const HOLDING = 0.15;  // medusa: an eye stared at this long is being held (the ghost shows it the full second)
  const THREAT = 0.25;   // medusa: a stone this far awake calls the ghost at once
  const NEAR = 0.5;      // lodestone: an eye within this share of the magnet's reach is being pulled…
  const MOVING = 40;     // …and carried while the gaze closes on the exit faster than this, px/s (× s)
  const SPEED_TAU = 0.3; // s: how smoothly that speed is followed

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
  const holder = (room, p) => room.team && p.id === "p2";   // medusa, two players: P2 holds, never strikes

  class Coach {
    constructor({ E, W }) {
      this.E = E;
      this.W = W;
      this.room = null;
      this.idle = new Map();   // player id -> s without the expected action
      this.age = new Map();    // player id -> s their cue has been showing
      this.kept = new Map();   // player id -> the eye their cue shows
      this.gaze = new Map();   // player id -> { d, closing }: distance to the exit, and how fast it shrinks (px/s)
      this.made = 0;
    }

    update(room, pointers, dt, sliding) {
      if (!room) return [];
      if (room !== this.room) { this.room = room; this.forget(); this.made = progress(room); }
      const made = progress(room), progressed = made > this.made;
      this.made = made;
      const kind = roomKind(room);
      if (!kind || room.state !== "play" || sliding) { this.forget(); return []; }

      const cues = kind === "medusa" ? this.sightlines(room) : [], here = new Set();
      for (const p of pointers) {
        here.add(p.id);
        this.track(room, p, dt);
        const t = progressed || this.doing(room, kind, p) ? 0 : (this.idle.get(p.id) || 0) + dt;
        this.idle.set(p.id, t);
        const threat = kind === "medusa" ? this.threat(room, p) : null;
        const cue = threat || (t >= AFTER && this.cueFor(room, kind, p, pointers));
        if (!cue) { this.kept.delete(p.id); this.age.delete(p.id); continue; }
        const age = (this.age.get(p.id) || 0) + dt;
        this.age.set(p.id, age);
        if (cue.target) this.kept.set(p.id, cue.target);
        cues.push({ ...cue, id: p.id, from: { x: p.x, y: p.y }, age });
      }
      for (const m of [this.idle, this.age, this.kept, this.gaze]) {
        for (const id of [...m.keys()]) if (!here.has(id)) m.delete(id);
      }
      return cues;
    }

    forget() {
      this.idle.clear(); this.age.clear(); this.kept.clear(); this.gaze.clear();
    }

    // Lodestone: how fast the gaze closes on the exit, smoothed.
    track(room, p, dt) {
      if (room.exitX == null) return;
      const d = Math.hypot(p.x - room.exitX, p.y - room.frame.y1), g = this.gaze.get(p.id);
      if (!g) { this.gaze.set(p.id, { d, closing: 0 }); return; }
      const v = (g.d - d) / Math.max(dt, 1e-3), k = Math.min(1, dt / SPEED_TAU);
      g.closing += (v - g.closing) * k;
      g.d = d;
    }

    reach(room) {
      return this.W.ATTRACT_RADIUS * room.s * (room.team ? this.W.TEAM_REACH : 1);
    }

    // Doing what the room expects: the 2 s start again.
    doing(room, kind, p) {
      const eyes = liveEyes(room);
      if (kind === "medusa") return holder(room, p) && eyes.some((b) => b.plugin.eye.held);
      if (kind === "path") return !!(room.team && room.rope);
      const g = this.gaze.get(p.id);
      return !!g && g.closing > MOVING * room.s && eyes.some((b) => dist(p, b) < this.reach(room) * NEAR);
    }

    // Eyes waking stones (his eyes.js sets an eye's target to the stone it stares at).
    wakers(room, from = 0) {
      return liveEyes(room).filter((b) => {
        const st = b.plugin.eye.target;
        return st && st.plugin.rock && (st.plugin.rock.eyeStare || 0) / this.E.EYE_WAKE >= from;
      });
    }

    sightlines(room) {
      return this.wakers(room).map((b) => {
        const stone = b.plugin.eye.target;
        return { kind: "wake", eye: b, stone, k: Math.min(1, (stone.plugin.rock.eyeStare || 0) / this.E.EYE_WAKE) };
      });
    }

    threat(room, p) {
      const target = this.pick(this.wakers(room, THREAT), p);
      if (!target) return null;
      return holder(room, p) ? { kind: "hold", target, radius: this.E.AURA * room.s } : { kind: "strike", target };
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
        if (holder(room, p)) {
          const target = this.pick(eyes, p);
          return target && { kind: "hold", target, radius: this.E.AURA * room.s };
        }
        // Holding one, not long enough so far: that one, for the full second.
        const holding = eyes.filter((b) => b.plugin.eye.stare >= HOLDING)
          .reduce((best, b) => (!best || b.plugin.eye.stare > best.plugin.eye.stare ? b : best), null);
        if (holding) return { kind: "strike", target: holding };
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
  const ALPHA = 0.85;    // at most: seen on a projector, still lighter than the real marks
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
  function dotted(ctx, fn, dash = [3, 5]) {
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

  // An eye waking a stone: a dotted sightline from the eye's edge to the
  // stone's, its dots drifting toward the stone, firmer as the stone wakes.
  function sightline(ctx, c, t) {
    const a = c.eye.position, b = c.stone.position, d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
    const ra = c.eye.plugin.eye.r + 6, rb = c.stone.plugin.rock.r + 14;
    if (d <= ra + rb) return;
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.5 * c.k;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 7]);
    ctx.lineDashOffset = -t * 18;
    ctx.beginPath();
    ctx.moveTo(a.x + ux * ra, a.y + uy * ra);
    ctx.lineTo(b.x - ux * rb, b.y - uy * rb);
    ctx.stroke();
    ctx.restore();
  }

  function draw(ctx, cues, t) {
    ctx.strokeStyle = "#fff";
    ctx.lineCap = "round";
    for (const c of cues) {
      if (c.kind === "wake") { sightline(ctx, c, t); continue; }
      const u = (c.age % PERIOD) / PERIOD;
      ctx.save();
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = ALPHA * clamp01(c.age / FADE_IN) * (u > 0.85 ? (1 - u) / 0.15 : 1) *
        (0.85 + 0.15 * Math.sin(t * 1.6));
      SHOW[c.kind](ctx, c, u, t);
      ctx.restore();
    }
  }

  window.MitHints = { Coach, draw, AFTER };
})();
