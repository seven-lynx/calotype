# cli

Every verb, what it prints, what it writes and what it exits with. `calotype help` is the same
surface on one screen; this page is the half the screen has no room for.

The exit codes are the contract with a shell and with CI:

| Code | Means | Whose problem |
|---|---|---|
| 0 | done - nothing was missing, or the run finished | nobody |
| 1 | a check found something: a step failed, an edition has a hole | the project, or the engine |
| 2 | the environment: no engine, no disk, no permission | the machine |
| 3 | the plan: a file, a flag or a licence is wrong | the project |
| 4 | a stop - a budget ran out, or the run was aborted - whose log a `resume` finishes | nobody; it is a stop |

A crash in this tool also exits 1, with `FAIL  <message>` and its stack: it is not the operator's
project, so it must not exit 3, and the person reading the stack is the one who can report it. Every
section below says which of these its verb can return.

Four things hold for every verb. It takes `--help`/`-h` and `--version`/`-v` without reading anything
else. It operates on `CALOTYPE_ROOT` when that is set, and on the working directory otherwise. A
boolean flag takes `=true|false|1|0`, and any other word is a plan error naming the flag. And nothing
writes outside `runs/` except `init` (the project's own files), `expand` (a page under `prompts/`, or
where `--out` says) and `export` (where `--out` says).

## calotype init

```powershell
calotype init [--force]
```

Writes the five things a first `doctor` can read: `calotype.json`, `profiles/klein-4b-fp8.json`,
`templates/smoke.md`, `vars/example.csv` and `graphs/flux2.json`; creates the four directories they
live in; and appends `runs/` to `.gitignore`. Every line is `wrote` or `kept` and the path it is
about, then `next    calotype doctor`.

It is idempotent, because everyone who clones runs it again: an existing file is kept, and `--force`
is the only thing that overwrites one. A profile carries a licence choice and a template carries
wording that took thought, so neither is replaced by a rerun.

- `--force` - overwrite a file that is already there.
- Exits 0. A directory it cannot create is not mapped to a code of its own: it reaches the shell as
  1 with the stack, because that is a bug here rather than a mistake in the project.
- Writes the files above and nothing else. No socket, no engine, no `runs/`.

## calotype doctor

```powershell
calotype doctor [--live] [--profile NAME]
```

One line per check, in this order: `project`, `profile`, `license`, `weights`, `engine.url`,
`engine`, `vram`, `ollama`, `disk`. Each starts with `ok`, `warn`, `FAIL` or `skip`, then the label,
then the sentence; the last line is `summary  6 ok, 1 warn, 0 FAIL, 2 skip`.

`skip` is a result and not a pass. Offline it prints `skip   engine   not probed (pass --live)` and
still exits 0 - a check that decided nothing is not evidence that something works.

- `--live` - probe `engine.url` and `ollama.url` over HTTP. Without it no socket is opened at all.
- `--profile NAME` - check this profile instead of `defaultProfile` in `calotype.json`.
- Exits 0 when nothing is missing, 2 when the environment is wrong (engine down, a card smaller than
  the profile's `expect.vramGb`, under 5 GiB free), 3 when the plan is wrong (no profile, a
  `calotype.json` that is not JSON, a weight file the profile names that is not there, a licence that
  forbids the work). A `warn` never moves the code.
- Reads. It never writes and never repairs.

## calotype plan

```powershell
calotype plan [--template NAME] [--vars NAME]
```

What the edition would be, priced from three files and no socket: the lint warnings about the
sentence first (`prompts.md`), then

```
plan    templates/smoke.md x vars/example.csv at klein-4b-fp8 - 1024x1024, 4 steps, 2 rows

step  seed              file
0001  1584392716044863  0001__a-matte-black-coffee-tumbler__s1584392716044863.png
```

then `images`, `minutes` and `disk`. `minutes` reads `unknown - the profile does not say
expect.secPerImage` rather than `0.0`, and `disk` is the raw four bytes per pixel with the arithmetic
in the sentence, because a PNG compresses and a rounded number is not a measurement.

- `--template NAME` - the stem, with or without `.md`. With no flag the project has to hold exactly
  one template; two is a question, and the refusal names both.
- `--vars NAME` - the stem, with or without `.csv`, under the same rule. A path is refused: `..` in a
  flag is how a verb reads a file nobody in this project wrote.
- Exits 0, or 3 (no template, no grid, a placeholder with no column, a `count:` that is not 1 or
  more, a profile that cannot be loaded).
- Writes nothing, opens no socket and reads no clock. A plan printed twice prints the same bytes.


## calotype expand

```powershell
calotype expand [--template NAME] [--vars NAME] [--out FILE]
```

The terse prompt a grid row makes, lengthened by the model `ollama.textModel` names - `qwen3:8b` by
default. One chat call per row, and then one page:

