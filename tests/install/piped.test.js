// install.sh runs as `curl … | bash`, so the script itself is bash's standard
// input. A command inside it that reads stdin (Homebrew did, installing Python
// on a fresh Mac) swallows the rest of the script, and bash quietly stops.
// Here a stand-in `curl`, the first command the installer runs, reads all of
// stdin; the install must still reach step 2. It stops there on purpose: the
// install folder exists and is not PetrifEye, so nothing is downloaded.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCRIPT = path.join(__dirname, "..", "..", "install.sh");

test("a command that reads stdin does not cut the piped install short", { skip: process.platform !== "darwin" && "macOS only" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "petrifeye-piped-"));
  const bin = path.join(dir, "bin");
  const dest = path.join(dir, "not-petrifeye");
  fs.mkdirSync(bin);
  fs.mkdirSync(dest);
  const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  stub("curl", "cat > /dev/null; exit 0");                       // reads stdin, like brew did
  stub("python3.13", '[ "${1:-}" = --version ] && echo "Python 3.13.0"; exit 0');   // a Python, if the Mac has none

  const r = spawnSync("bash", [], {
    input: fs.readFileSync(SCRIPT),
    encoding: "utf8",
    env: {
      PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
      HOME: dir, TMPDIR: dir,
      PETRIFEYE_DIR: dest, MEDUSA_VENV: path.join(dir, "venv"),
      PETRIFEYE_YES: "1", PETRIFEYE_NO_START: "1",
    },
  });
  fs.rmSync(dir, { recursive: true, force: true });

  const out = r.stdout + r.stderr;
  assert.match(out, /1 · Python/);
  assert.match(out, /2 · The project/, `the install stopped early:\n${out}`);
  assert.match(out, /is not PetrifEye/);
  assert.equal(r.status, 1);
});
