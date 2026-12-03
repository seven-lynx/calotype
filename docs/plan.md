# calotype — the plan

The README says what the tool is. This file says what is built, what is not, in what order it
gets built, and how each stage proves itself. A stage is done when its acceptance criteria run
green, not when its code exists.

Every verb obeys the definition of done at the end of this file. Every stage ends with a test
that fails today.

## Invariants

Non-negotiable, and every stage below is written to keep them. A change that breaks one is a
plan change, not an implementation detail.

1. **No runtime dependency.** Node 22 and the standard library. Parsers are strict, documented
   subsets (frontmatter, CSV), not a package.
2. **No process is started, no port is opened, no GPU is touched.** The engine is a service the
   user installed, reached over HTTP on an injected `fetch`. Every verb takes its streams, root,
   engine, fetch and clock as arguments, so the suite drives all of it in-process.
3. **The log is the record.** `events.jsonl` is appended and never edited. Status is folded from
   it. `resume`, `status` and `run.csv` all read the fold, not the directory.
4. **A seed is derived, not rolled.** `sha256(seed:v1 | template | resolved vars | profile render
   subset)` — so the same edition renders the same way, and a changed step count changes the seed.
5. **A verb appears in `calotype help` only once it works.** No reserved names, no "coming soon",
   nothing that exits 0 having done nothing.
6. **A check that decided nothing is never a pass.** Offline, `doctor` says `skip`. It never says
   `ok` for something it did not look at.

## Decisions

Taken, because they are expensive to reverse after the first run exists.

| # | Decision | Because |
|---|---|---|
| D1 | The seed hashes a **render subset**, not the whole profile (`model, textEncoder, vae, width, height, steps, cfg, sampler, scheduler, loras, seedPolicy`), prefixed `seed:v1`. | Today `hashProfile` covers `note`, so editing a comment re-renders an edition and makes `resume` wrong. Prose is not a render parameter. |
| D2 | A run is named in **UTC** (`2026-12-02T14-31-08-123Z`); `run.json` and every event carry a local ISO with offset. | The directory name must sort and be legal on Windows. Humans read `startedAt`, not the folder. |
| D3 | `pause` is **SIGINT plus a `runs/<stamp>/.pause` sentinel**, not a verb that signals a sibling process. | A separate `calotype pause` cannot reach a running render portably, and least of all on Windows. The sentinel is checked between images, so a pause is always at an image boundary. |
| D4 | Graph shape lives in **`graphs/<family>.json`** referenced by `profile.graph`, with a built-in default per known family. | FLUX, SDXL and Z-Image graphs differ structurally (`FluxGuidance`, `ModelSamplingFlux`, `EmptySD3LatentImage`). A builder per family in code hides the thing users must edit. |
| D5 | Images land in `runs/<stamp>/images/`; `outDir` in `calotype.json` can move them. | The run is one directory. But Windows path length and a 4 GB model on another drive are real, so the escape hatch exists from day one. |
| D6 | `calotype.json` and every JSON artefact carry `version`. | `mergeConfig` would otherwise keep a stale key forever after a rename, silently. |
| D7 | Errors are **typed** (`PlanError`, `EngineError`), and the exit code is mapped from the type. | `error instanceof TypeError ? 3 : 1` reports a crash in the tool as "your project is wrong". |
| D8 | Reproducibility claims "**the same inputs and the same seed**", not "the same pixels". `run.json` records the engine version and every weight hash. | A model or ComfyUI upgrade changes pixels with the seed held constant. Saying otherwise is a promise the tool cannot keep. |

Still open, and defaulted until someone says otherwise: **npm publishing** (the quickstart
assumes a published package; until a release workflow exists the README says `npm i -g .`), and
**frontmatter grammar** (a strict hand-parsed subset: `key: value` lines only, no nesting —
`graphs/` and `vars/` carry the structure).

## Data contracts

Written down before the code that fills them, because both are wire formats.

```jsonc
// runs/<stamp>/run.json — the manifest. Written once at start, amended at end.
{ "version": 1, "tool": "0.1.0", "stamp": "2026-12-02T14-31-08-123Z",
  "startedAt": "2026-12-02T15:31:08+01:00", "endedAt": null,
  "template": { "file": "templates/smoke.md", "sha256": "…" },
  "vars":     { "file": "vars/example.csv",  "sha256": "…", "steps": 2 },
  "profile":  { "name": "klein-4b-fp8", "hash": "…", "license": "apache-2.0" },
  "engine":   { "url": "http://127.0.0.1:8188", "version": "0.3.60" },
  "weights":  [{ "file": "models/diffusion_models/x.safetensors", "sha256": "…", "bytes": 0 }],
  "counts":   { "planned": 2, "done": 0, "failed": 0, "skipped": 0 } }
```

```jsonc
// runs/<stamp>/events.jsonl — one JSON object per line, append-only.
{ "v": 1, "ts": "2026-12-02T15:31:09+01:00", "seq": 7, "type": "step.done",
  "step": "0007", "seed": "…", "ms": 4123,
  "image": "images/0007__cup__s42.png", "sha256": "…" }
```