```
expand  templates/smoke.md x vars/example.csv at qwen3:8b - 2 rows

row  words  name
1    38     a matte black coffee tumbler
2    41     oak desk

wrote   prompts/smoke--example.md
```

The page is `# templates/smoke.md x vars/example.csv`, then one `## <row name>` heading with the
longer sentence under it, in grid order. It is a draft to edit: the headings are the grid's, the
sentence is the model's, and neither is a ruled prompt.

The instruction the model is given is `prompts.md` in five sentences - keep the named things in the
order they appear, describe what is in the frame instead of what to leave out, add no quality tag and
no artist. It is guidance and not a check: nothing here refuses over what the model wrote, and
`calotype plan` is still the verb that warns about a sentence.

- `--template NAME`, `--vars NAME` - the same choice `plan` makes, from the same files, refused in the
  same words.
- `--out FILE` - where the page lands, relative to the project or absolute. The default is
  `prompts/<template>--<vars>.md`, so a second grid writes `prompts/smoke--second.md` and cannot
  overwrite the first page. A directory is refused.
- Exits 0, 2 (the sidecar is down, answered 5xx, or answered nothing usable) or 3 (no template, no
  grid, a placeholder with no column, a `calotype.json` that emptied `ollama.url` or
  `ollama.textModel`, `--out` naming a directory).
- Writes `prompts/<template>--<vars>.md`, or the file `--out` names, and nothing else. It opens no run
  and appends no event: a page is not a record of an image, and `plan` still prices the images.

## calotype critic

```powershell
calotype critic [--run STAMP]
```

The images a run's log calls done, read back by the model `ollama.visionModel` names - `qwen3-vl:8b` by
default - each shown the sentence its own sidecar recorded. One vision call per image, and then one
page:

```
critic  runs/2026-12-02T14-31-08-123Z/ at qwen3-vl:8b - 2 images
read    runs/2026-12-02T14-31-08-123Z/images/0001__a-matte-black-coffee-tumbler__s665593907688707.png  a matte black coffee tumbler
read    runs/2026-12-02T14-31-08-123Z/images/0002__a-cream-knit-sweater__s3760414491458818.png  a cream knit sweater
wrote   runs/2026-12-02T14-31-08-123Z/critic.md
```

The page is `# runs/<stamp>/ at qwen3-vl:8b - 2 images`, then one `## <step> <row>` heading per image,
the sentence the image was rendered from quoted under the heading, and the review under the quote. It is
a draft to read beside the pictures: the heading and the quote are the record's, the review is the
model's, and the prompt it argues with is the one in the sidecar.

The instruction the model is given is `prompts.md` in five sentences, read from the other side: describe
what the frame holds, name what the prompt asked for and is missing, and describe a fault as what is in
the picture instead of what to leave out. It is a reading and not a check - the review refuses nothing
and changes no status, and `calotype verify` is still the verb that compares bytes.

- `--run STAMP` - which run, by its whole directory name. With no flag it is the newest in `runs/`, the
  same choice `status`, `run.csv`, `export` and `verify` make.
- Exits 0, 2 (the sidecar is down, answered 5xx, or answered nothing at all) or 3 (no `runs/`, a stamp
  that is not there, a `calotype.json` that emptied `ollama.url` or `ollama.visionModel`, a done step
  whose image or sidecar is missing, a sidecar that records no prompt).
- A run with no step done prints `skip` and exits 0, and writes no page: there is no image to read, and
  a page with no section is a file claiming a review happened.
- Writes `runs/<stamp>/critic.md` and nothing else. It opens no run and appends no event, so the log
  after a review is the log before it - the fold it was made from is the fold it leaves.
- The images come from the fold and never from a listing of `images/`: a PNG an interrupted render left
  behind is not part of the edition, exactly as `run.csv` treats it. Every image and sidecar is judged
  before the first one is sent, so a hole on step three costs no answer.

## calotype run

```powershell
calotype run [--template NAME] [--vars NAME] [--limit N] [--max-minutes N] [--skip N[,N]]
```

The edition, one image at a time. It prices the edition exactly as `plan` does, reads the engine
once, then for each step appends `step.start`, submits the graph, polls `/history`, writes the PNG
and its sidecar, and appends `step.done`. An image is written before the event that claims it, so a
kill can leave a step the fold calls underway - never an image the log never mentions.

