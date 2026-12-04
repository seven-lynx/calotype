# guide

One edition, on the machine `docs/research.md:82-90` describes, with the commands in the order a
first run reaches for them and the output each one printed. `docs/cli.md` is the reference - what a
verb writes, what it exits with; this page is the walk, so every block below is output rather than a
shape, and a reader can hold their own screen beside it.

The project is a scratch directory (`%TEMP%\calotype-live-03` on this machine) and its only edits are
the two `docs/install.md` asks for: `engine.home` in `calotype.json`, and the three weight files in
the profile's `model`, `textEncoder`, `vae` and `files`. `calotype init` wrote everything else and
ended on `next    calotype doctor`.

## 1. What is missing, before a socket is opened

```powershell
calotype doctor
```

```
ok   project    C:\Users\Seito\AppData\Local\Temp\calotype-live-03\calotype.json
ok   profile    klein-4b-fp8 - 1024x1024, 4 steps, klein-4b-fp8.json
ok   license    apache-2.0 - unrestricted commercial use
ok   weights    3 files present under C:\AI\ComfyUI_windows_portable\ComfyUI
ok   engine.url http://127.0.0.1:8188
skip engine     not probed (pass --live)
skip ollama     not probed (pass --live)
ok   disk       142.6 GiB free

summary  6 ok, 0 warn, 0 FAIL, 2 skip
```

`skip` is a result and not a pass. The config was read, and the engine behind it was not asked
anything, so those two lines say what this run decided about them: nothing. The `weights` line is the
one that can catch a wrong file name, and it is why `docs/install.md` has you record the three paths
in the profile - a profile carrying no `files` prints `skip` here on a machine holding no weights at
all.

## 2. The same check with the services probed

```powershell
calotype doctor --live
```

```
ok   project    C:\Users\Seito\AppData\Local\Temp\calotype-live-03\calotype.json
ok   profile    klein-4b-fp8 - 1024x1024, 4 steps, klein-4b-fp8.json
ok   license    apache-2.0 - unrestricted commercial use
ok   weights    3 files present under C:\AI\ComfyUI_windows_portable\ComfyUI
ok   engine.url http://127.0.0.1:8188
ok   engine     0.47.0 at http://127.0.0.1:8188
ok   vram       8.0 GiB total, 6.9 GiB free
ok   ollama     0.40.19 at http://127.0.0.1:11434
ok   disk       142.6 GiB free

summary  9 ok, 0 warn, 0 FAIL, 0 skip
```

The version on the `engine` line is the one `docs/compat.md` pins, and it is also what every run's
`run.json` records: an edition is reproducible against an engine version, not against "ComfyUI".
`ollama` is the optional sidecar - `expand` and `critic` are the only verbs that ask it anything - so
a machine without it prints a `warn` here and still exits 0, because a run does not touch it.

`doctor` exits 0 when nothing is missing, 2 when the machine is the problem (engine down, a card
smaller than the profile's `expect.vramGb`, under 5 GiB free), and 3 when the project is (no profile,
a `calotype.json` that is not JSON, a weight file the profile names that is not there).

## 3. What the edition would be, before anything is spent

```powershell
calotype plan
```

```
warn  templates/smoke.md:6: "no text overlays" names what is not there, and FLUX.2 has no negative prompt - say what fills the frame instead

plan    templates/smoke.md x vars/example.csv at klein-4b-fp8 - 1024x1024, 4 steps, 6 rows

step  seed              file
0001  752788257012442   0001__a-matte-black-coffee-tumbler__s752788257012442.png
0002  2303586621784840  0002__a-cream-knit-sweater__s2303586621784840.png
0003  2182805695116415  0003__a-brass-desk-lamp__s2182805695116415.png
0004  4358086521649419  0004__a-stoneware-mug__s4358086521649419.png
0005  1063235343342648  0005__a-folded-wool-blanket__s1063235343342648.png
0006  4491376680165620  0006__a-glass-bud-vase__s4491376680165620.png

images  6
minutes unknown - the profile does not say expect.secPerImage
disk    24.0 MiB - 6 images at 4 bytes per pixel of 1024x1024: the raw size, not a measurement
```

