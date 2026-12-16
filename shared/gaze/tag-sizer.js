// The AprilTags at the smallest size that works. They start at the bridge's
// floor (60 px: smaller is undetectable, not discreet) and grow by a fifth
// every 1.5 s until one pair of glasses that is streaming sees all four
// tags, steadily, for 0.8 s: that player's gaze works, so play can go on.
// Then one step more, as a margin for a visitor who stands a little further
// back, and there they stop. They never pass `max`, the size the tags had
// before (the bridge's default, 300 px), which is known to work.
//
//   const sizer = new TagSizer();
//   GazeAggregator.setMarkerSize(sizer.start());
//   // every tick:
//   const size = sizer.update(dt, GazeAggregator.players());
//   if (size) GazeAggregator.setMarkerSize(size);
//   sizer.state   "idle" | "growing" | "fitted" | "unseen" (at max and still not seen)
//
// Only Neon players that are streaming count; with none streaming
// it waits without growing, so glasses put on late don't find giant tags.
// A count left over from the previous size, or a flickering one, never holds
// for 0.8 s, so it doesn't stop the search. Seeing all four just as a step
// ends is let finish.
(function () {
  const DEFAULTS = { min: 60, max: 300, factor: 1.2, step: 1.5, hold: 0.8 };
  const EPS = 1e-9;

  class TagSizer {
    constructor(opts = {}) {
      this.o = { ...DEFAULTS, ...opts };
      this.stop();
      this.n = 0;
    }

    get size() { return Math.min(this.o.max, Math.round(this.o.min * Math.pow(this.o.factor, this.n))); }
    get state() { return this._state; }

    start() {
      this.n = 0;
      this._state = "growing";
      this.t = 0;      // s at this size
      this.held = 0;   // s some watched player has seen all four
      return this.size;
    }

    stop() { this._state = "idle"; }

    update(dt, players) {
      if (this._state !== "growing") return null;
      const watched = players.filter((p) => p.source === "neon" && p.streaming);
      if (!watched.length) { this.t = 0; this.held = 0; return null; }
      this.t += dt;
      if (watched.some((p) => p.markers >= 4)) {
        this.held += dt;
        if (this.held < this.o.hold - EPS) return null;
        this._state = "fitted";
        this.n++;   // the margin (the size never passes max)
        return this.size;
      }
      this.held = 0;
      if (this.t < this.o.step - EPS) return null;
      if (this.size >= this.o.max) { this._state = "unseen"; return null; }
      this.n++;
      this.t = 0;
      return this.size;
    }
  }

  window.TagSizer = TagSizer;
})();