Two files land before the first image: `run.json` (the four inputs with their hashes, the profile's
licence and render hash, the engine's version, the weight files) and `events.jsonl`. `run.json` is
rewritten after the loop with the counts the fold reports, and with `endedAt` only for a run the log
says ended. The output is the warnings, then one `step` line per image as it lands - the step, `done`
or `fail`, and the `ms` the event recorded for it - then a `stop` line if there was one, then the
report `calotype status` prints.

- `--limit N` - render a prefix of the edition. A whole number from 1 up; more than the edition holds
  warns and renders all of it.
- `--max-minutes N` - stop at the first image boundary past the budget. Whole minutes from 1 up.
- `--skip N[,N]` - record those ordinals as steps you have decided against. The `step.skip` events are
  appended before the first image, so a step the log calls `skipped` is neither rendered by this run
  nor left for `calotype resume`: it is its own count in `counts` and its own word in the `status`
  step column. Whole ordinals from 1 up, inside the edition - a skip past it is exit 3 naming the
  count - and a list that leaves nothing to render is the same empty pass `--limit 0` refuses.
- `--template`, `--vars` - the same choice `plan` makes, from the same files.
- One SIGINT finishes the image in flight and pauses: the log ends on `run.pause`, the code is 0, and
  `calotype resume` renders the rest. A second SIGINT aborts (`run.abort`, code 4). A file named
  `.pause` in the run's own directory does the same from outside the process, because a second process
  cannot signal a running render on Windows: there is no `pause` verb, and the sentinel is the only
  handle from outside. A stop that arrives while the last image renders is no stop at all: the edition
  is rendered, so the log ends on `run.end`, no `stop` line is printed, and the code is what the counts
  earned - there is nothing left for a `resume` to render.
- Exits 0 (finished, or paused), 1 (a step failed and the edition has a hole), 2 (the engine is not
  there - it is asked before the directory is created, so a run that cannot happen leaves nothing
  behind), 3 (the plan is wrong), 4 (aborted, or out of budget: the log is whole and a `resume`
  finishes it).
- Writes `runs/<stamp>/run.json`, `runs/<stamp>/events.jsonl`, and
  `runs/<stamp>/images/NNNN__slug__sSS.png` with a `.json` sidecar beside each image. `run.csv` is
  not one of them: the spreadsheet is `calotype run.csv` folding this log, after the fact.

## calotype resume

```powershell
calotype resume [--run STAMP]
```

Finishes the edition a run began, rendering only the steps the log does not call `done` or
`skipped`. The log is the plan and `run.json` is the inputs: the template, the grid, the profile and
the graph are re-read and their four hashes have to be the four the manifest recorded, so a resumed
step is rendered at the seed its sidecar will say rather than at a second draw. The output is `run`'s,
because the line is one implementation: the warnings, then one `step` line per image as it lands - the
edition's ordinal, `done` or `fail`, and the `ms` the event recorded - then a `stop` line if there was
one, then the report `calotype status` prints.

- `--run STAMP` - which run, by its whole directory name. With no flag it is the newest in `runs/`,
  because unlike a template there is one unambiguous answer.
- One SIGINT finishes the image in flight and pauses, exactly as it does in `run`: the log ends on
  `run.pause` with `reason: signal`, the code is 0, and the next `resume` renders the rest. A second
  SIGINT aborts (`run.abort`, code 4). A `.pause` file written while a resume runs is answered at the
  same boundary, because a second process cannot signal a render on Windows either. The listener is
  installed for the length of the verb and removed before it returns, so Ctrl-C still kills the
  process once the verb is over. A stop that lands while the last remaining image renders is discarded
  the way `run` discards it: the log ends on `run.end`, and the code is what the counts earned.
- Exits 0 (finished, or paused), 1 (a step failed), 2 (the engine is not there - it is asked before
  `run.resume` is appended, so a resume that cannot happen leaves the log as the run left it), 3
  (nothing to resume; an input changed since the manifest was written; a manifest that is missing, is
  not JSON, or comes from another build; a log that plans a different number of steps than the edition
  holds), 4 (aborted: the log is whole, and the next `resume` finishes it).
- Writes into the same `runs/<stamp>/` the run opened. Never a second directory.

## calotype status

```powershell
calotype status [--run STAMP] [--json]
```

The fold of a run's log - what the run is, what it counted, and every step with its status:

```
run     2026-12-02T14-31-08-123Z
status  done
counts  2 planned, 2 done, 0 failed, 0 skipped, 0 remaining

step  status     file
0001  done       0001__a-matte-black-coffee-tumbler__s1584392716044863.png
```

`status` prints one of seven words: `pending` before the log says the run started, `running`, `paused`,
`aborted`, `failed`, and then `done` or `partial` - `done` when every planned step is done, `partial`
when the run ended over an edition it did not finish, which is the log a `run --limit` leaves. A
`paused` outranks that ending, because a `resume` that is stopped continues a log a `--limit` already
closed: the pause is the state the next `resume` answers, and `partial` there would name no verb.

A failed step also prints a `FAIL` line with the reason the engine recorded, and a damaged log prints
`warn` lines: the final line torn by a kill is dropped with a warning, an earlier line that is not an
event is named as an edit, and a `seq` that goes backwards is reported rather than guessed at. Every
one of those still exits 0, because the report was made.

- `--run STAMP` - which run. The default is the newest.
- `--json` - the same report as a document with its own `version`, for a script rather than a reader.
- Exits 0, or 3 for a stamp that does not exist (the refusal lists the ones that do), or 2 when
  `runs/` cannot be read.
- Reads one file. No config, no engine, no clock, so `status` reports on a run and never on the
  machine.

## calotype run.csv

```powershell
calotype run.csv [--run STAMP]
```

The fold of a run's log as a spreadsheet, written beside the log it was read from:
`runs/<stamp>/run.csv`, one row per step the edition planned - the ones that happened and the ones
that did not - with the columns `step`, `name`, `seed`, `status`, `image` and `sidecar`.

`name` is the slug in the file name the log recorded, and the row is read from the record rather
than from listing `images/`, so a run whose images were deleted writes the same rows a whole one
does. `status` is the fold's own word for the step, so the spreadsheet and `calotype status` cannot
disagree about step 4, and a failed step keeps the seed `step.start` named. Every code is 0: the
file is derived and rewritten whole, so folding twice writes the same bytes, and a damaged log is a
`warn` line above the `wrote` line instead of a refusal.

- `--run STAMP` - which run. The default is the newest in `runs/`.
- Exits 0, or 3 for a stamp that does not exist (the refusal lists the ones that do), or 2 when
  `runs/` cannot be read.
- Writes `runs/<stamp>/run.csv` and nothing else. No config, no engine, no clock.

## calotype export

```powershell
calotype export --out DIR [--run STAMP]
```

An edition handed to someone else: the images the log calls `done`, each with the sidecar beside
it, copied flat into `DIR` - no `images/` under it, because the recipient wants the pictures and
their prompts rather than this project's layout. The last line is
`wrote   editions/smoke - 6 files from 3 of 4 steps`.

The target has to be empty or not there yet: two editions merged into one directory is neither, and
an `--out` that already holds files is refused before anything is copied. The log is the plan, so a
step it calls done whose image or sidecar is missing is a refusal and not a skip - half an edition
that looks whole is the failure this verb exists to prevent.

- `--out DIR` - where the copy lands, resolved against the project root. A directory that is not
  empty, or a path that is a file, is a plan error.
- `--run STAMP` - which run. The default is the newest.
- Exits 0, 3 (no `--out`, a target that is not empty, no step done, a done step whose files are
  gone, a stamp that does not exist), or 2 when a directory cannot be read.
- Writes only inside `DIR`: two files per done step, each through `writeAtomic`.

## calotype verify

```powershell
calotype verify [--run STAMP]
```

Re-hashes the pixels the log calls done: one line per image, starting `ok`, `FAIL` or `skip`, then
a summary `3 images, 2 ok, 1 FAIL, 0 skip`. Each image is compared twice - its `sha256` and byte
count against the sidecar beside it, and its `sha256` against the digest the `step.done` event
recorded - and a record that disagrees gets its own line, because a sidecar that moved and a log
that disagrees are two different faults.

A `skip` is a check that could not be made and not a pass: the log recorded no digest for that
step, so only the sidecar was compared. A run with no done step prints one `skip` line and exits 0.
Nothing is written and no socket is opened: the verb reads the PNG, the sidecar and the log.

- `--run STAMP` - which run. The default is the newest.
- Exits 0 when every image agrees, 1 when any line is `FAIL` (the edition on disk is not the one
  the log recorded), 3 for a stamp that does not exist, 2 when a file cannot be read.
- Writes nothing.

## calotype eject

```powershell
calotype eject
```

Two readings and one request, in that order: `/system_stats`, then `POST /free`, then
`/system_stats` again, and the line is the difference - `eject   3.4 GiB reclaimed`. The route sets a
flag for the worker to act on, so a 200 is the engine accepting the request and not proof that
anything left the card; `0.0 GiB reclaimed - the engine took the request and unloaded nothing` is a
real answer, and the one to act on before the next run budgets VRAM it does not have.

`unload_models` is not per-model, so the models the loaded graph names are dropped along with
everything else, which is why this verb opens no profile and no `graphs/` file: a memory verb that
exited 3 on a broken template would be the wrong verb at the moment it is reached for.

- Reads no flags.
- Exits 0, or 2 when the engine is not there.
- Writes nothing and opens no run.

## calotype help

```powershell
calotype help
```

The whole surface in one screen: the verbs, the environment variable, what a project holds, and the
five exit codes. `-h`, `--help` and no verb at all are the same page, and it exits 0.

## calotype --version

```powershell
calotype --version
```

The one line a release bumps: the `version` in `package.json`, read at load rather than repeated in
the source. `-v` and `--version=1` answer the same, `--version=no` is a plan error, and
`calotype --version doctor` prints the version without running `doctor`.