Two things to read twice. The seeds and the file names are printed here and are the ones the run
writes: they are derived from the template, the resolved row and the profile's hash, so the same grid
renders the same edition next month. And `minutes unknown` is the honest answer - this profile
carries `expect.secPerImage: null`, so `plan` will not invent a number; `docs/compat.md` has the
times measured instead.

The `warn` is the lint in `src/prompt.js` reading the template's last clause: `no text overlays`
names what is not there, and FLUX.2 has no negative prompt to put it in. `docs/prompts.md` says what
to write instead. A warning moves no exit code, here or at any verb, because none of it is a fact
about a picture.

## 4. Four images, and then the rest

```powershell
calotype run --limit 4
```

```
warn  templates/smoke.md:6: "no text overlays" names what is not there, and FLUX.2 has no negative prompt - say what fills the frame instead
warn  klein-4b-fp8.scheduler is "simple", and graphs/flux2.json declares no scheduler - the key moves the seed and nothing else, so two values of it render one graph

step  0001  done  104.3 s
step  0002  done  45.1 s
step  0003  done  45.1 s
step  0004  done  45.1 s

run     2026-12-03T23-23-46-263Z
status  partial
counts  6 planned, 4 done, 0 failed, 0 skipped, 2 remaining

step  status     file
0001  done       0001__a-matte-black-coffee-tumbler__s752788257012442.png
0002  done       0002__a-cream-knit-sweater__s2303586621784840.png
0003  done       0003__a-brass-desk-lamp__s2182805695116415.png
0004  done       0004__a-stoneware-mug__s4358086521649419.png
0005  pending
0006  pending
```

That took 239.6 s of wall clock for four images on this card, and the screen said so as it went: a
`step` line as each image lands, carrying the `ms` the log records for that step - 104.3 s for the
first, which pays for loading the text encoder, and about 45 s for each one after it. The number on
the line and the number in `events.jsonl` are one reading of the clock, so a run that has not said
`0005` yet is a run whose fifth image has not landed. What it prints at the end is the report
`calotype status` prints - not a summary of it, the same lines. `pending` is the fold's word for a
step the log has not called done, and `partial` is the word for a run that ended over an edition it
did not finish: `--limit` rendered the four above and left two to `resume`, so `done` would have been
the count's contradiction rather than a summary of it.

`--limit` is how a first edition is tried before a whole grid is spent, and the log is the record of
those four. The other two are `resume`'s:

```powershell
calotype resume
```

```
warn  klein-4b-fp8.scheduler is "simple", and graphs/flux2.json declares no scheduler - the key moves the seed and nothing else, so two values of it render one graph

run     2026-12-03T23-23-46-263Z
status  done
counts  6 planned, 6 done, 0 failed, 0 skipped, 0 remaining

step  status     file
0001  done       0001__a-matte-black-coffee-tumbler__s752788257012442.png
0002  done       0002__a-cream-knit-sweater__s2303586621784840.png
0003  done       0003__a-brass-desk-lamp__s2182805695116415.png
0004  done       0004__a-stoneware-mug__s4358086521649419.png
0005  done       0005__a-folded-wool-blanket__s1063235343342648.png
0006  done       0006__a-glass-bud-vase__s4491376680165620.png
```

93.6 s for the two, and no line per image: the heartbeat is `run`'s loop, and `resume` says what it
did when it is done. `resume` renders the steps the log does not call done, at the seeds the grid and
`run.json` already fixed, so it writes into the same directory and never a second one - and it
re-reads the template, the grid, the profile and the graph, refusing if any of those four hashes has
moved since the manifest was written.

Ctrl-C during `run` pauses instead of killing: the image in flight is finished, the log ends on
`run.pause`, and the same `resume` finishes the edition - unless the image in flight was the last one,
because an edition that is rendered is not paused and its log ends on `run.end`. A file named `.pause`
in the run's own directory does the same from outside the process.

## 5. The spreadsheet, the copy, and the check

```powershell
calotype run.csv
```

