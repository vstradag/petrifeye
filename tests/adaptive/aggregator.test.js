// The aggregator's sample numbering, through a fake bridge socket: each
// sample counted once, re-publishing does not make new ones, and samples from
// glasses that are off are counted, not used.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

function loadAggregator() {
  const sockets = [];
  const published = [];
  let now = 1000;
  const listeners = {};
  const win = {
    innerWidth: 1512, innerHeight: 982,
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    dispatchEvent: () => true,
    Tracking: { setExternalPointers: (p) => published.push(p.map((x) => ({ ...x }))) },
  };
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
    send(m) { this.sent.push(m); }
    close() {}
  }
  FakeSocket.OPEN = 1;
  const ctx = {
    window: win, document: { addEventListener() {} }, location: { protocol: "https:", hostname: "localhost" },
    performance: { now: () => now }, WebSocket: FakeSocket, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
    setInterval: () => 0, setTimeout: () => 0, clearTimeout: () => {}, console,
    Tracking: win.Tracking,
  };
  const fs = require("node:fs");
  const src = fs.readFileSync(require("node:path").join(__dirname, "../../shared/gaze/gaze-aggregator.js"), "utf8");
  new Function(...Object.keys(ctx), src)(...Object.values(ctx));
  const agg = win.GazeAggregator;
  agg.init({ players: [{ id: 0, label: "P1", port: 8443 }] });
  const ws = sockets[0];
  const send = (msg) => ws.onmessage({ data: JSON.stringify(msg) });
  return { agg, send, published, advance: (ms) => { now += ms; }, now: () => now };
}

test("each mapped sample gets the next number, once", () => {
  const { agg, send, published, advance } = loadAggregator();
  send({ type: "gaze", x: 10, y: 20 });
  advance(8);
  send({ type: "gaze", x: 11, y: 21 });
  const s = agg.samples(0, 0);
  assert.deepEqual(s.map((x) => [x.seq, x.x, x.y]), [[1, 10, 20], [2, 11, 21]]);
  assert.deepEqual(agg.samples(0, 1).map((x) => x.seq), [2], "only those after the given seq");
  const last = published[published.length - 1][0];
  assert.equal(last.seq, 2);
  assert.equal(typeof last.t, "number");
  assert.equal(agg.players()[0].seq, 2);
});

test("glasses-off samples are counted and dropped", () => {
  const { agg, send } = loadAggregator();
  send({ type: "gaze", x: 10, y: 20, worn: false });
  send({ type: "gaze", x: 10, y: 20, worn: false });
  const p = agg.players()[0];
  assert.equal(p.unworn, 2);
  assert.ok(p.unwornAt > 0);
  assert.equal(agg.samples(0, 0).length, 0);
});

test("the ring keeps the last 256 samples", () => {
  const { agg, send } = loadAggregator();
  for (let i = 0; i < 300; i++) send({ type: "gaze", x: i, y: i });
  const s = agg.samples(0, 0);
  assert.equal(s.length, 256);
  assert.equal(s[0].seq, 45);
  assert.equal(s[255].seq, 300);
});
