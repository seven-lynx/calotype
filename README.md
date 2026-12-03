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
npm install --global calotype
```

Rendering needs an engine on the machine. ComfyUI is not bundled, is not a dependency, and is
never vendored: it is a service this tool talks to over HTTP on 127.0.0.1:8188.

## Quickstart

```powershell
calotype init          # calotype.json, a profile, a template, a vars grid
calotype doctor        # what is missing, offline
calotype doctor --live # the same, with the engine and Ollama probed
```

`doctor` exits 0 when nothing is missing, 2 when the environment is broken (engine down,
GPU too small, disk full) and 3 when the plan is wrong (no profile, unparseable JSON, a
licence that forbids commercial output).

## Project layout

```
calotype.json          engine url, ComfyUI home, ollama url, default profile
profiles/*.json        model files, size, steps, licence, expected VRAM
templates/*.md         a prompt family, with frontmatter
vars/*.csv             the grid a template is expanded over
runs/<stamp>/          events.jsonl, run.log, images/ - never committed
```

## Docs

| File | For |
|---|---|
| [docs/research.md](docs/research.md) | the evidence the design rests on: the Ollama timeline, the model and licence matrix with sizes and VRAM, the ComfyUI routes, this machine, dated 2026-12-02 |
| [docs/prompts.md](docs/prompts.md) | how to write the sentence: order, length, positive framing, text to render, and the sources it rests on |
| [docs/install.md](docs/install.md) | ComfyUI, the weights, Ollama as a sidecar, and what eject looks like when it actually reclaims memory |

## Status

S0 and S1 are built: the scaffold, the ComfyUI client, and `doctor`. `run`, `resume`, `pause`,
`eject` and the estimated time remaining are not written yet, and a verb appears in
`calotype help` only once it works.

What comes next is kept in a local plan record beside the working tree, and it is deliberately
not part of this repository: stages, acceptance criteria and the defects in the code that exists
are working notes, and a public tree carries claims rather than drafts.

## Licence

MIT for this tool. Model weights carry their own licences, and they differ sharply: FLUX.2
klein 4B is Apache-2.0, FLUX 3 Image Klein is free for commercial use only below 5M USD
annual revenue, and FLUX.1 [dev] is non-commercial. `doctor` prints the licence of the
selected profile every time it runs. See `THIRD_PARTY_NOTICES.md`.