Event types: `run.start`, `run.resume`, `run.pause`, `run.abort`, `run.end`, `step.start`,
`step.submit`, `step.done`, `step.fail`, `step.skip`, `license.ack`.

Rules the fold depends on: `seq` increases by one; a torn final line is ignored with a `warn`
(a kill can land mid-write); an unknown `type` with a known `v` is skipped, not fatal; `seq`
going backwards means the log was edited, and `status` says so instead of guessing.

```jsonc
// images/0007__cup__s42.json — the sidecar, beside the image.
{ "version": 1, "name": "0007__cup__s42", "step": "0007", "seed": "…",
  "prompt": "…", "negative": "…", "template": "templates/smoke.md",
  "vars": { "product": "a matte black coffee tumbler" },
  "profile": "klein-4b-fp8", "profileHash": "…", "graph": "graphs/flux2.json",
  "bytes": 0, "sha256": "…", "width": 1024, "height": 1024 }
```

## Stages

Each stage is a slice that leaves the tool shippable and the suite green. A stage is done when
every criterion in its row runs, and each criterion is written as a test that fails today.

| Stage | Builds | Acceptance criteria |
|---|---|---|
| **S0** ✅ | scaffold: `clock`, `paths`, `config`, `profiles`, `init` | 59 tests green on 3 OS × Node 22/24 |
| **S1** ✅* | `engine/comfyui`, `doctor` | offline doctor names every skip; live doctor exits 2 on a dark engine, 3 on a bad licence · *see the defects below* |
| **S1.5** | defects and docs | the six defects below are closed, each with a test; `docs/plan.md` exists and the README links it |
| **S2** | `template`, `vars`, `seed`, `naming`, `plan` | `calotype plan` on the `init` project prints 2 steps, each with a seed and a filename; two invocations print the same bytes; **no HTTP opens** (`engine.calls` all 0); a golden vector pins one template+grid to one literal seed |
| **S3** | `journal`, `state`, `status` | `fold(a ++ b) ≡ fold(b) after fold(a)`, as a property; a truncated final line folds with a `warn`; a `seq` gap is reported, not repaired; `status --json` is stable |
| **S4** | `graph`, `shots`, `run`, `fsx` | the init edition renders end to end on an 8 GiB card; every image has a sidecar whose `sha256` matches; a process killed mid-run and re-run with `resume` renders only the remaining steps; no image is ever written non-atomically |
| **S5** | control: pause/resume/keep-going, ETA, budget, `eject` | one SIGINT = finish the current image, write `run.pause`, exit 0; two = `run.abort`, exit 4; a sentinel pauses at the next boundary; `--max-minutes` stops with exit 4 and a resumable log; `eject` prints the GiB actually reclaimed after re-reading `/system_stats` |
| **S6** | evidence: `run.csv`, `export`, `verify` | `export` writes a `run.csv` and a dependency-free HTML contact sheet (image, prompt, seed); `verify` names a file whose bytes no longer match its sidecar |
| **S7** | optional sidecar: `ollama`, `expand`, `critic` | with Ollama down, `expand`/`critic` exit 2 naming the URL and every other verb is unaffected; a missing model is named with the `ollama pull` that fixes it |
| **S8** | release | the README quickstart runs on a clean machine; tag → `npm publish --provenance`; `examples/` is executed by CI; CHANGELOG at 1.0 |

## Defects in the code that exists

All six are in the shipped path, and all six lie to the operator. That is why they come first.

| # | Where | What happens | Fix |
|---|---|---|---|
| B1 | `cli.js:57`, `:131` | `doctor --live=true` sets the string `'true'`, so the probe is skipped and the command **exits 0**. Same for `--force=true`; `--profile=` silently falls back to the default. | Coerce boolean-listed flags — `true/false/1/0` only, anything else is a plan error. |
| B2 | `cli.js:50` | `doctor --life` parses into `opts.life`, so live checks skip and the command **exits 0**. A health check that passes on a typo is worse than none. | A per-verb flag table; an unknown flag is exit 3 with the nearest known flag. |
| B3 | `cli.js:140` | `error instanceof TypeError ? 3 : 1` turns a genuine crash into "your project is wrong". | `PlanError`/`EnvironmentError`; map the type, print the stack on 1. |
| B4 | `comfyui.js:118` | `history()` hands back the raw entry, so a failed prompt (`status.status_str: 'error'`) is indistinguishable from a finished one with no outputs. | Normalize to `{ state: 'pending'｜'done'｜'failed'｜'cancelled', outputs, error, raw }`. |
| B5 | `comfyui.js:74` | A 400 from `/prompt` keeps 200 chars of body and drops `error.type` and `node_errors` — the reason ("no class `FluxGuidance`", "no such weight file") is exactly what the operator needs. | Parse into `EngineError{ code: 'validation', nodeErrors }`; `doctor --live` gains a `nodes` check against `/object_info`. |
| B6 | `profiles.js:81` | The seed hashes `note`, so editing a comment changes every seed and `resume` re-renders the edition, contradicting the README. | D1: hash the render subset, versioned, with a test that prose edits do not move it. |

