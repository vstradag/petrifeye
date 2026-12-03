# Adaptive difficulty for MEDUSA: shadow mode

**What it is:** an estimator that watches every player's gaze–target interaction in MEDUSA (+2 players), estimates
how well the tracking works and how well the player does, and logs what an adaptive controller **would**
decide.

**What it does not do:** it **never** changes the game. Dwell, tolerance, decay, scores and petrification are
exactly as without it. Active adaptation is not in this build and stays off until the shadow logs from real
Neon sessions have been evaluated.

- **Off by default.** When off, nothing runs. No file is written and nothing appears on screen.
- **Read-only by construction:**
  - the estimator (`estimator.js`) has no access to the page;
  - the page hook (`games/medusa-adaptive.js`) only reads game state.

  `tests/adaptive/readonly.test.js` checks both in the source.
- **Measured equivalence:** with the same scripted mouse path, shadow on and shadow off petrified the
  same eyes after the same time (1006 ms vs 1007 ms at a 1.0 s dwell). They gave the same scores and left
  every game parameter unchanged.

## Contents

1. [Turning it on](#turning-it-on)
2. [The operator display](#the-operator-display)
3. [What it measures](#what-it-measures)
4. [The model](#the-model)
5. [The would-be controller](#the-would-be-controller)
6. [The log](#the-log)
7. [Testing](#testing)
8. [Limitations and assumptions](#limitations-and-assumptions)
9. [Files](#files)

---

## Turning it on

| How | What happens |
|---|---|
| **Settings panel** (`s`) → *adaptive difficulty* → **shadow estimator (logs only)** | starts the estimator; the display appears; switch off the same way |
| `…/games/medusa-analysis.html?adapt=shadow` | on from the start |
| `?adapt=on` | **not available:** a console warning, a note in the panel, and shadow runs instead |
| no parameter | off |

**The same panel section has:**
- **operator display (d):** the overlay, also toggled with the `d` key.
- **download log:** every round so far, as `medusa-adaptive-shadow-<date>-<time>.json`.
- **restart estimator:** closes the current round and starts fresh estimates. Nothing is discarded: earlier
  rounds stay in the download, and in the next saved file if they were never saved.

**Switching it off mid-session** freezes the estimates. The log up to then is kept, and `results.json`
says `"mode": "paused"`. Switching it on again resumes:
- the time in between is logged as a gap whose cause is *not observed*;
- the attempts open across it are censored;
- that time doesn't count against availability, because nobody was watching;
- petrifications during the pause are not seen.

A page left in the background (the browser then draws about once a second) is treated the same way.

**After updating the files, reload the page.** The bridge serves everything uncached. Another static
server may not, so use a hard reload (⌘⇧R) to be sure the browser isn't running an older copy of a
script.

---

## The operator display

A panel at the top centre, under the scoreboard and above the field. It refreshes four times a second;
`d` hides it. One block per player:

```
P1 neon
data 98% · 196 Hz · 4/4 tags                        ← availability (green ≥ 85 %, amber ≥ 50 %, red)
fixating 71% · still 84%                            ← behaviour, NOT availability
precision 3.1 px · acc. proxy e90 62 px (n 14, 7% near edge)
offset 18 px · would-be tolerance 128 px            ← never applied
attempts ✓5 ✗2 (dep 1, sw 1) · ⊘1 · breaks back 3   ← ⊘ = preempted, joint or censored
v 0.86 [0.74, 0.95] · h 0.21/s [0.09, 0.38] · 9.4 s locked
p̂ 0.6s 0.86 0.8s 0.80 1s 0.75                       ← predicted success at each rung (skill model)
all causes: 0.83 0.76 0.70 · now 0.70
would-be dwell 1.0 s: hold                          ← or "ease → 0.8 s (p<0.6)" / "suppressed: …"
q 0.84 · near 1/3 · trying since success 4.2 s
```

**When data stops,** the first line names the cause:
- *bridge not streaming*;
- *glasses off*;
- *screen not found (0/4 tags)*;
- *no samples (network, or gaze off the screen)*;
- *no pointer*;
- *not observed*: the estimator was paused, or the page was in the background. This one is not counted
  as missing data.

After 5 s below 50 % coverage, a red **alert** line appears. It clears when coverage is back above 85 %.

**In mouse-test mode** the second pointer is labelled *simulated*.

---

## What it measures

Four quantities are kept apart, because each has a different cause and a different lever.

| Quantity | Measured as | Lever, if ever active |
|---|---|---|
| **Availability**: is gaze arriving? | the share of time covered by gaze samples (3 s window and whole round), sample rate, and the cause of every gap | none: pause adaptation, censor attempts, alert the operator |
| **Accuracy proxy**: where gaze lands relative to the target | e50/e90 of gaze-to-eye distance over lock episodes on small eyes, the share near the edge, the auto-calibration offset | tolerance (shadow only) |
| **Precision**: fast noise | RMS distance between consecutive still samples (5 s window and whole round) | none (logged) |
| **Proficiency**: what the player does with a working signal | departure rate *h*, net progress rate *v*, near-successes, search and homing time | dwell (shadow only) |

### The ten corrections

The design was reviewed in ten points before it was built. How each is implemented, and where it is tested:

| # | Correction | Implementation | Tests (`tests/adaptive/`) |
|---|---|---|---|
| 1 | **Fixation percentage ≠ availability** | *Availability* is sample coverage: each sample covers 150 ms. The 3 s window drives suppression and alerts. *Still* and *fixating* shares are logged separately as behaviour. Gaps carry a cause. Also logged: `frozenFresh` (the game had a fresh pointer but no samples were arriving) and `held` | `estimator.test.js`: availability vs behaviour; gap tests |
| 2 | **Residuals are a proxy** | Named `acc.proxy`, displayed as "acc. proxy". One unit per **lock episode** on an eye with a visible radius < 40 px, still for ≥ 100 ms, ≥ 3 samples, taking the median distance. The share of units near the edge (> 0.8 × reach) flags truncation. The would-be tolerance shrinks towards the prior (weight of 10 episodes) and moves at most 20 px/s | episode-unit test |
| 3 | **One time scale** | Everything is per **locked second** *L*. *h* = terminal breaks per locked second. Recovered breaks have a rate λ and a mean length *m* per locked second, so *r* = λ·*m* is off-time per locked second. *v* = 1 − δ·*r*, where δ is the game's decay (1.5). Completing dwell *D* takes *D*/*v* locked seconds, so p̂(*D*) = exp(−*h*·*D*/*v*) | `stats.test.js`: time scales |
| 4 | **Zero and negative progress** | p̂ = 0 when *v* ≤ 0, never NaN. P(*v* ≤ 0) is carried separately and logged as `pNonPos`. With no exposure the raw point estimates are `null` | `stats.test.js`: v ≤ 0 |
| 5 | **Classification = implementation** | Exhaustive and exclusive. **switch** if the lock went to another live eye within 150 ms. Otherwise by peak speed (saccade threshold for the source: Neon 1100, webcam 1400, mouse 900 px/s, over a ≥ 40 ms baseline) × distance (far ≥ 1.5 × reach): fast + far = **departure**; slow + near = **drift**; the two mixed cases = **ambiguous**. Skill classes: departure, switch. Drift is put down to accuracy. Ambiguous counts only in the all-causes model | the four cells; switch; switch-back; simulated agent > 95 % correct |
| 6 | **Near-success counter over all attempts** | Every resolved, uncensored attempt enters the history as success or failure. A *near-success* is a failure with peak ≥ 0.6 by a skill-class break. The trigger is ≥ 2 near-successes among the last 3 attempts | near-success sequences |
| 7 | **Uncertainty in h and v** | *h* ~ Gamma posterior. *r* is a scaled beta-prime from the λ and 1/*m* posteriors, integrated on a 48-node equal-probability grid. The point of decision is P(p̂ < 0.6) and P(p̂ > 0.85) under both, not a plug-in | `stats.test.js`: v-uncertainty vs plug-in |
| 8 | **Exponential inter-success times are an assumption** | The 12 s rescue is labelled an assumption in the code and here. It runs only on the *trying* clock: coverage ≥ 85 %, live eyes, locked ≥ 20 % of the last 5 s, and not waiting on a completed eye. Every inter-success interval is logged in trying time and available time; the open one is censored at the round's end | rescue trying clock |
| 9 | **Switches, preemption, interruptions, missing samples** | Outcomes: `success`; `fail`; `preempted` (petrified by the other player); `joint` (petrified by the pair before this player's solo dwell); `censored` (a gap ≥ 300 ms, a lost pointer, a changed setting, or the round's end). Censored attempts keep their locked time as exposure but contribute no event | preempted, joint, gap censoring, short gap |
| 10 | **Samples, not frames** | The aggregator numbers every mapped sample (`seq`) and keeps the last 256. The estimator reads each sample once, by number. A sample covers 150 ms; a frame longer than 0.25 s is unobserved. Mouse test mode: one sample per frame | render-rate independence at 30/60/144 fps; repeated `seq`; `aggregator.test.js` |

### Cooperative modes

In *look together* and *hold & strike*, petrification needs both players, so no single player has a dwell
of their own in the game. An attempt instead succeeds at the player's **solo-equivalent** dwell: the
progress they would have had alone. The eye is then *completed* for them.

Staring on while waiting for the partner is **not** a new attempt. It adds no exposure, doesn't run the
rescue clock, and is logged as `diag.waitDoneSec`. The eye becomes fresh again for that player once the
virtual progress has drained, exactly as an attempt would end.

---

## The model

Notation: *L* = locked seconds; δ = decay per second (1.5); *D* = dwell (s).

| Quantity | Prior | Posterior after *n*_T terminal breaks, *n*_R recovered ones lasting *O* s in all |
|---|---|---|
| *h*, terminal breaks per locked s | Gamma(1, 4 s), mean 0.25 | Gamma(1 + *n*_T, 4 + *L*) |
| λ, recovered breaks per locked s | Gamma(1, 2 s), mean 0.5 | Gamma(1 + *n*_R, 2 + *L*) |
| 1/*m*, inverse mean recovered-break length | Gamma(2, 0.27 s), *m* ≈ 0.27 s | Gamma(2 + *n*_R, 0.27 + *O*) |

From these:

```
r = λ·m                      off-time per locked second: F_r(y) = I_z(a_λ, c), z = y·b_λ / (d + y·b_λ)
v = 1 − δ·r                  net dwell gained per locked second; prior mean ≈ 0.80
p̂(D) = exp(−h·D / v)         v > 0;   p̂ = 0 for v ≤ 0
E[p̂(D)] = Σ_nodes w · (b / (b + D/v))^a      (Gamma(a, b) for h, integrated in closed form)
```

- **Two models are kept.**
  - *Skill*: departures and switches. It drives the would-be dwell.
  - *All causes*: every class. It is the best predictor of what the player will actually experience.
- **Snapshots carry** the posterior means, the 10th–90th percentile intervals of *h* and *v*, and the raw
  point estimates.
- **Competing risks.** Treating terminal and recovered breaks as independent hazards approximates a race
  between the drain (progress decays at δ while off) and the return (gaze comes back). The model reads a
  long excursion as terminal; a quick one as recovered. Whether this is good enough is one of the things the
  shadow data must show. Compare `p.now` with the round's observed success rate (the summariser does).

---

## The would-be controller

**Shadow only:** every decision is logged with `applied: false`.

- **The ladder.** Dwell rungs of 0.6 / 0.8 / 1.0 s. Each player has a *virtual* rung, which starts at the
  game's dwell; the game's dwell itself is never changed.
- **Evaluation:** once a second per player.
- **Required certainty:** q = 0.80 + 0.15·(1 − e^(−available s / 60)).
- **Ease** (one rung down), if any of these hold:
  - P(p̂ < 0.6 at the current rung) > q;
  - ≥ 2 near-successes among the last 3 attempts;
  - 12 s on the trying clock without a success (*rescue*).
- **Harden** (one rung up) if P(p̂ > 0.85 at the next rung) > q.
- **Suppressed**, and logged with the reason:
  - in the first 5 s of available time;
  - when 3 s coverage is below 85 %;
  - within 10 s of the last would-change;
  - an ease at the lowest rung;
  - in **competitive** mode. Dwell is not adapted when players race: one player's easier dwell is the
    other's loss.
- **After a would-change,** the near-success history is cleared and the rescue clock restarts. This is
  what an active controller would do, so that the new rung is judged on fresh evidence.
- **The pair's rung:**
  - *look together*: the lower of the two;
  - *hold & strike*: the striker's;
  - *competitive*: none.
- **Would-be tolerance:** clamp(1.1 × shrunk e90, 100, 300 px), at most 20 px/s, logged as
  `would-tolerance` events.

---

## The log

**Where it goes:**
- **With *Collect data* chosen at the start:** every saved round folder gets `adaptive-shadow.json` next to
  `fixations.csv` and `results.json`, in `~/petrifeye-recordings/medusa/<session>/<NN-round>/`.
- **A round that recorded no fixations** isn't saved by the data collection. Its log goes into the next
  saved round's file instead (up to five such rounds), so a round with dead tracking isn't lost.
- **`results.json` gains** an `adaptive` block: mode, estimator version, counts of would-changes and alerts.
- **Without data collection,** use **download log** in the settings panel.

**The file:**

```js
{ estimator, savedAt, note, rounds: [
  { header: { estimator, mode: "shadow", round, startedAt, reason, constants, players, game },
    events: [ { type, t /* ms since round start */, k /* player */, … } ],
    snapshots: [ /* one per player per second */ ],
    dropped: { events, snapshots } } ] }
```

**Events:**

| `type` | When | Main fields |
|---|---|---|
| `player-start` | a player's first sample | `kind` (neon / webcam / mouse), `rung` |
| `break` | a lock on an attempted eye broke, and was resolved | `cls`, `kinematic`, `peakSpeed`, `maxDistR`, `switchTo`, `off`, `progress`, `outcome` (recovered / terminal / …), `censored` |
| `attempt` | an attempt ended | `outcome`, `cls` (for failures), `peak`, `locked`, `off`, `near`, `skillNear`, `countable`, `acq` (search/homing s), `eyeR`, `reach`, `liveEyes`, `by` |
| `success` | a countable or censored success | `tryingSince`, `availSince`, `first`: the inter-success intervals (correction 8) |
| `gap` | samples resumed after a gap | `dur`, `cause`, `during` (break / lock / unlocked), `censoring` |
| `petrified` | the game petrified an eye | `eye`, `by` |
| `would-tolerance` | the would-be tolerance moved ≥ 5 px | `from`, `to`, `e90`, `units`, `applied: false` |
| `would-change` | the would-be controller would change dwell | `action`, `from`, `to`, `triggers`, `q`, `below`, `above`, `near`, `sinceSuccess`, `applied: false` |
| `alert` / `alert-cleared` | coverage < 50 % for 5 s / back ≥ 85 % | `cause`, `coverage` |
| `config` | dwell, decay, mode or capture radius changed | `from`, `to` (open attempts are censored) |
| `player-end` | the round ended | totals, sufficient statistics `m`, accuracy units, `diag`, samples, repeats ignored |

**Snapshot fields** (each also has `t`, `k` and `availSec`):

| Group | Fields |
|---|---|
| `avail` | `cov3`, `cov`, `hz`, `frozenFresh`, `held`, `repeats`, `still`, `fix`, `cause` |
| `prec` | `rms5`, `rms`, `n` |
| `acc` | `proxy: true`, `off`, `e50`, `e90`, `units`, `trunc`, `homing`, `search`, `tol` |
| `att` | `open`, and counts by outcome |
| `brk` | `rec` and `term`, by class |
| `model.all`, `model.skill` | `h`, `v` (the posterior parameters), `hMean`, `vMean`, `hRaw`, `vRaw`; `skill` also has `h10`, `h90`, `v10`, `v90` and `pNonPos` |
| `p` | `ladder`, `skill`, `all`, `below`, `above` per rung; `now`, `nowRaw` at the game's dwell |
| `decision` | `q`, `rung`, `action`, `triggers`, `suppressed`, `near`, `of`, `sinceSuccess`, `tryClock`, `after`, `applied: false` |
| other | `alert`, `diag` |

**Size:** about 1–2 KB per player per second. The log stops growing at 20 000 events or 4 000
snapshots per round, and `dropped` counts what was not kept.

### Summarising logs

```bash
node shared/adaptive/summarize.js ~/petrifeye-recordings/medusa/<session>
node shared/adaptive/summarize.js medusa-adaptive-shadow-20261203-141500.json --json
```

**Per round and player it prints:**
- availability with gaps by cause, then behaviour, precision and the accuracy proxy;
- attempts and breaks by class;
- *h* and *v* with intervals, and p̂ per rung;
- **p̂ at 5 s and 10 s of available time against the success rate of the attempts resolved after**: the
  "can 5–10 s predict the round" check;
- every would-change, and the suppression reasons.

A round found in two files is counted once.

---

## Testing

### 1. Automated

```bash
node --test tests/gameplay/*.test.js "tests/adaptive/*.test.js"
```

No dependencies; any Node ≥ 18. 44 tests:

| File | What it checks |
|---|---|
| `stats.test.js` | special functions against closed forms; *v* ≤ 0; uncertainty vs plug-in; time scales |
| `estimator.test.js` | every correction above, the cooperative waiting rule, and pausing, through a stand-in for MEDUSA (`sim.js`). The stand-in uses the game's **own** arbiter and dwell (`shared/attention.js`, `shared/dwell.js`), gaze samples at their own rate, and frames at another. It ends with a simulated player of known *h* and drift rate: classification > 95 % correct, *h* recovered within 25 % |
| `aggregator.test.js` | sample numbering through a fake bridge socket; glasses-off samples counted and dropped; the 256-sample ring |
| `readonly.test.js` | the estimator never touches the page; the hook assigns no game state and calls nothing that changes play; no active mode exists |
| `summarize.test.js` | the summariser reads saved folders and counts a duplicated round once |
| `../gameplay/stale-gaze.test.js` | the game itself, not the estimator: the real aggregator, Tracking, arbiter and dwell with two players at 200 Hz. A still stare that keeps sending samples petrifies on time; a stalled player gains at most the 300 ms window, is held, then withdrawn, and gets going again when samples resume. Competitive mode only so far |

### 2. By hand, with the mouse (no glasses needed)

1. **Start the page** with the static server, on a port the bridges don't use:

   ```bash
   node serve-https.js 8790
   ```

   Then open `https://localhost:8790/games/medusa-analysis.html?adapt=shadow`. Alternatively, use
   `?adapt=shadow&sim&mode=coop` to skip the questions and go straight to mouse play.
2. **Answer the start-up questions.** Choose any look and mode. Choose **Collect data** if you want to see
   the saved files; this needs the bridge for saving to disk, otherwise use *download log*. Then press
   **test with mouse + arrows**.
3. **Check the display.** The panel appears at the top. P1 is the mouse; P2 is the arrow-key pointer.
4. **Check that classification follows the mouse:**
   - **Stare at an eye** until it turns to stone. Expect `attempts ✓1`, and *v* and *h* updating.
   - **Look at an eye for about half a second, then flick far away.** Expect `✗1 (dep 1)`, a departure.
   - **Rest on an eye, then drift slowly just off it and come back.** Expect `breaks back` to count up, with
     no failure.
   - **Look at one eye, then quickly at a neighbour.** Expect a *switch* in the log.
5. **Check availability and alerts.** Move the mouse out of the window for > 5 s. Expect the data % to
   fall, then a *no pointer* alert, which clears when you come back.
6. **Check that gameplay is unchanged.** In a second tab without `?adapt=shadow`, petrification should take
   the same dwell. Better still, toggle the estimator in the settings panel mid-round: nothing in the game
   reacts.
7. **Check the log.** Use **download log**, or open the saved round folder. Then run the summariser on it.

### 3. Neon sessions (the data this is for)

**Before:**
- Start the bridges as usual (`Start PetrifEye.command`) and open the game with `?adapt=shadow`, or switch
  it on in the settings panel.
- Choose **Collect data**: the shadow log is then saved with every round.
- Keep the operator display visible on the operator's screen only if it doesn't distract the players.
  `d` hides it; the estimator keeps running.

**During:**
- **Note the time of anything unusual:** glasses adjusted, a player leaving, a tag covered, Wi-Fi trouble.
  The log's `gap` events should match.
- **Optional checks that the instrument is blamed, not the player:**
  - briefly cover one AprilTag with a hand: expect *screen not found* gaps;
  - take the glasses off: expect *glasses off*;
  - stop one bridge: expect *bridge not streaming*.

  Each should censor the open attempts, raise an alert after 5 s, and produce **no** would-change for that
  player while coverage is below 85 %.
- **After each round, ask** "too easy / just right / too hard", and note the answer with the round number.

**After:**

```bash
node shared/adaptive/summarize.js ~/petrifeye-recordings/medusa/<session>
```

**What to look for (agreed before switching anything on):**

| Question | Look at |
|---|---|
| Is the shadow mode invisible to play? | `applied` is never true; nobody noticed anything |
| Does 5–10 s predict the round? | p̂ at 5 s and 10 s vs the later success rate, across players. Target: Spearman ρ ≥ 0.5 |
| Are the break classes right? | a manual review of ~50 random `break` events against the replay. Target: ≥ 80 % agreement |
| Is the instrument blamed, not the player? | in rounds with tracking trouble: alerts and censoring, no easing for that player |
| Would it be stable? | ≤ 2 would-changes per player per 2-minute round; no ease-then-harden within 20 s |
| Do the priors fit? | the posterior *h*, λ and *m* across players, to refit the priors before any active use |
| How often does tracking stall? | `avail.held` and the `gap` events: time with no new sample for longer than the 300 ms freshness window, when play pauses for that player. `avail.frozenFresh` should stay small (see limitations) |

---

## Limitations and assumptions

- **Constant hazards.** *h* assumes departures are equally likely throughout a hold; impatience may grow.
  The rescue timer assumes exponential inter-success times (correction 8). Both are assumptions to check
  against the logged intervals.
- **Competing risks.** Terminal vs recovered breaks are a race between drain and return, approximated as
  independent hazards (see [the model](#the-model)).
- **Carry-over between rungs.** *h* measured at one dwell is assumed to carry over to the next rung (±0.2 s).
- **The accuracy proxy is not accuracy.** It is truncated at the capture reach, depends on which part of
  an eye a player looks at, and is only measured on small eyes.
- **Mouse test mode** checks the plumbing, not the numbers. A mouse has no noise, and its "samples" are
  frames.
- **Stalls, and the 300 ms freshness window.** When a Neon stops sending, the aggregator re-publishes
  the last position every 200 ms, and with every sample of the other player, for up to 1.5 s. Tracking
  used to date a pointer by when it was published, so a stalled pointer stayed "fresh" and kept building
  dwell on the eye it was frozen on. It now dates it by its sample's arrival (`shared/tracking.js`,
  tested in `tests/gameplay/stale-gaze.test.js`): held after 300 ms without a new sample, withdrawn
  after 1.2 s (4 s near a screen edge). The first 300 ms of a stall still count, as they always did for
  single-player gaze: that window absorbs normal Wi-Fi bunching. `avail.frozenFresh` (the estimator saw
  no sample for > 150 ms while the game's pointer was still fresh) measures what that window lets
  through, and the shadow logs will show whether it should be shorter for Neon.
- **A new visitor in the same glasses** inherits the estimates until the next round. Rounds are the unit.

---

## Files

**New:**
- `shared/adaptive/stats.js`: special functions; the progress-rate grid; P(p̂ < x), E[p̂].
- `shared/adaptive/estimator.js`: the estimator. Pure; works in the browser and in Node.
- `shared/adaptive/summarize.js`: the offline summariser (Node).
- `games/medusa-adaptive.js`: the page hook. It reads the game each frame, feeds the estimator, and runs
  the display and the settings.
- `tests/adaptive/*`: the tests above, and `sim.js`.

**Changed, additively. None of this changes what any game does:**
- **`shared/gaze/gaze-aggregator.js`:**
  - every mapped sample is numbered (`seq`, `t`) and kept in a 256-sample ring, read with
    `GazeAggregator.samples(id, afterSeq)`;
  - glasses-off samples are counted (`unworn`, `unwornAt`) and still dropped;
  - published pointers carry `seq` and `t`.
- **`shared/gaze/data-collection.js`:**
  - optional `files()` in `init`: further text files saved with each part, frozen when the part ends;
  - the save on closing drops them if the request would be too large.
- **`games/medusa-analysis.js`:**
  - fires `medusa-new-round` after a round's data is frozen;
  - adds `MedusaAnalysis.fixating(pointerId)`.
- **`games/medusa-analysis.html`:**
  - loads the three scripts;
  - adds the settings section and the display;
  - passes the log and summary to data collection.

**Changed play, a bug fix outside the estimator:**
- **`shared/tracking.js`:** a gaze pointer is dated by its sample's arrival (`t`, else `seq`), not by
  when it was last re-published, so a stalled Neon is held and then withdrawn instead of building dwell
  (see limitations). Mouse play and single-player gaze are unchanged.