```
wrote   runs/2026-12-03T23-23-46-263Z/run.csv - 6 steps
```

One row per planned step, written beside the log it was folded from, so the spreadsheet and
`calotype status` cannot disagree about step 4. The rows come from the record and never from a
listing of `images/`: a run whose images were deleted writes the same table, and a step that failed
keeps the seed its `step.start` named.

```powershell
calotype export --out editions/smoke
```

```
wrote   editions/smoke - 12 files from 6 of 6 steps
```

Twelve files: the six PNGs and the six sidecars carrying their prompts, copied flat - no `images/`
under `editions/smoke`, because the recipient wants the pictures and the sentences rather than this
project's layout. The target has to be empty or absent, and the verb refuses rather than merging two
half editions into one directory.

```powershell
calotype verify
```

```
ok   runs/2026-12-03T23-23-46-263Z/images/0001__a-matte-black-coffee-tumbler__s752788257012442.png  1624819 bytes, sha256 5ce3b2073950
ok   runs/2026-12-03T23-23-46-263Z/images/0002__a-cream-knit-sweater__s2303586621784840.png  1673894 bytes, sha256 66e60062e436
ok   runs/2026-12-03T23-23-46-263Z/images/0003__a-brass-desk-lamp__s2182805695116415.png  1721792 bytes, sha256 f89941639dc1
ok   runs/2026-12-03T23-23-46-263Z/images/0004__a-stoneware-mug__s4358086521649419.png  1634310 bytes, sha256 da34354c9d77
ok   runs/2026-12-03T23-23-46-263Z/images/0005__a-folded-wool-blanket__s1063235343342648.png  1606973 bytes, sha256 46445470e764
ok   runs/2026-12-03T23-23-46-263Z/images/0006__a-glass-bud-vase__s4491376680165620.png  1696115 bytes, sha256 24bcf2361920
summary 6 images, 6 ok, 0 FAIL, 0 skip
```

Every image is compared twice - its digest and byte count against the sidecar beside it, and its
digest against the one the `step.done` event recorded - and any disagreement exits 1. So `verify`
answers whether the edition on the disk is the edition the log describes, which is a different
question from whether the pictures are any good, and the one this tool can settle.

## 6. What a run leaves in `runs/<stamp>/`

```
run.json      the four inputs with their hashes, the engine version, the weight files
events.jsonl  appended as it went: a line per step.start, step.submit and step.done
run.csv       folded out of the log above, by `calotype run.csv`
images/       0001__a-matte-black-coffee-tumbler__s752788257012442.png with its .json beside it
```

`events.jsonl` is the record everything else is derived from, one JSON object per line, and the line
carrying the measurement is:

```
{"v":1,"ts":"2026-12-03T18:25:25.493-05:00","seq":4,"type":"step.done","step":1,"seed":752788257012442,"ms":52999,"image":"0001__a-matte-black-coffee-tumbler__s752788257012442.png","sha256":"5ce3b2073950dcb3acb1a1bb1f7949534df9e45adc9652047483265d039fc53d"}
```

The six `ms` values of this edition are 52999, 50503, 45668, 43710, 46915 and 46280 - the numbers
`docs/compat.md` records, read out of the log instead of off a stopwatch beside the screen. The image
is written before the event that claims it, so a kill can leave a step the fold calls in flight and
never an image the log has not heard of.

## 7. When a command stops with a code

| Code | Then |
|---|---|
| 0 | done. `run` also exits 0 when it paused, and `resume` finishes it |
| 1 | a check found something: a step failed and the edition has a hole, or `verify` found a digest that disagrees. The `FAIL` line names the step |
| 2 | the machine: the engine is not there, the card is too small, the disk is full. `doctor --live` is the command that tells those apart |
| 3 | the project: a file, a flag or a licence is wrong, and nothing was spent finding out |
| 4 | a stop you asked for - a budget ran out, or the run was aborted - and the log is whole, so `calotype resume` finishes it |

`docs/troubleshooting.md` is the same five codes as sentences: find the code the shell returned, then
the line you were shown, then the fix.
