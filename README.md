# calotype

Batch render local image models from prompt templates. One template plus a variable grid
becomes an edition of images, rendered in order, logged as it goes, and reproducible from
the log afterwards.

Named for Talbot's negative-positive process: the template is the negative, each image is a
print, and a run is an edition of them.

## Why this and not a node graph

- **A prompt is a file, not a widget.** `templates/outdoor-gear.md` with frontmatter and
  `{{placeholders}}` is diffable, reviewable and greppable.
- **The log is the record.** `runs/<stamp>/events.jsonl` is appended, never edited; status is
  folded from it. That is what makes `resume` possible after a crash and `run.csv` possible
  afterwards.
- **A seed is derived, not rolled.** `sha256(template + resolved vars + profile hash)` means
  the same edition renders the same way next month, on this machine, and a changed step count
  changes the seed with it.

## The one thing to know about Ollama

Ollama cannot generate images. It shipped text-to-image as a macOS-only experiment on
20 January 2026, removed it in v0.32.6 (4 August 2026), and never shipped it on Windows; the
Windows pull request was closed unmerged on 24 August 2026.

calotype drives **ComfyUI** for rendering. Ollama is the optional sidecar: expand a terse
prompt into a full one, and review a finished batch with a vision model. See
[the Ollama blog post](https://ollama.com/blog/image-generation) and
[PR #13806](https://github.com/ollama/ollama/pull/13806) for the timeline.

## Install

Node 22 or newer, and nothing else to install for the CLI itself.

```powershell
npm install --global .
```

Rendering needs an engine on the machine. ComfyUI is not bundled, is not a dependency, and is
never vendored: it is a service this tool talks to over HTTP on 127.0.0.1:8188.

## Quickstart

```powershell
calotype init          # calotype.json, a profile, a template, a vars grid
calotype doctor        # what is missing, offline
calotype doctor --live # the same, with the engine and Ollama probed
calotype run           # render the edition, one image at a time
```

`doctor` exits 0 when nothing is missing, 2 when the environment is broken (engine down,
GPU too small, disk full) and 3 when the plan is wrong (no profile, unparseable JSON, a
licence that forbids commercial output).

[docs/guide.md](docs/guide.md) is that walk with the output each command printed: the same grid,
rendered on one machine, from `init` to `verify`.

## Project layout

```
calotype.json          engine url, ComfyUI home, ollama url, default profile
profiles/*.json        model files, size, steps, licence, expected VRAM
templates/*.md         a prompt family, with frontmatter
vars/*.csv             the grid a template is expanded over
prompts/*.md           what expand wrote - one heading per grid row, and the longer sentence
runs/<stamp>/          run.json, events.jsonl, images/ - never committed, and run.csv once folded,
                       critic.md once a vision model has read the images back
```

## Docs

| File | For |
|---|---|
| [docs/guide.md](docs/guide.md) | one edition end to end: the command, then the output it printed, from `init` to `verify` |
| [docs/cli.md](docs/cli.md) | every verb: what it prints, what it writes, what it exits with, and the five exit codes |
| [docs/troubleshooting.md](docs/troubleshooting.md) | the sentence you were shown, the exit code that sent you there, and the fix |
| [docs/prompts.md](docs/prompts.md) | how to write the sentence: order, length, positive framing, text to render, and the sources it rests on |
| [docs/install.md](docs/install.md) | ComfyUI, the weights, Ollama as a sidecar, and what eject looks like when it actually reclaims memory |
| [docs/compat.md](docs/compat.md) | the engine version, startup flags and per-image time this tree was measured against, and what that leaves untested |
| [docs/research.md](docs/research.md) | the evidence the design rests on: the Ollama timeline, the model and licence matrix with sizes and VRAM, the ComfyUI routes, this machine, dated 2026-12-02 |
| [CHANGELOG.md](CHANGELOG.md) | one line per commit, under the heading its type names, and the version `--version` prints |

## Status

Every verb `calotype help` lists works, and a verb appears there only once it does:

| Verb | Does |
|---|---|
| `init` | writes the config, one profile, one template, one grid and the graph the profile names |
| `doctor` | says what is missing before a run, offline; `--live` probes the engine and Ollama too |
| `plan` | prices an edition from the template, the grid and the profile, opening no socket |
| `expand` | lengthens each grid row's sentence with Ollama, and writes the pages under `prompts/` |
| `critic` | reads the images the log calls done with a vision model, and writes `runs/<stamp>/critic.md` |
| `run` | renders the edition one image at a time, appending to the log as it goes |
| `resume` | finishes the steps a run's log does not call done, at the seeds it recorded |
| `status` | prints the fold of a run's log, with `--json` for a script |
| `run.csv` | folds that log into `runs/<stamp>/run.csv`: one row per planned step |
| `export` | copies the images the log calls done, with their records, into an empty `--out` directory |
| `verify` | re-hashes those images against the sidecar and the log, and exits 1 when one disagrees |
| `eject` | unloads the models and prints the GiB the engine reports as freed |
| `help` | the whole surface on one screen |

The npm release is not built and is not promised. What comes next is kept in a local
plan record beside the working tree,
deliberately not part of this repository: stages, acceptance criteria and the defects in the code
that exists are working notes, and a public tree carries claims rather than drafts.

## Licence

MIT for this tool. Model weights carry their own licences, and they differ sharply: FLUX.2
klein 4B is Apache-2.0, FLUX 3 Image Klein is free for commercial use only below 5M USD
annual revenue, and FLUX.1 [dev] is non-commercial. `doctor` prints the licence of the
selected profile every time it runs. See `THIRD_PARTY_NOTICES.md`.
