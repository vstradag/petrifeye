// Rooms — plain data. Every load is randomized (main.js randomLayout): the
// hole, exit and elements land somewhere new each time.
//
// Used by the three rooms:
//   name       its name (also the drone's pitch, settings paths: "ROOMS.medusa.spare")
//   hole       false: no hole in the top (nothing falls in)
//   falling    "mixed" / "circle": every falling shape is an eye (eyes.js)
//   every      s between falling eyes
//   gravity    default 1
//   grab       false: elements can't be moved with the gaze
//   eyes       [min, max] stones needed (eyes.js, room 1); `spare` more eyes than that appear
//   path       the gaze draws a stone path (powers.js, room 2)
//   breakable  closed room whose floor and walls the path cuts holes in; N stones out to win
//   attract    the gaze is a magnet (powers.js, room 3)
//   exit       N eyes through the exit gap in the floor to win
//   elements   [] fixed pieces; random { pool, extra: [min, max] } adds random ones (room 3: arcs)
//
// Older rooms used more options (flock, pen, maze, exitWall, pong, tilt,
// petrify, core/at/wrongWay elements); main.js still understands them — see
// v10/rooms.js for examples.
// The three rooms, in order: medusa, path, lodestone.
window.ROOMS = [
  {
    name: "medusa",
    hole: false, gravity: 0, eyes: [8, 10], spare: 5, grab: false,
    random: { extra: [0, 0] },
    elements: [],
  },
  {
    name: "path",
    falling: "mixed", every: 1.0, gravity: 1, path: true, breakable: 8, grab: false,
    random: { extra: [0, 0] },
    elements: [],
  },
  {
    name: "lodestone",
    falling: "circle", every: 1.0, gravity: 0.15, attract: true, grab: false, exit: 8,
    random: { pool: ["arc"], extra: [1, 2] },
    elements: [],
  },
];
