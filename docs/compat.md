# compat

What this tool was run against, on which machine, and what that does not cover. `doctor` prints the
engine version it finds and every `run.json` records the one it ran under; this page is where the
combination actually exercised is written down, because ComfyUI has no semver for its API - that is
the reason `docs/research.md:139` cites this page.

Measured 2026-12-03. The edition behind every number here is the one `docs/guide.md` walks.

## 1. The engine

| | |
|---|---|
| ComfyUI | 0.47.0, frontend 1.60.3 |
| Checkout | master at `c3439e0`, `deploy_environment: local-git` |
| Python | 3.13.6, the embedded interpreter of the portable build |
| PyTorch | 2.8.0+cu129 |
| Started by | `run_nvidia_gpu.bat` in the CUDA 13.0 portable; `/system_stats` reports `argv: ["ComfyUI\\main.py", "--windows-standalone-build"]` and no other flag |
| API | `http://127.0.0.1:8188` |

Those six lines are `/system_stats`, read before the render. Nothing else is passed to `main.py`:
no `--highvram`, no attention or preview flag, because none was needed to fit 1024x1024 in 8 GiB.

### Why master, and not the release

The archive `docs/install.md` points at, taken at its word ("latest"), unpacks **0.3.50**
(`caef3d88`, 2025-08-13) and has no FLUX.2 at all: 443 nodes, no `Flux2Scheduler`, no
`EmptyFlux2LatentImage`, and `CLIPLoader`'s type enum stops at `qwen_image`. That build answers
`/object_info` for a node it has not got with an empty 200, so a probe reads the graph as present -
the absence had to be measured twice before it was believed. Three commands, all from the extraction
root, fix it, and 0.47.0 is what they produce:

```powershell
git -C ComfyUI fetch origin master
git -C ComfyUI checkout -B master origin/master
python_embeded\python.exe -m pip install -r ComfyUI\requirements.txt
```

0.47.0 carries `flux2` at `nodes.py:1021` and `CLIPType.FLUX2 = 25` at `comfy/sd.py:1707`, which is
what `graphs/flux2.json` needs. `docs/install.md` is where a reader meets this.

## 2. The weights

Read out of `run.json`, so these are hashes this tool computed rather than sizes off a download page:

| Under `engine.home` | Bytes | sha256 |
|---|---|---|
| `models/diffusion_models/flux-2-klein-4b-fp8.safetensors` | 4070624520 | `97ed34fe0567e436200f2faee3939b88f2b5d99f8af2a4dc16532c4245c0ccb6` |
| `models/text_encoders/qwen_3_4b.safetensors` | 8044982048 | `6c671498573ac2f7a5501502ccce8d2b08ea6ca2f661c458e708f36b36edfc5a` |
| `models/vae/flux2-vae.safetensors` | 336213556 | `d64f3a68e1cc4f9f4e29b6e0da38a0204fe9a49f2d4053f0ec1fa1ca02f9c4b5` |

The text encoder is **bf16 and there is no fp8 one**: `Comfy-Org/Flux-2-Klein-4B` publishes no fp8
build of `qwen_3_4b`, and its one quantized encoder is fp4, which is Blackwell. So "take the fp8 or
int8 build" is true of the transformer and of the VAE and impossible for the encoder - 7.49 GiB of
bf16 streamed from system RAM is part of why the first image is the slow one.

## 3. The card, and the time per image

NVIDIA GeForce RTX 3060 Ti, `vram_total` 8589410304 bytes, `vram_free` 7417495552 at `doctor --live`
- the rest of the table in `docs/research.md:82-90` is the same machine, measured a day earlier.

The profile is `klein-4b-fp8`: 1024x1024, 4 steps, `cfg 1`, euler, graph `graphs/flux2.json`. Per
step, from the `ms` on each `step.done` of the edition in `docs/guide.md`:

| Step | ms | s |
|---|---|---|
| 0001 | 52999 | 53.0 |
| 0002 | 50503 | 50.5 |
| 0003 | 45668 | 45.7 |
| 0004 | 43710 | 43.7 |
| 0005 | 46915 | 46.9 |
| 0006 | 46280 | 46.3 |

239.6 s of wall clock for the first four, 93.6 s for the two `calotype resume` added. The first image
is the one that loads the encoder; the rest sit in a 43-51 s band on this card, which is why
`--max-minutes` exists and why a budget of 1 minute is a test rather than a plan.

An earlier edition of the same grid, the same day and the same machine, measured 53632, 42279,
40234, 46406, 46481 and 40695 - 53.6 s down to 40.7 s. The spread between two runs is real, so read
these as a band and not as a number `plan` could have predicted.

Those two editions are also the reproducibility claim, measured: the same six `sha256` values in both
runs, byte for byte, because the seeds are derived from the template, the grid and the profile's hash
rather than rolled. The sizes agree as well - step 1 is 1624819 bytes in both.

## 4. What this does not cover

- **One engine, one card, one profile.** No SDXL, no z-image, no other quant of klein, and no
  ComfyUI older than 0.47.0 that has the FLUX.2 nodes. A different build is a different API, and
  `/system_stats` is how a reader finds out which one they have.
- **The sidecar verbs have never met the real sidecar.** `expand` and `critic` were verified against
  `test/`'s fake Ollama, not against 0.40.19's HTTP, so the version `doctor` prints is the whole of
  what is known here. A model that answers in a shape the fake does not is unmeasured.
- **Windows only, for these numbers.** CI runs the suite on ubuntu, windows and macos, and every one
  of those runs is against `test/fake-engine.js`: a green matrix says the code is portable, never
  that an engine renders there.
- **`eject` prints a number that is not the number the driver reports.** It said `0.0 GiB reclaimed`
  over a card that went from 7343 MiB to 1887 MiB, because it subtracts two `vram_free` readings that
  both precede the unload (`src/control.js:173`). `docs/install.md` has the by-hand proof, and a fix
  is not in this tree yet.
