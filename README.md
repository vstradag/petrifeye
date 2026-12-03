# PetrifEye

A "stone gaze" prototype: blob-eyes drift across a fur field, and staring
at one for a couple of seconds turns it to stone. Eye position is driven
by real webcam gaze tracking via [WebGazer.js](https://webgazer.cs.brown.edu/),
falling back to the mouse if the camera is unavailable or declined.

This folder is standalone — no dependency on anything outside it. Clone or
unzip just this directory and it runs.

**Live demo:** [box.cunicode.com/petrifeye](https://box.cunicode.com/petrifeye/)
(updated by manual zip upload, not auto-deployed from this repo — may lag
behind the latest commit).

## Installing on another computer

**One line in Terminal** — open *Applications → Utilities → Terminal*, paste,
press Return:

```bash
curl -fsSL https://raw.githubusercontent.com/vstradag/petrifeye/main/install.sh | bash
```

That is the whole installation, on any Mac with macOS 11 or newer and an
internet connection. It checks for everything the piece needs and installs
only what is missing, saying what it does as it goes (`install.sh` in this
folder is the same script):

1. **Python 3.10 or newer** — reused if the Mac has one. Otherwise Python 3.12:
   with Homebrew if you have it, else python.org's official installer, used only
   once its Python Software Foundation signature checks out. macOS asks for
   **the Mac's password** for that — nothing appears as you type it.
2. **The project**, into `~/petrifeye` — downloaded directly, so neither git
   nor Apple's developer tools are needed (a git checkout already there is
   updated with `git pull`).
3. **The eye-tracker bridge** — its Python environment in
   `~/dev/medusa-bridge-venv` and every package in `bridge/requirements.txt`
   (the eye tracking, and Bluetooth for the instax printer), then checked by
   actually importing them; and the Desktop shortcut. macOS asks once whether
   **Terminal may use Bluetooth** — click **Allow** (only the instax printing
   needs it).
4. **Google Chrome**, offered if it is missing — the piece is set up and tested
   in Chrome, and the launcher opens it when it is there.

At the end it offers to start the piece. **Every session after that:**
double-click **`PetrifEye`** on the Desktop (the same as
`Start PetrifEye.command` in the project folder). There is one shortcut
because **every experience asks two questions when it opens** — AprilTags or
the purple frame, and whether to collect data (see *At the start of every
experience* below). Setup removes the second shortcut, `PetrifEye Frame`,
that earlier versions put on the Desktop.

Leave its Terminal window open for the session; `ctrl-c` there stops
everything. The shortcut points to wherever the project folder is; if you move
the folder, double-click `Setup PetrifEye.command` in its new place to re-point
it (`MEDUSA_NO_SHORTCUT=1` to do without).

**To update:** run the same line again, or double-click
**`Update PetrifEye.command`** in the `petrifeye` folder. It fetches the latest
version and installs only what is new; the environment and the local
certificate are kept. A package added since the computer was set up is added
to the environment it has — and if nobody updates, the Desktop shortcut adds it
by itself the next time it starts (when there is internet; without, the piece
starts anyway and only the new part waits).

*Options*, for the rare case: put them before `bash`, e.g.
`curl -fsSL …/install.sh | PETRIFEYE_DIR=~/Art/petrifeye bash` to install
elsewhere. `install.sh` lists them all. The project and the environment must
not be inside Google Drive, Dropbox or iCloud — the installer refuses that (see
below for why).

**No internet at the venue?** Install while you still have internet, and
that's it. Installing is the only part that downloads anything; afterwards the
piece runs fully offline — the browser libraries and the face-mesh model ship
in `vendor/`, the readings of MAGNETIC POETRY are files in the project, and the
bridge talks to the phones over the local network only.

*Setting up a Mac that never gets internet* (rare): download
`petrifeye-offline-packages-macos-arm64.zip` from the
[Releases page](https://github.com/vstradag/petrifeye/releases) on any machine,
copy it over with the project, and unzip it into the `bridge` folder so you
get `bridge/wheels/`. The setup script then installs from there with no
network. The packages cover Apple Silicon Macs on macOS 14+ with Python 3.12
or 3.13 — and the Python installer itself has to come along too. On any other
Mac the script falls back to installing online. To rebuild the zip after
changing the bridge's packages, see `bridge/fetch_wheels.sh`.

### By hand, without the installer

**Downloading the zip** from the [GitHub page](https://github.com/vstradag/petrifeye)
(*Code → Download ZIP*) works too, but macOS marks anything a browser downloads
as quarantined and refuses to open an unsigned `.command` by double-clicking
("not opened" / "unidentified developer"). Allow it **once**:

- **macOS 15 (Sequoia) and later:** double-click `Setup PetrifEye.command`,
  click **Done** on the warning, then open **System Settings → Privacy &
  Security**, scroll down to *"Setup PetrifEye.command" was blocked* and click
  **Open Anyway** (then confirm with your password).
- **macOS 14 and earlier:** **right-click the file → Open**, and confirm.
- Or, in Terminal: `xattr -dr com.apple.quarantine ~/Downloads/petrifeye-main`
  (adjust the path to where the folder is).

Setup then lifts the flag from the whole folder, so Start, Frame and Record —
and the Desktop shortcut — open normally from then on. (The one-line installer
and `git clone` never set the flag, which is why they are the easier routes.)
`Setup PetrifEye.command` needs Python 3.10+ to be there already; it finds one
by asking each candidate its version, builds the environment outside the
project folder, installs the dependencies and checks them. Running it twice is
safe: an environment that already works is left alone.

The manual route, and what those scripts are protecting you from:

**Check your Python first — this is the one step that bites:**

```bash
python3 --version
```

**If that says 3.9 (or anything below 3.10), do not continue with it.** macOS
ships 3.9 as `python3` through the Command Line Tools, and it fails twice over:
`pupil-labs-realtime-api` 1.9 requires 3.10+ (pip will only offer you 1.5.0 and
then give up), and the bridge uses syntax 3.9 cannot even parse. Install a
current Python first — either the
[python.org installer](https://www.python.org/downloads/macos/) (needs nothing
else) or `brew install python@3.12` — and use its versioned name below.

```bash
# 1. the code
git clone https://github.com/vstradag/petrifeye.git
cd petrifeye

# 2. Python for the Neon bridge. Name the version explicitly, so a stale
#    `python3` on the PATH cannot quietly build a 3.9 venv. And keep it OUT of
#    the project folder — see the warning below.
python3.12 -m venv ~/dev/medusa-bridge-venv
~/dev/medusa-bridge-venv/bin/pip install --upgrade pip
~/dev/medusa-bridge-venv/bin/pip install -r bridge/requirements.txt

# 3. start everything: finds every phone, one bridge per phone, opens the menu
~/dev/medusa-bridge-venv/bin/python bridge/start_multiplayer.py
```

If step 2 ends in errors, **step 3 will not work** — it now refuses to start and
tells you what is missing instead of failing halfway through discovery. Fix the
install and re-run it.

**Never put the venv inside a Google Drive / Dropbox / iCloud folder.** The
project itself lives in Google Drive on the original machine, and a venv there
makes `import` hang *forever* rather than fail — the file provider stalls on the
thousands of small reads a package import does. `~/dev/…` is outside the synced
tree, which is the whole point of that path.

Then, in the browser the launcher opens:

- **Click through the certificate warning.** It is self-signed, served by the
  bridge on your own machine. The page and the gaze WebSocket share one origin,
  so accepting it once covers both — and an un-trusted WebSocket fails
  *silently*, with nothing to click.
- Pick an experience from the menu.

### What the phones need

- The **Neon Companion** app open, awake, and with the glasses plugged in. A
  locked phone drops off the network and the bridge reports `no Companion found`.
- **Every device on the same network as the computer** — a phone hotspot or a
  dedicated router. **Campus/eduroam will never work**: those isolate clients
  from each other, so the computer cannot reach the phone at all even though
  both have internet. Prefer 5 GHz; a congested 2.4 GHz hotspot is what makes
  gaze jump.
- One bridge per pair of glasses, on ports 8443, 8444, … The launcher pins each
  one to its own phone with `--address`. **Do not start bridges by hand** — an
  unpinned bridge grabs whichever phone answers first, so two of them stream the
  same glasses while the second pair appears dead.

Keep the launcher's terminal window open for the whole session; `ctrl-c` there
stops every bridge.

### Displays to bring

Most experiences want one screen, or two if you are showing an observer screen
(MEDUSA with analysis, POLITICAL VISION). **LIVE GAZE takes as many images as
you upload** and can give each its own display, plus an analysis display for
each one if you have them — the limit is monitors, not the computer, because
each pair of glasses is decoded once however many screens are registered (screen
N draws AprilTags 4N–4N+3). It does not need a display per image: the screens
share one queue, so **n n** moves any of them on to the next unseen image. Short
on analysis displays: open a single analysis window, whose fourth panel carries
the other images' scanpaths too.

**LIVE GAZE calibrates each visitor.** When a session starts, every screen
shows five eyes one after another; each turns to stone once the gaze of
everyone looking at that screen has rested on it (~10 s for one visitor). The
median of the five misses becomes that pair of glasses' correction, shared
with the other screens, and nothing seen during calibration is recorded.
Press **r** (reset) for the next visitor — it calibrates again — **c** to
recalibrate, **v** for a one-eye drift check that moves the correction halfway.
Unlike MEDUSA it does not learn from what is on screen: inferring where people
"probably" look would bias exactly what LIVE GAZE measures.

**The images.** A fresh install starts with the paintings in
`images/live-gaze/` (Manet, Holbein, Degas), listed in its `manifest.json`.
On the upload page they can be removed, reordered or replaced by your own
files like any upload, and **use the included images** brings them back. To
change what ships, swap the files in that folder and edit the list (`file` and
`title`, as many as you like; an empty list ships none).

**Moving through the images.** When a visitor is done with an image, press
**n n** (next — shows the next image nobody has seen yet) or **x x** (close —
ends this screen); the second press confirms, and both are buttons in the
settings panel too. Every screen draws from the same queue, so two screens
never show the same image, and when nothing unseen is left, closing is the
only option. Once every image has been closed, the screens say so and
**space** on any of them starts a new run for the next visitors — the same
images, unseen again, results in a new folder, each screen calibrating first —
with no need to quit and relaunch. "Open every window" on the upload page
also starts the show over.

**LIVE GAZE images can be printed instead of shown — an exhibition.** On the
upload page each image is *on a screen* or *printed*. A printed image gets a
sheet: the image with its own four AprilTags in a border around it, laid out by
the same rule as a screen (the largest image clear of the corner tags), one
image per page. Step 2 chooses the paper (A0, A3, A4, Letter), the tag size
(30–150 mm; tags are read from about 20 times their size away, so A0 starts at
120 mm, ~2.5 m) and the colours: **from the painting** prints the border and
the tags in a light and a dark tone of the image itself, **black & white** as
plain tags. The tones keep the painting's hue but are pushed until the dark one
is near black and the light one no darker than a light beige: in a simulation
of the Neon scene camera (1–4.5 m, straight on and at 40°, dim light, video
compression) such tags were read as far as black-and-white ones. The image is
as big as the sheet allows and the tags touch it, with nothing between; where
they go is a choice. **Beside the image** (the default): the whole image
shows, a pair of tags above and below it (or left and right, whichever makes
it bigger), out in the paper's corners — on A0 with no margin at all, since a
tag's square holds its own light quiet zone (12 mm at 120 mm) and paper left
unprinted there is just as light; smaller tags keep their black border 8 mm
in. On A0 a 16:9 image is 1069 × 601 mm, a 3:2 one 949 × 633 mm. **On its
corners**: the image fills the paper up to 15 mm from the edge and the tags
cover its corners — 16:9 is 1159 × 652 mm, 3:2 1159 × 773 mm. Either way an
easel's ledge or clamps must not cover a tag. The overview registers each
sheet with the bridges as the rectangle its four tags span, so gaze maps
through them whatever the placement; older saved sheets (tags inset from the
paper's corners) still register as they were printed. Any printer
scale works, since gaze is mapped through the tags; don't crop the page, and
mount the sheets flat (on foam board) — a bowed sheet bends the mapping with it.

**Printing saves the exhibition, and the sheets never change after that.**
**print sheet** / **print all sheets** first write the printed images — each
original file byte for byte, its position, tags, layout and tones — into the
project's `exhibition/` folder (`exhibition.json` plus the images), then print
from that saved copy. The overview tracks from the same copy, so what is on the
easels and what the glasses look for cannot drift apart, whatever is uploaded
later. Tags follow the position: sheet 1 carries 0–3, sheet 2 4–7, sheet 3
8–11, sheet 4 12–15. Printing different choices asks before replacing the saved
exhibition (the old one moves to `exhibition-archive/`). **use the saved
exhibition** in step 1 loads it back — on another computer too, with a copy of
the project folder (commit `exhibition/` to keep it in git). For a print shop,
choose *Save as PDF* in the print dialog: the pages are the paper's real size.

**The overview: every image in its own quadrant, on one monitor.** Opened from
the upload page (**overview**, or **open every window**), it is the analysis
screen for an exhibition: it registers every printed sheet with both bridges,
records both visitors on whichever sheet they look at — any order, back again
as often as they like, no time limit — and shows each image with both visitors'
live scanpaths, in orange (P1) and blue (P2), colours that stay apart for every
common colour-vision deficiency. Images on screens show there too, from their
screen windows. It wears its own four tags (580–583), so the glasses can find
the monitor itself: **a visitor finishes by looking at the dot on the right for
3 seconds** — a ring fills while the gaze stays on it, a chime confirms, and a
glance does nothing. The operator can also finish a visitor from the computer:
click **finish P1** or **finish P2** under the dot, then click again within 3
seconds to confirm (or press **1 1** / **2 2**); **end for everyone** (or
**e e**) ends the session for both. When both have finished, the quadrants
freeze and a pop-up asks whether to print the **scanpaths**; **heatmaps** (both visitors or
one, one shared viridis scale), **fixation statistics** (time, share,
fixations, mean duration, first look and visits per image and visitor, a bar
chart, and each visitor's visits in order over time) and **shared regions** are
made when asked for, or all four at once. Shared regions cuts each image into a
coarse 3 × 3 grid (A to I) and shows, per image, the regions both visitors
looked at, in colour on the image and as a pie, and the sentence *"Based on the
regions you both looked at, you looked at this image with xx % similarity"*.
For each region it takes the smaller of the two visitors' shares of their time
on that image; the slices are those, they add up to the similarity, and grey is
what was not in common (100 %: both spread their looking over the regions in
exactly the same way; 0 %: no region shared). The heading gives the same figure
across all the images, which also counts how each split their time between
them. **n n** starts a new session. A visit is a run of fixations on one
image; looking at another image ends it. There is no five-eye calibration on
paper. With data collection on, the session is saved to
`~/petrifeye-recordings/live-gaze/<date-time>/overview/`: `fixations.csv` (with
the image, visit and order on the image), `results.json` (with the sheets'
tags and layout, the statistics and the shared regions), and the four
pictures. Printing needs the AprilTags: with the purple frame every image is on
screen. The screen window at a printed image's position stays idle — its tags
are on the sheet.

**On an instax WIDE.** The pop-up's **printer** choice switches between A4 /
letter (the print dialog) and **instax WIDE**: the same four prints laid out
again as cards for an INSTAX Link WIDE (99 × 62 mm on instax WIDE film): the
images as large as the card allows, numbered in a corner, no text under 24
dots (about 2 mm). **print on the instax** sends the card straight to the
printer: the page hands it to the bridge, and the bridge talks to the printer
over Bluetooth LE (`bridge/instax.py`), so neither the INSTAX app nor a phone
is involved. The status line shows the printer, the film left and the battery,
then the card's progress: about 40 s to send, 15 s to print. A card is exactly
the 1260 × 840 dots the printer takes; the film's frame hides about 12 dots at
the sides and 32 at the top and bottom, so the layout is drawn at 96 % in the
middle. The choice is remembered, and a saved session also holds the cards
(`instax-*.png`, the pictures that were sent).

For it to work:

- **The printer** is on (it turns itself off when idle) and near the computer.
- **The INSTAX app is closed**, on the Mac and on any phone: the printer
  takes one connection at a time, and while the app holds it the bridge can't
  find the printer.
- **The launcher runs in Terminal.** macOS lets a program use Bluetooth only
  for an app that says it needs it, and kills the program otherwise. Terminal
  says so (macOS asks once to allow it; see System Settings › Privacy &
  Security › Bluetooth). Each print runs in its own helper process, so a
  refusal fails the print with a reason instead of stopping the bridge.
- **The environment has bleak**, the Bluetooth library. Setup installs it,
  and an installation from before it was needed gets it with the next update
  or start.

From a terminal, without the page (`--dry-run` sends the card but doesn't print,
so it uses no film):

```bash
~/dev/medusa-bridge-venv/bin/python bridge/instax.py status
~/dev/medusa-bridge-venv/bin/python bridge/instax.py print card.png --dry-run
```

The protocol was worked out from the community's notes
([javl/InstaxBLE](https://github.com/javl/InstaxBLE),
[paorin/InstaxLink](https://github.com/paorin/InstaxLink)); no code from them
is used.

**Test prints** (`games/live-gaze-test-prints.html`, linked from the upload
page and the home page) open every printable sheet filled with a made-up
session of two visitors (`shared/gaze/live-gaze-mock.js`, seeded): the image
sheets laid out for any paper, the saved exhibition, one image's analysis,
and the overview's scanpaths, heatmaps, statistics and shared regions, on paper or as instax
WIDE cards — the same code as the
real prints, each page marked TEST PRINT, nothing measured or saved. They use
the session's images, else the saved exhibition's, else the included ones.

**Every analysis can be printed.** The analysis windows stay on screens; when an
image closes, its analysis window offers **print image N** (bottom left, or
**p**): the four panels as they stood at closing — the same picture saved as
`analysis.png` — on one landscape page. It is offered whether or not data is
being collected, for every image that window has closed.

**With the purple frame, LIVE GAZE uses one screen**: the frame can locate
only one display, so screen 1 shows the images one after another (**n n**
for the next) and the upload page opens only its windows.

**Results are saved when an image closes** (if data collection was chosen), to
`~/petrifeye-recordings/live-gaze/<run date-time>/<NN-image>/`:
`fixations.csv` (per fixation: player, order, position in the image's own
pixels, start, duration), `results.json` (the same plus image, players,
settings and calibration), and `analysis.png` — the analysis window's four
panels as they stood at closing. Without an analysis window open, a plainer
`scanpath.png` is saved instead. Each run of the show gets its own folder.
The bridge writes them, and only for requests from this computer; in
webcam-only mode (no bridge) they are downloaded instead.

**MEDUSA has two looks**, chosen on its very first start-up pop-up:
*Classic* (lit eyeballs drifting over the fur, a petrified eye becomes a photo
of stone) and *Line* (white line drawing on black: almond eyes that blink and
watch the nearest gaze, an iris that fills white as the stare builds, stones
as rough outlines filled with the same stone photos). Only the look differs —
the same eyes, movement, dwell, gaze assist, cooperative marks, scores and
recordings (`results.json` notes which, as `appearance`). In *Line* P1's gaze
is a circle and P2's a square, matching the scoreboard, and there is no fur.
`?look=classic` or `?look=line` answers the pop-up in the URL; the line look
is drawn by `games/medusa-line.js`.

**MEDUSA can be competitive or cooperative, in two ways**, chosen on the next
start-up pop-up, with a short explanation for the players under each option.
*Competitive* is MEDUSA as it always was: one player's stare petrifies
an eye and that player scores. *Cooperative · look together* petrifies an eye only while both
players look at it at the same time, for the dwell time in settings. One player
alone on an eye marks it: a ring with a slot per player, the finder's in their
colour and the other's dashed, a slow pulse in the finder's colour, and
*waiting for P2* (or P1) under it — so the other player knows where to look.
Once both are on it the red dwell arc fills and it turns to stone. The score is
one shared number (*together*), on the game screen and on the analysis screen,
and recordings note which mode was played. *Cooperative · hold & strike*,
after the medusa room of Bernat's Gazeboard (25 Nov 2026), gives the players
roles: P2's gaze holds every eye within the *hold radius* (settings, 150 px by
default) still, drawn as a dotted circle in P2's colour, and P1 petrifies a held
eye with the usual dwell. An eye that is not held cannot be petrified: P1 alone
on it marks it *waiting for P2*. It shares the *together* score too.
`?mode=compete`, `?mode=coop` or `?mode=hold` answers the pop-up in the URL;
`?sim&mode=coop` tries it with the mouse as P1 and the arrow keys as P2.

**MEDUSA can watch for adaptive difficulty, in shadow mode only.** It is off by default, and switched on
in the settings panel (*adaptive difficulty*) or with `?adapt=shadow`.

- **What it estimates, per player:**
  - whether gaze is arriving;
  - a proxy for tracking accuracy;
  - precision;
  - how often stares end too early.
- **What it does with that:** logs what an adaptive controller **would** do. It never changes dwell,
  tolerance or anything else in play; active adaptation is not in this build.
- **Where the log goes:** with *Collect data*, saved with each round as `adaptive-shadow.json`; otherwise
  downloaded from the settings panel.
- **The operator display:** toggled with `d`.

Details, the log format and how to test it are in
[`shared/adaptive/README.md`](shared/adaptive/README.md).

**DUCK HUNT is played together.** It is the classic Duck Hunt (DuckHunt-JS,
MIT — see `games/duck-hunt/README.md`) set up like MEDUSA: same boot card,
same per-player glasses or webcam, same tags. There is no trigger: a duck is
shot only when **both** players look at it at once. One player on a duck marks
it with a cross in their colour, an empty slot for the other, a slow pulse and
"waiting for P2" (the same marker as cooperative MEDUSA); the moment both are
on it, it fires. Ducks fly at half the original speed (two people have
to find and follow the same one) and never head for a spot under a tag. **r** or **space** starts a new game,
**p** pauses, **u** sound, **s** settings — where the hold time, the duck
speed, the gaze assist and a *1 player needed* solo test mode can be changed.
`?sim` plays with the mouse as P1 and the arrow keys as P2.

**DUET is sung together — sound on.** Each gaze is a voice: height is pitch
(faint staff lines mark the notes), left–right is where it sits between the
speakers. Apart, the two voices waver slightly out of tune and the rings they
send out wobble; coming closer pulls both onto pure intervals; where the two
meet, a chord blooms, drawn as the Lissajous figure of the interval being sung.
Held for a moment somewhere new, it stays as a glyph and fills a dot; after
eight the piece plays itself back as a chord progression and begins again.
Every fixation rings a bell. Colours are the Okabe–Ito colour-blind-safe set
(P1 orange, P2 sky blue, harmony yellow), and P2's rings are dashed so colour
is never the only cue. **r** starts a new piece, **u** sound, **s** settings —
mood (major/minor pentatonic or hirajōshi), how close counts as together, how
long a harmony takes, volume, and an *echo* partner that follows P1, for
trying it alone. `?sim` plays with the mouse as P1 and the arrow keys as P2.

**MAGNETIC POETRY is written together.** The words of a short poem float on a
black field, framed like objects a camera has detected. The pen is the point
**halfway between the two gazes** — neither player can write alone — and a word
is taken when the pen rests on it for 0.9 s, its brackets closing and a
confidence readout climbing. Words must be taken in the poem's order. For the
first three quarters of each poem **the next word is lit** (NEXT) and the rest
step back — only it can be taken — so the two only have to agree on where to
look; the last quarter, where the poem turns, they find on their own ("the
last words are yours"), where a wrong word shakes and stays and, after 15 s
without progress, the next word glows. Settings → *show the next word* changes
how much is guided (all but the last quarter, every word, never).
When the last word lands the poem is shown whole with its title, author and
first edition, the last word pulsing like a bulb to a heartbeat, and it is
read aloud. Then both look at **next →**.

*The readings* are recordings, made once with an ElevenLabs voice ("Vince") and
shipped with the piece, so the venue needs no network and no key — the piece
just plays files from `games/magnetic-poetry/voice/`, at the *reading pace* set
in settings (0.9× by default, same pitch). Made by hand on the website, they
come in with `make-voices.mjs sheet --open` (the texts, in order, to paste) and
`make-voices.mjs import <the History zip> --set all` (matched by the time each
take was generated, every length checked against its poem). To make or remake them (only what
changed is re-recorded), put your key where the script looks for it — copy it
from elevenlabs.io, then
`mkdir -p ~/.config/elevenlabs && pbpaste > ~/.config/elevenlabs/api_key && chmod 600 ~/.config/elevenlabs/api_key` —
and run `node games/magnetic-poetry/make-voices.mjs` for its three commands:
`voices` (what your account offers), `audition "A,B,C" --play` (one poem in
each, to compare by ear) and `record "A"`. A poem without a recording is not
read at all, unless *computer voice* is chosen in settings. The look borrows from Rafael Lozano-Hemmer's tracking pieces.
The poems (`games/magnetic-poetry-poems.js`) are short on purpose: fourteen of
8–22 words — Bashō's frog in Lafcadio Hearn's 1898 version, Amy Lowell's
hokku, Christina Rossetti's *Sing-Song*, Adelaide Crapsey, Dickinson,
Stevenson — easiest first, guessable from rhyme, repetition or plain sense
until they turn at the end. A second set of nine longer ones (Crane, Hulme,
more Dickinson and Crapsey) is in settings → poems. All are public domain in
the EU and the US and were checked word for word against their first or early
editions. **n** next poem, **r** shuffle
the words, **u** sound and voice, **s** settings — the poem, how long a word
takes, how near the pen must be, hints, reading aloud, and *1 player* for
trying it alone. `?sim` plays with the mouse as P1 and the arrow keys as P2.

### At the start of every experience: two questions

Before the start card, every experience (MEDUSA, POLITICAL VISION, LIVE GAZE,
DUCK HUNT, DUET, MAGNETIC POETRY) asks, as two pop-ups (MEDUSA first asks two
more: classic or line look, then competitive or one of the two cooperative
modes — see above):

1. **How should the eye trackers find the screen?** — **AprilTags** (four
   black-and-white codes in the corners: reliable in any light, and the only
   way to tell several screens apart) or the **purple frame** (a thin line
   around the edge, nothing over the picture). The frame works best in a
   dark room, where the lit screen stands out clearly to the glasses' cameras.
   The answer switches the page *and every running bridge* at once — no
   relaunch.
2. **Collect data from this session?** — **Collect data** or **Just play**.

Click, or press **1** / **2** (return takes the highlighted one, which is the
last answer given for that experience). LIVE GAZE asks on its upload page, and
its screens and analysis windows follow that answer. ANEMONE asks nothing: it
reads only the pupils and never needs to find the screen. `?sim` links skip
both questions; `?surface=tags|frame` and `?collect=1|0` answer them in the
URL.

**Collecting data** uses LIVE GAZE's pipeline everywhere:

- **Calibration first.** After start, each player looks at five eyes until
  each turns to stone (about ten seconds), then the game begins. The median
  miss per pair of glasses corrects what is *recorded*; the game keeps its own
  feel. Nothing seen while calibrating is saved. (Not in a mouse test.)
- **Fixations** from each player's raw gaze — median filter, then the
  dispersion detector in `shared/gaze/fixations.js`, with LIVE GAZE's settings
  for neon, webcam and mouse.
- **Saved by the bridge** to
  `~/petrifeye-recordings/<experience>/<session date-time>/<NN-part>/`:
  `fixations.csv` (player, order, position 0–1 and in pixels, start, duration),
  `results.json` (the same plus players and their input, AprilTags or frame,
  calibration, settings, and the experience's own context — MEDUSA's scores),
  and `scanpath.png` (MEDUSA with the shadow estimator on adds
  `adaptive-shadow.json`). A **part** is what the experience starts over: a MEDUSA
  round (*new round*), a POLITICAL VISION cartoon (measured in the cartoon's
  own pixels), a DUCK HUNT game, a DUET piece, a MAGNETIC POETRY poem. LIVE
  GAZE writes its images exactly as before, in `live-gaze/`.
- A small **● rec** badge at the bottom of the screen says data is being
  collected and counts the fixations; the files are rewritten every 15 s, so
  closing the window loses almost nothing. Clicking the badge saves at once —
  and without a bridge (webcam only, `serve-https.js`) it downloads the files
  instead.

### If you only want the webcam

No Python, no phones, nothing to install:

```bash
node serve-https.js
```

You still need a local certificate — see "Running it locally" below.

## Running it locally

WebGazer requires a secure context (HTTPS) — plain `http://` won't work,
even on `localhost` in some browsers. A zero-dependency HTTPS static
server is included:

```bash
node serve-https.js        # defaults to port 8443
open https://localhost:8443/
```

**The Neon bridge makes its own certificate** on first run if `.certs/` is
empty, using the `openssl` macOS already ships — so a fresh clone just works,
and you click through one browser warning. It writes the files where
`serve-https.js` looks for them too, so starting the bridge once also equips the
webcam-only server.

Use [mkcert](https://github.com/FiloSottile/mkcert) instead only if you want
**no warning at all** (it installs a local CA your browser trusts). Put the
files in `.certs/` and the auto-generation step is skipped:

```bash
brew install mkcert          # or see the mkcert README for your OS
mkcert -install               # trusts a local CA in your system/browser
mkdir .certs
mkcert -key-file .certs/key.pem -cert-file .certs/cert.pem localhost 127.0.0.1 ::1
```

`.certs/` is gitignored — regenerate it locally, don't commit it. To test
from another device on the same LAN, regenerate the cert with that
device's target IP included (`mkcert ... 192.168.x.x`) and note that the
other device won't trust your machine's local CA — it'll show a cert
warning that's safe to click through.

## Two inputs: webcam or Pupil Labs Neon

The boot screen offers a choice of tracker.

- **webcam** — WebGazer, zero setup, needs the 9-point click calibration.
  Served by `serve-https.js` as before.
- **neon glasses** — Pupil Labs Neon. Calibration-free, far more accurate,
  but needs a local Python bridge running.

**Guided setup for Neon: open [`setup-neon.html`](setup-neon.html)** — an
eight-step wizard that walks through the hardware, the phone, the network,
and the bridge one step at a time, and can actually test the connection and
marker visibility rather than just asserting they work.

Normally you start it with the launcher (see **Installing on another
computer** above), which finds the phones and starts one bridge per phone:

```bash
~/dev/medusa-bridge-venv/bin/python bridge/start_multiplayer.py
```

A single bridge by hand, for one pair of glasses only:

```bash
~/dev/medusa-bridge-venv/bin/python bridge/neon_bridge.py --port 8443 --address PHONE_IP
```

Run the bridge *instead of* `serve-https.js` — it serves the app itself, on
the same port and cert. The venv keeps these (opencv, pupil-apriltags, PyAV)
out of your system/conda Python and is disposable: delete and recreate it
freely, as long as it stays outside any synced folder.

Because the bridge serves both the page and the gaze socket on the **same
origin**, clicking through Chrome's self-signed-certificate warning once
covers both. That matters: a WebSocket to an untrusted cert fails *silently*,
with no prompt to click.

### Why Neon needs a bridge at all

Three things make a direct browser↔glasses connection impossible, not merely
awkward:

1. **Gaze arrives over RTSP.** Browsers have no RTSP support of any kind.
2. **Neon reports scene-camera coordinates, not screen coordinates.** It is
   head-mounted — it knows where you are looking inside its own forward
   camera's field of view, not where that lands on a monitor. Converting
   requires locating the screen with **AprilTag markers** and solving a
   homography; Pupil Labs' implementation
   ([`real-time-screen-gaze`](https://github.com/pupil-labs/real-time-screen-gaze))
   is Python-only.
3. **Mixed content.** The page must be HTTPS for the webcam path, and the
   Companion API is plain HTTP on the LAN.

`bridge/neon_bridge.py` does all three and hands finished **screen pixels** to
the page over a WebSocket. Because the bridge also *serves* the page, that
socket is same-origin — no mixed-content problem and no second certificate to
trust. `shared/gaze/neon-source.js` is then just another `GazeSource`, and
`sketch.js` never learns any of this happened.

### Getting the tags off the artwork

The surface is re-solved from the AprilTags every scene frame, so they have to
be visible whenever gaze is being mapped — and they must stay high-contrast,
since dimming them to blend in destroys detection. Three ways to live with
that, via `--marker-mode`:

| Mode | Tags on screen | Accuracy | Use for |
|---|---|---|---|
| `always` (default) | permanently | best | calibration, tuning |
| `flash` | ~14% of the time | softer under head movement | screening if on-screen is unavoidable |
| `off` | never | best, if printed large | **finished installation** |

`flash` works because the bridge caches the last surface solve for
`--surface-hold-ms` (2.5s default), so gaze keeps mapping through the dark
phase; the tags only need to reappear before that cache expires. The cost is
that head movement during the dark phase isn't tracked, so the mapping drifts
until the next pulse. Tune with `--flash-on-ms` / `--flash-period-ms`.

**For the finished piece, print the tags and mount them around the monitor
bezel, then run `--marker-mode off`.** Nothing touches the artwork, the tags
can be far larger (which is what detection actually wants), and accuracy is
better than any on-screen option. Fetch them from `/markers/0.png` … `3.png`
and edit `marker_verts()` so the coordinates match where you physically put
them — note those may fall *outside* the screen bounds, which is fine.

`--surface-hold-ms` also helps in `always` mode: it rides out blinks, motion
blur and brief head turns that would otherwise freeze the pointer for a frame.

## Architecture — the part that matters for swapping trackers

The eye-tracking pipeline is deliberately isolated into two layers so
WebGazer can be replaced later without touching the rest of the app:

- **`shared/gaze/webgazer-source.js`** / **`neon-source.js`** — the two
  tracker adapters. Each registers itself into `window.GazeSources` under a
  key the boot screen offers; `gaze-controller` picks one at selection time.
  `webgazer-source.js` is the *only* file that touches the global `webgazer`
  object, and `neon-source.js` the only one that knows the bridge exists.
  Both implement the same small `GazeSource` interface:
  ```
  GazeSource.start(onSample) -> Promise<void>
    Resolves once the camera/model is ready. Calls onSample({x, y}) in
    page pixel coordinates each time a new prediction arrives.
  GazeSource.stop() -> void
  GazeSource.recordCalibrationClick(x, y) -> void   (optional)
  GazeSource.needsClickCalibration -> bool
    false skips the 9-point click grid (Neon is calibration-free) while
    still running the look-only validation sweep.
  ```
  To add a tracker: write a new file registering into `window.GazeSources`
  with this same shape and add it to `index.html`. Nothing else in the
  codebase needs to know — the Neon integration touched no sketch code.

- **`shared/gaze/gaze-controller.js`** — library-agnostic. Drives the
  walk-up boot cinematic (black boot screen → fullscreen → full-screen
  face scan → zoom into the eyes → docked feed + red-dot calibration →
  "gaze link established" → game), smooths the raw gaze signal
  (exponential smoothing, see `SMOOTHING` — WebGazer's raw output is
  noisy; heavier smoothing trades responsiveness for stability), and
  feeds samples into `Tracking.setExternalPointers()`.

- **`shared/tracking.js`** — the pointer abstraction the actual sketch
  reads from. `Tracking.getPointers()` returns `[{id, x, y}, ...]`
  regardless of whether the source is gaze, mouse, or something else.
  `sketch.js` never imports WebGazer or gaze-controller directly.

- **`shared/attention.js`** — `AttentionArbiter`, the winner-take-all
  focus resolver. See "Accuracy" below; this is the piece that makes a
  ~40px target reachable with a ~175px-accurate signal.

- **`shared/dwell.js`** — generic "how long has a pointer been on this
  target" tracker (`DwellTarget`), used for the stare-to-petrify timing.
  Not gaze-specific. `decayPerSec` controls how fast accumulated dwell
  drains once contact is lost (default `Infinity` = instant reset, right
  for a mouse; the sketch passes a finite value for gaze).

- **`shared/fur-field.js`** — the background fur rendering/physics.
  Decorative, no coupling to tracking.

- **`shared/stylesheets.js`** — in every page's `<head>`, after its
  stylesheets: once the page has loaded, any stylesheet that did not arrive is
  fetched again (up to three times), instead of the page running the whole
  session without it. A missing `tuning.css` once left MEDUSA's hidden settings
  panel as a full-width block that pushed the eyes 413px down on a projector.
  Chrome gives a failed stylesheet an empty sheet rather than none, so it is
  judged by its rules. A new page should include it too.

- **`shared/gaze/duo-session.js`** (+ `duo.css`) — everything around a
  two-player game that is not the game: the boot card with each player's
  Neon/webcam choice, the webcam calibration, the settings gear and its common
  toggles and keys, the trouble panel, and the mouse + arrow-key stand-in.
  DUCK HUNT, DUET and MAGNETIC POETRY are built on it; a new two-player piece
  only writes its own frame loop and passes `app`, `onStart` / `onKey` — and
  gets the start-up questions and data collection with it.

- **`shared/gaze/session-setup.js`** — the two start-up pop-ups (AprilTags or
  purple frame; collect data or not). Applies the first through
  `GazeAggregator.setSurfaceSource`, which tells the page's `Markers` and
  every bridge together.

- **`shared/gaze/data-collection.js`** — LIVE GAZE's measuring and saving for
  any experience: five-eye calibration, fixations from raw gaze, parts,
  autosave through the bridge (`POST /api/save-analysis`, from this Mac only),
  the rec badge. An experience calls `init`, then `calibrate` → `begin` on
  start, and `newPart(label)` when it starts over.

- **`sketch.js`** — the actual scene (p5.js). Reads `Tracking.getPointers()`
  and `DwellTarget`, knows nothing about WebGazer.

## Accuracy — the central problem, and what's done about it

Consumer webcam gaze estimation is inherently far less precise than a
mouse. WebGazer's own published evaluation reports **~175px mean error /
4.17° visual angle**, notably worse vertically (~141px) than horizontally
(~73px), and it **drifts from ~5cm to ~10cm over 20 minutes** because it
has no head-pose model at all.

That number is the whole design constraint here: a blob body is 28–46px.
Requiring the estimate to land *inside* the blob asks for 4–6× more
precision than the tracker can deliver, and no amount of smoothing or
image tuning closes that gap.

**Why "read the eyes more sharply" doesn't help.** WebGazer's actual
feature extraction is `resizeEye(eye, 10, 6)` → grayscale →
`equalizeHistogram(...)`: each eye becomes a **10×6 = 60-pixel grayscale
thumbnail**, both eyes concatenated into a 120-dim vector, mapped to
screen coordinates by *linear ridge regression*. It already
histogram-equalizes, and a better camera or sharper image is discarded by
that downsample. The features are raw pixel intensities containing no
explicit iris position and no head pose — which is exactly why it holds
up right after calibration and falls apart when you shift in your seat.

So the accuracy work is in three layers, none of which is "tune the
image":

1. **Winner-take-all attention** (`shared/attention.js`). Rather than
   asking each blob "is the pointer inside me?", the arbiter asks the
   pointer "of everything nearby, which are you most likely looking at?"
   and awards exactly one. This turns an *absolute* accuracy problem into
   a *relative* one — the estimate only has to be nearer the intended
   blob than any other, which is a far easier bar with sparse targets.
   `switchMargin` makes the current pick sticky so jitter can't flicker
   the lock between two similar-distance blobs.

2. **Affine correction from a held-out validation sweep**
   (`gaze-controller.js`). A large share of WebGazer's error is
   *systematic* — wrong gain and constant offset, worse in Y than X — and
   a per-axis least-squares fit removes exactly that. The fit cannot come
   from the calibration clicks (the regression was just trained on them,
   so its residual there is ~0 and the fit would learn nothing), so after
   the click grid there's a short **look-only sweep over 5 fresh points**.
   That residual is real generalisation error, so it both fits the
   correction and produces the only honest accuracy number in the system
   — which is what the `±NNNPX` readout shows and what the sketch uses to
   size its assist radius. Guards reject a degenerate or implausible fit
   (non-positive or out-of-range gain, frozen tracker, <3 usable nodes)
   and keep identity rather than ship something inverted.

3. **Dwell decay instead of instant reset** (`shared/dwell.js`). A webcam
   estimate drops out for a frame or two constantly; zeroing progress on
   every blip means a visitor who stares steadily for 1.9 of the required
   2.0 seconds can never actually finish. Progress now drains at a finite
   rate, so brief noise is survivable while a deliberate look-away still
   releases the target in about a second.

`SMOOTHING` in `gaze-controller.js` (0.8) remains the lever for trading
shake against latency, but it is a lowpass filter, not an accuracy fix —
the ceiling underneath it is set by the 10×6 feature vector above.

### If you want to go further

The tracker itself is the remaining bottleneck, and the `GazeSource`
interface exists precisely so it can be replaced.
[WebEyeTrack](https://github.com/RedForestAi/WebEyeTrack) (MIT, npm
`webeyetrack`) is the strongest current candidate: 2.32cm on GazeCapture,
explicit head-pose modelling (only ~20% drift over 20min vs WebGazer's
49%), inference in a Web Worker so it stops competing with the p5 render
loop, and free blink detection. Its API maps almost 1:1 onto
`GazeSource` — `initialize()`→`start()`, `onGazeResults`→`onSample`,
`handleClick(x,y)`→`recordCalibrationClick(x,y)` — and its few-shot
personalization wants k≤9 samples, which the existing 3×3 grid already
provides. Caveat: it was v0.0.2 at time of writing, so keep
`webgazer-source.js` around as the fallback.

### Replacing the AprilTags (experimental)

The tags work but sit on top of the artwork. The candidate replacement is a
thin bright **frame** drawn around the screen edge (`--frame-px`,
`--frame-color`): four straight edges are easy to find in the scene image and
pin the screen's corners down more precisely than four small tags.

To judge it on real data rather than guesses, double-click
**`Record PetrifEye.command`**. It runs the piece normally with the frame
drawn *alongside* the tags, and each bridge records the scene video, gaze,
the detected tags and the tag-based screen position to
`~/petrifeye-recordings/` (`bridge/recorder.py` documents the files). The
tags give the right answer for every frame, so a frame detector can be
scored against them offline. Recordings are ~90 MB a minute per pair of
glasses and stay on the Mac. Stop with ctrl-c so the video is finalised.

**Playing without the tags:** answer **purple frame** when an experience asks
how to find the screen (or double-click **`Frame PetrifEye.command`**, which
starts with that answer). The
tags are not drawn at all; the bridge finds the screen from the frame alone
(`--surface-source frame`), tracking it from frame to frame (~2 ms) and only
searching the whole image when it loses it. Replayed against the tags on real
recordings, it placed the same gaze a median 3-5 screen px from where the
tags put it (worst 19 px), in a dim and a lit room. One display per bridge
for now: LIVE GAZE's multi-screen mode still needs the tags. If anything
misbehaves, answer AprilTags at the next start. The bridge switches between
the two on the page's word (`{type:"surface"}` on the gaze socket); its
command line only sets the one it starts with.

## Keyboard shortcuts (in the running scene)

| Key | Action |
|---|---|
| `f` | Toggle the fur background (off by default) |
| `m` | Pause to mouse control (camera stops, but the trained model is kept — instant resume with `e`) |
| `e` | Resume gaze control (or start fresh if it was never running) |
| `t` | (Re)start camera + calibration — full retrain |
| `s` | Toggle the eye-size/dwell/assist tuning panel |
| `r` | Reset all petrified blobs |

The **gaze assist** slider in that panel is the capture radius described
above. It's set automatically from the error measured during calibration
(`error × 1.1`, clamped to 90–320px) and can be overridden live. Lower it
for tighter, more deliberate targeting; raise it if visitors are
struggling to land on anything. It only applies to gaze — mouse control
stays pixel-exact, since a mouse doesn't need help.
