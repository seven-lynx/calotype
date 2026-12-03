# research

The evidence the design rests on, with the date it was retrieved and the source it came from.
This file says why these are the models, that is the engine, and these are the numbers.
Re-verify before quoting: model licences and Ollama support have both moved inside a year.

Retrieved 2026-12-02.

## 1. Ollama cannot render images

| Date | What happened | Source |
|---|---|---|
| 2026-01-20 | Ollama ships text-to-image as an **experimental, macOS-only** feature with `x/z-image-turbo` and `x/flux2-klein` | https://ollama.com/blog/image-generation |
| 2026-08-04 | **v0.32.6 removes it.** The models stay in the library; the runner refuses | release notes, quoted in https://github.com/ollama/ollama/issues/17893 |
| 2026-08-24 | The Windows support PR (mlx/CUDA) is **closed unmerged**: "we have temporarily dropped image generation so we can focus on maturing the MLX engine" | https://github.com/ollama/ollama/pull/13806 |
| 2026-11-02 | v0.40.13 still answers `400 image generation models are not currently supported` | issue #17893 |

Consequences for this tool: the engine is ComfyUI. Ollama is a sidecar for prompt expansion and
image review, and the README states the removal up front so nobody downloads 25 GB to find out.

Note, measured rather than read: **Ollama 0.40.19 was running on this machine** on 2026-12-02 at
`http://127.0.0.1:11434` without being on `PATH`. `doctor --live` found it and reported its
version. The desktop app is the server.

## 2. Model matrix, 8 GiB card

| Model | Licence | Weights | Steps at 1024 | Fits 8 GiB | Speed |
|---|---|---|---|---|---|
| **FLUX.2 klein 4B** fp8 | Apache-2.0 | 4.1 GB | 4 | yes, fully on card | under 9 s per image on 30-series-class cards |
| Z-Image Turbo int8 | Apache-2.0 | 6.2 GB | 8 | yes | slower per step than klein |
| SDXL fp16 | CreativeML OpenRAIL++-M | 6.9 GB | 25-30 | yes | about 13 s per image |
| **FLUX 3 Image Klein** INT8 | FLUX Kommunity v1.0 | 5.6 GB fp8 / 11.2 GB bf16 | 16 (distilled) | BFL says INT8 runs on 8 GB via ComfyUI | 4 s on a 5090, under 9 s on a 4070 |
| FLUX.1 [schnell] | Apache-2.0 | about 12 GB fp8 | 4 | offloads | not the pick any more |
| FLUX.1 [dev] | **non-commercial** | about 12 GB | 20+ | offloads | excluded from `profiles/` |

Sources: https://heiss-ui.vercel.app/hardware/rtx-3060-ti/ (9 Oct 2026, per-card measurements),
https://bfl.ai/blog/flux-3-image-klein (15 Oct 2026, parameter counts and VRAM), the FLUX.1
schnell model card (Apache-2.0, "personal, scientific, and commercial purposes").

Default profile is klein 4B because it is the one row with no licence arithmetic and a 4-step
graph that fits an 8 GiB card without streaming.

## 3. Licence detail that has to be quoted, not summarised

FLUX Kommunity License v1.0, as shipped with FLUX 3 Image Klein (`LICENSE.md` in the model repo):

- s.1(e) "Qualifying User" means you, if at any time you together with your affiliates gross
  annualized revenue is less than **US$5,000,000**.
- s.2(a) the commercial grant to use outputs applies **only** to a Qualifying User.
- s.2(e) requires content filters, and s.2 requires an attribution notice and disclosure where
  the law requires it.
- Above the threshold: a self-hosted licence from BFL, or their API.

FLUX.1 [dev] is under a non-commercial licence. Apache-2.0 (klein 4B, Z-Image Turbo, schnell) has
no revenue test at all. That is why `profiles.js` carries the licence and `doctor` prints it every
run, and why `license.ack` is planned as an event rather than a printed banner.

## 4. ComfyUI endpoints this tool uses

Verified against https://docs.comfy.org/development/comfyui-server/comms_routes and against the
`server.py` handlers.

| Route | Does |
|---|---|
| `GET /system_stats` | `system.comfyui_version`, `devices[].vram_total`, `vram_free` |
| `POST /prompt` | body `{ prompt, client_id }`; returns `{ prompt_id, number }`; 400 carries `error` and `node_errors` |
| `GET /history/{prompt_id}` | keyed by id; empty object while queued or running |
| `GET /queue` | `queue_running`, `queue_pending` |
| `POST /interrupt` | stops the running graph |
| `POST /free` | `{ "unload_models": true, "free_memory": true }` - the eject. Sets a flag the worker acts on, so a 200 is a request, not proof: re-read `/system_stats` |
| `GET /view?filename=&subfolder=&type=` | fetches an output image |
| `GET /object_info` | every node type this install has - how a missing custom node is named |
| `WS /ws?clientId=` | `progress` (`value`, `max` per step), `executing`, `executed`, `execution_start`, `execution_cached`, `execution_error`, `execution_interrupted`, `status` |

Also present in the current `server.py`: `POST /api/jobs/{job_id}/cancel`, `/api/jobs/cancel`.
Not needed while this tool is the only writer, but it is the cheap path to a real `pause`.

