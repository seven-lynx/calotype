# Changelog

The fold of `git log`: one bullet per commit, under the heading the commit's own type names - `feat`
is Added, `fix` is Fixed, `docs` is Docs, `test` is Tests, and anything else is Changed. Newest
first, one line each, so a reader can hold a bullet against the commit it names.

The line ships in the commit that makes the change. A line written then cites no sha, because the sha
does not exist until the commit does; the fifty lines under `0.1.0` were folded from
`git --no-pager log` on 2026-12-03, after the fact, and each cites the seven characters it was read
from.

`.githooks/pre-commit` refuses a commit that stages no new bullet, and `npm run hooks` arms that gate
in a clone. `test/changelog.test.js` holds the shape and joins the newest dated section to the
`version` in `package.json`, so a bump without a section is a red suite.

Headings are [Keep a Changelog](https://keepachangelog.com/1.1.0/) 1.1.0, and versions are SemVer.

## [Unreleased]

### Added

- check the two Ollama models `expand` and `critic` name against the tags the sidecar holds, because `doctor` asked `/api/version` and stopped there: on the machine the first real edition was rendered from it printed `ok ollama 0.40.19 at http://127.0.0.1:11434` while holding neither `qwen3:8b` nor `qwen3-vl:8b`, and the first `expand` would have refused at exit 2 three verbs later. The line is `ollama.models`, read from `GET /api/tags` through the client `src/ollama.js` already had, and it stays a `warn` and never a `FAIL` so a download nobody asked for cannot move the exit code; a held `latest` tag satisfies a wanted tag of the same base name, because `qwen3:latest` and `qwen3:8b` are one set of weights published twice.

- print a `step` line per image while `resume` renders, because `run` printed one from its loop at `src/run.js:577` and `resume` called the same `renderStep` at `:867` and threw its answer away: finishing 180 of 200 images after a kill was a blank screen until the report, and the operator could not tell a card that had stopped from one that was still working. `resume` now reads the same `say` seam `run` does - its warnings drained before the first image, one `step` line per image at the edition's ordinal, the report under a blank line - and a caller that hands in no `say` gets the lines back exactly as before.

- record `--skip N[,N]` in a run's log, because `step.skip` was folded, printed and honoured with nothing in the tree that appended one: `0 skipped` was a count no log could move, and a step the operator had decided against came back at every `resume`. The events are appended before the first image, in step order, so the decision reads where it was made; a skip past the edition is exit 3 naming the count, and one that leaves nothing to render is the empty pass `--limit 0` already refuses.
- print a `step` line per image while `run` renders, because a six-image edition printed nothing for 239.6 s and a hung render looked like a working one; the line carries the `ms` the step's own event records, so the screen and `events.jsonl` are one measurement.

### Changed

- store `src/state.js`, `docs/guide.md`, `docs/cli.md`, `test/state.test.js` and `test/status.test.js` as LF, because the step that added the `partial` word wrote CRLF over all five and `cfc5a2b` read as a 1250-line rewrite; the tracked tree is LF on disk now, so the next step starts from LF rather than from a working copy git had been carrying as CRLF.
- store `test/graph.test.js`, `test/plan.test.js` and `test/run.test.js` as LF, because the edit that moved seven pins wrote CRLF over all three and `01abdf4` read as a rewrite.
- store `src/doctor.js` and `test/doctor.test.js` with LF, because the edit that changed seven lines wrote CRLF over the whole file and `c661eca` read as a rewrite.

### Fixed

- stop `init` writing `scheduler: "simple"` into a profile whose own graph declares no scheduler, because `run` names every render key the graph cannot read (`src/run.js:195`): the first image of the first run of a project nobody had edited printed `warn klein-4b-fp8.scheduler is "simple", and graphs/flux2.json declares no scheduler` on every image after it, and the fixture profile at `test/tree.js:46` never carried the key at all. A profile `init` writes is now one its own graph can honour, and `test/init.test.js` holds it there by reading `RENDER_KEYS` against `graphs/flux2.json`.

- report a pause over a log a `--limit` run already closed as `paused` rather than `partial`, because `runStatus` tested `state.run.closed` before `state.run.paused`: a `resume` appends `run.pause` to a log `run.end` closed, the fold then holds both, and the one word a person reads named the ending - hiding the verb, `resume`, that answers the pause. `paused` now outranks the ending, `aborted` and `failed` keep their places above it, and a closed log no stop touched still reads `partial`.
- finish a `run` or a `resume` that was interrupted during its last image instead of appending a `run.pause` to a log whose every step is `done`: both loops asked `control.pending` after every image and the last one included, so the log said `paused`, `stopLine` named a `resume`, and that `resume` was the exit-3 empty pass - a run with no verb that would finish it. A stop with no image left to wait for is discarded, the log ends on `run.end`, and the code is what the counts earned; the `run.pause`/`run.abort` before the last image are unchanged.
- unnest the four `expand` tests a missing `});` had left inside `test/expand.test.js:75`, because Node 22 cancels a subtest its parent never awaited (`test did not finish before its parent and was cancelled`) where Node 24 merely won the race: the three node 22 jobs were red at `8c0990c` on `not ok 181` and its subtests `1`-`4`, and the suite still read 403 pass because the four ran either way.
- re-pin the seeds `plan` prints and `run` submits to the weights `init` now writes, because `14-live/01-names` moved two render keys: the suite reads 389 pass and 0 fail where it read 382 and 7.
- a Ctrl-C during `resume` now finishes the image in flight and pauses instead of killing the verb: the resume owns the same `createControl` `run` does (`signals` is forwarded by `main`), asks it between the steps left, appends `run.pause`/`run.abort` instead of a `run.end` it did not earn, and disposes the listener in its `finally`, so the process still dies on Ctrl-C afterwards. The codes are `run`'s - a pause is 0, an abort is 4 - and a `stop` line names the remainder it was rendering.
- warn against the card's free memory as well as its total, so a profile that outgrows what is left of it is caught before the driver streams the rest from RAM.
- call a `--limit` run `partial` rather than `done`, because `run.end` closes the run and not the edition: `docs/guide.md` printed `status  done` above `2 remaining`, and `docs/cli.md` documented a `status  ended` the fold has no word for.

### Docs

- keep a changelog, one line per commit, so the history reads without git (backfilled from the fifty commits that built `0.1.0`).

## [0.1.0] - 2026-12-03

Not tagged and not published: `calotype --version` prints this, and the README says the npm release is
not built. The fifty commits below are the ones that built it.

### Added

- critic reviews a finished edition with the vision model (ac0cd8c)
- expand turns a grid row into a longer sentence (74e53b3)
- one module speaks to the sidecar, and doctor asks it (36c9dd1)
- export copies what the log calls done (b9d4121)
- verify hashes the pixel against the sidecar (d09346b)
- fold a run's log into run.csv, so an edition opens in a spreadsheet (b9e04eb)
- print the GiB /free actually freed, so eject is a measurement and not a success line (79b28b9)
- lint the sentence on the line it sits, so a negation is a warning before it is an image (1b5c372)
- stop on the clock between images, so --max-minutes costs the edition and not the card (5a5c75e)
- pause at an image boundary on SIGINT and abort on the second, so a stop costs the image in flight and not the edition (ac6cea9)
- finish the steps a run log does not call done, so a kill costs the images it lost and not the edition (483b0f7)
- submit the edition a step at a time, so the manifest counts what the log says and not what a counter hoped (bb5589a)
- write the image beside its record, so a kill leaves a record and never an image (1179642)
- load the graph a profile names and fill only what it declares, so a file missing FluxGuidance stops at exit 3 instead of at the engine (438b4f0)
- print the fold as calotype status, so what is left is a question for the log (993d5cb)
- read the log with its holes, so a torn line warns and an edited one is named (b09303d)
- fold the log into one status, so a resume asks the record and not the directory (648e683)
- append one event and flush it, so a kill can tear only the last line (551a32a)
- price an edition from a template and a grid, so plan opens no socket (d6d6c5b)
- name an image NNNN__slug__sSS, so a 60-character Windows name is decided before the render (11ab273)
- derive the seed from the four parts a render reads, so a wording change is a new edition (82ddb92)
- parse a grid as a documented CSV subset, so a short row stops at exit 3 (d5ffdd3)
- parse a template as flat frontmatter and placeholders, so a nested key stops at exit 3 (2beb147)
- scaffold calotype with the ComfyUI client and doctor (0cf6617)

### Changed

- init names the weights ComfyUI ships (ef4ccba)
- one listing decides both what is printed and what is opened (f0a86da)

### Fixed

- name a profile by the file it lives in, so two profiles cannot share one (2809627)
- prove prose inertness with 200 draws, so the resume property is not three examples (e1434ee)
- hash only what a render reads, so a comment does not re-render the edition (1a35a00)
- check the engine url doctor was given, so a LAN address says so (3d3b4b7)
- keep the reason a prompt was refused, so a bad graph names its node (1ab0bac)
- fold a history entry to its state, so a failed render is not a finished one (119b7c9)
- map the exit code from the error type, so a crash is not a bad project (292a2a8)
- name the error a plan error, so the layer is in the type and not in TypeError (3c6cf98)
- read the version from package.json, and run the test files only (2672f3c)
- refuse a flag the verb does not read, and name the one it meant (80f9caf)
- read --live=true as a boolean, so the probe is not skipped (a8f03d5)

### Docs

- run the master checkout from the extraction root (cc5043e)
- the guide quotes the run, not the code (bd49759)
- the install block names a command the tree can run (48727ee)
- the three verbs reach the pages and the help (1ad9e52)
- put the resume bullet back in its own section, so the page ends on --version (c1d14c8)
- name every flag the grammar reads in the help, so the surface is documented where it is met (ebaeb8c)
- say what each verb does rather than what it does not, so the README is the claim it can keep (df972c1)
- answer each failure under the exit code that sent you there, so the sentence is searchable (02f9aee)
- document every verb on one page, so a verb is done when a stranger can read what it exits (6326084)
- keep the plan out of the repository (c183d20)
- land the plan, the evidence it rests on, and the install page (353a187)

### Tests

- assert the layout in segments, so the suite is green on a filesystem that is not this one (eaa29f7)
- close the docs test where it ends, so its sections are tests and not cancelled subtests (97c12e0)