Also wrong, and fixed in the same pass: `objectInfo()` claims doctor uses it (it does not); the
README's `npm install --global calotype` is not published; `run.csv` and the fold are promised
and absent; `init` writes `files: []`, so the weights check can never fail; `VERSION` is
hardcoded beside `package.json`.

## Backlog

Ordered by value over cost. Not scheduled: each is a sibling of a stage, not a stage.

- `plan --dry-run` belongs to S2 for a reason — it prints the whole edition, its seeds, filenames
  and estimated minutes with zero HTTP, and it is the cheapest test of D1.
- `--select "surface=oak"`, `--limit N`, `--from N`: a 200-row grid is unusable without them,
  and whatever was selected has to be in `run.json` or reproducibility lapses.
- `graph <profile>`: dump the API-format graph, to inspect it or paste it into ComfyUI.
- `seedPolicy: derived | random` on the profile: art direction wants N seeds over one prompt, and
  a rolled seed still lands in the event, so `resume` still reproduces it.
- `license.ack`: a `non-commercial` profile refuses to render without `--i-have-rights`, and the
  acknowledgement is an event. The licence stops being a print and becomes an audit trail.
- A PNG `tEXt` chunk named `calotype` beside the sidecar, so an image copied out of `runs/` stays
  self-describing. Forty lines and no dependency.
- `doctor --json`, `--all-profiles`, and `--fix` (mkdir `runs/`, add the ignore line — nothing else).
- `init` derives `files` from `model`/`textEncoder`/`vae`, so the first doctor can fail on a
  machine with no weights instead of skipping.

## Docs to write

This file is the roadmap. The rest, in the order the stages need them:

| File | For | Needed by |
|---|---|---|
| `docs/schema/{profile,template,vars,events,run,sidecar}.md` + `schemas/*.schema.json`, with `$schema` in the JSON | the wire formats above, and editor autocomplete on a file the user edits by hand | S2, S3, S4 |
| `docs/decisions/000N-*.md` | the eight decisions, with the argument that produced them | S1.5 |
| `docs/doctor.md` | every check, its level, its exit-code scope, how to fix it | S1.5 |
| `docs/cli.md` | every verb, flag and exit code — the long form of `USAGE` | with each verb |
| `docs/troubleshooting.md` | engine 400 and `node_errors`, OOM and VRAM streaming, the Windows 260-character path, `statfs` on a synced drive, "profile not found", resume after a kill | S4 |
| `docs/reproducibility.md` | what the seed guarantees and does not (D8), and how to check an image against its sidecar | S4 |
| `docs/compat.md` | Node 22/24, the ComfyUI versions tested, the model and licence matrix | S8 |
| `examples/{product,portrait,texture}/` | a template, a grid and a profile per case, executed by `test/examples.test.js` so they cannot rot | S8 |
| `CONTRIBUTING.md`, `SECURITY.md`, `.github/ISSUE_TEMPLATE/*` | the definition of done; the security boundary (no telemetry, everything loopback unless configured) | S1.5 |

## Quality gates

- `npm test` becomes `node --test test/*.test.js` — the glob is explicit, because `node --test`
  also executes `test/tree.js` and `test/fake-engine.js` today.
- CI runs `node src/cli.js --version`. Nothing executes the bin entry now, so a broken shebang
  would ship; `src/cli.js` is also committed `100644` and needs the exec bit.
- `// @ts-check` and JSDoc on the exported shapes, checked by `tsc --noEmit --allowJs --checkJs`
  as a `types` script. Zero type annotations is how B4 and B5 survive review.
- Coverage from `node --test --experimental-test-coverage`, no threshold yet: on a tool this
  young a threshold buys numbers, not confidence.
- The workflow gains `permissions: contents: read`, `concurrency` with `cancel-in-progress`,
  Dependabot on npm and actions, and `npm pack --dry-run` so the tarball does not ship `test/`.
- `package.json` gains `files`, `repository`, `homepage`, `bugs` and `author`, and `VERSION` is
  read from the package instead of repeated.

## Definition of done for a verb

1. It is in `USAGE`, with its flags and the exit codes it can return.
2. It has its own test file, and the test drives `main` rather than a child process.
3. It is a section in `docs/cli.md`, and its failure modes are rows in `docs/troubleshooting.md`.
4. It writes only under `runs/` (or `outDir`), atomically, and never edits an event.
5. It returns a documented code: `0` done, `1` a check failed, `2` environment, `3` plan,
   `4` budget stop. Only `main` sets `process.exitCode`.

## Non-goals

- A node graph, a web UI, or a watch mode. The template and the grid are the interface.
- Bundling, vendoring or managing ComfyUI, its custom nodes, or weights. `doctor` reports; the
  user installs.
- Image editing, upscaling, inpainting. calotype renders an edition and records it.
- Anyone else's cloud. Every default in `calotype.json` is loopback, and a non-loopback engine is
  a `warn` in `doctor`, because it decides where a prompt is sent.