The 8 GiB consequence: **no in-graph batching**, one image at a time, and the pause story is
queue-level only - a KSampler cannot be frozen and resumed, because its state lives in the
ComfyUI process.

## 5. This machine, measured 2026-12-02

| | |
|---|---|
| GPU | NVIDIA GeForce RTX 3060 Ti, **8192 MiB** (driver 610.88, 32.0.16.1088) |
| VRAM as WMI reports it | 4 GB. `Win32_VideoController.AdapterRAM` overflows above 4 GiB - read `nvidia-smi` or `/system_stats`, never WMI |
| RAM | 31.7 GB |
| Disk | C: 163.7 GiB free, E: 149.9 GiB free |
| Node | 24.18.1; globals present: `fetch`, `WebSocket`, `AbortSignal.timeout`, `fs.statfsSync` (164 GB on C:) |

The globals matter: the ComfyUI client, and a later SSE or WebSocket progress stream, need no
dependency at all.

## 6. Name availability, checked 2026-12-02

Taken on npm: `pressrun`, `proofsheet` (an MCP image server), `safelight`, `contactsheet`,
`enlarger`. Free: `calotype`, `printroom`, `stopbath`, `latentpress`, `plateproof`, `forgerun`.
`calotype` was chosen: free, on-metaphor (the negative is the template, the print is the output),
and it contains no trademark - do not put `flux` or `ollama` in a name.

## 7. Prompting: what the model says, and what this tool does about it

Retrieved 2026-12-03. `docs/prompts.md` is where a person reads how to write a template; this
section is the evidence under it, and the one place a claim about prompting is allowed to sit.

| What | Source | In its words |
|---|---|---|
| FLUX.2 has no negative prompt | https://help.bfl.ai/articles/7734566352-does-flux-2-support-negative-prompting | "No, FLUX.2 doesn't support negative prompts. Instead, describe exactly what you want to see." |
| Negation is bad on every FLUX | https://docs.bfl.ml/guides/prompting_guide_t2i_negative | "FLUX models don't support negative prompts. Even if they could process negatives, AI models generally struggle with negation." |
| Structure and word order | https://docs.bfl.ai/guides/prompting_guide_flux2 | "Subject + Action + Style + Context"; "FLUX.2 pays more attention to what comes first" |
| The order in detail | https://docs.bfl.ai/guides/prompting_unified_building | image type and medium, then subject, setting, light, framing - "a habit, not a rule: put first whatever matters most" |
| Length | https://docs.bfl.ai/guides/prompting_guide_flux2 | short 10-30 words, medium 30-80, long 80+ |
| Quality tags are waste | https://docs.bfl.ai/guides/prompting_unified_building | "omit quality tags such as 'masterpiece'" |
| Text to render | https://docs.bfl.ai/guides/prompting_unified_basics | quote it exactly, say where it sits, name the type; front-load it |
| JSON prompts | https://docs.bfl.ai/guides/usecases_t2i_json_prompting | a JSON object sent as a string in `prompt`: `scene`, `subjects[]`, `style`, `color_palette[]`, `lighting`, `mood`, `background`, `composition`, `camera{}` |
| klein 4B's whole request | https://docs.bfl.ai/api-reference/models/generate-or-edit-an-image-with-flux2-[klein]-4b | `prompt`, `user`, `input_image` 1-4, `seed`, `width`, `height`, `safety_tolerance`, `output_format`, webhooks - and no `steps`, no `guidance`, no `negative_prompt`, no `prompt_upsampling` |

Three consequences, and one of them is still open.

1. `docs/prompts.md` teaches the order and the bands, and says plainly that a `negative:` line is not
   how a FLUX.2 edition excludes anything.
2. `src/prompt.js` lints a body for negation, quality tags, adjectives no camera can act on, a style
   opened by an artist's name, a length outside the bands, and text that arrives too late. All of
   them are warnings: `plan` prints them so an edition is read before it is rendered, and no exit
   code moves, because none of this is a fact about a picture.
3. **Open.** `src/seed.js` hashes a template's `negative`, and `graphs/flux2.json` declares one at
   `negative.text` with `cfg: 1`. CFG is `uncond + cfg x (cond - uncond)`, so at `cfg 1` the negative
   branch carries no weight by arithmetic - and FLUX.2 does not support the field at all. That would
   make the key a seed mover that renders nothing, which is the defect class of B6. **It has not
   been measured on this machine**, so the tool does not act on it yet: the A/B that settles it is
   `negative.ruling` in `.rundown/plan/rulings.md`, and the decision is D in that file rather than
   one taken here.

## 8. What to re-check before trusting this file

- Ollama image generation could return. If it does, `engine/ollama.js` gains a render path and the
  README stops saying it cannot.
- ComfyUI has no semver for its API. `docs/compat.md` exists to pin what was tested, and the run
  manifest records the engine version it ran against.
- Model licences change. The Kommunity threshold is a term in a document, not a fact about code.
- Prompting guidance is guidance. BFL rewords its guide, and a 4-step distilled model is not the one
  the guide was written against; §7 cites it as of 2026-12-03 and no further.
