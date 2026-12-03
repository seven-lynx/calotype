# Third party notices

calotype ships no bundled code and no model weights. It talks to services the user installs.
The boundary is the whole point of the notices below: a licence obligation attaches to code
that is distributed or linked, and neither happens here.

## ComfyUI (GPL-3.0)

ComfyUI is distributed under GPL-3.0 (verify against the repository LICENSE in the version
you install). calotype is not a derivative work and does not link it: every interaction is an
HTTP request to `127.0.0.1:8188` and, from S3, a WebSocket to `/ws`. Therefore:

- Conveying calotype does not convey ComfyUI, and calotype stays MIT.
- calotype never vendors, embeds, mirrors or redistributes a ComfyUI checkout, its frontend
  bundle, or any node from it.
- If anyone ever ships a calotype bundle that includes ComfyUI, that bundle is a distribution
  of GPL-3.0 code and GPL-3.0 governs it. Do not do that.

## Ollama (MIT)

Run as a separate service on `127.0.0.1:11434`. Used for prompt expansion and for reviewing
finished images. Not required: without it, `expand` and `critic` report that it is absent and
every other verb works.

## Model weights

calotype never redistributes weights. The table below is what `doctor` reports, and it is the
reason the default profile is the one with no licence arithmetic.

| Model | Licence | Commercial use |
|---|---|---|
| FLUX.2 klein 4B | Apache-2.0 | Yes, unrestricted |
| Z-Image Turbo | Apache-2.0 | Yes, unrestricted |
| FLUX.1 [schnell] | Apache-2.0 | Yes, unrestricted |
| SDXL | CreativeML OpenRAIL++-M | Yes, with the use restrictions in that licence |
| FLUX 3 Image Klein | FLUX Kommunity License v1.0 | Only under 5M USD gross annual revenue, with content filters and attribution |
| FLUX.1 [dev] | FLUX.1 [dev] Non-Commercial License | No |

Weight files are downloaded by the user into their own ComfyUI installation. Their hashes
belong in the run manifest, not in this repository.

## Node

calotype runs on Node 22 or newer and has no runtime dependency. `fast-check` is a development
dependency used only by the test suite.
