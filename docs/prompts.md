# Writing a template

A template is the negative: one sentence, a handful of decisions, and the grid that fills it. This
file is how to write that sentence. It is convention and not grammar - the shape of a template is
`src/template.js`, which refuses a nested key or an unclosed placeholder and names the line.

Everything below is read off Black Forest Labs' prompting guide on 2026-12-03, and the sources are
listed at the end with the day they were read. It is guidance about pictures, so this tool warns and
never refuses: `plan` prices an edition from files, and no verb here can see the image.

## Put first what the picture hinges on

FLUX weights earlier words more than later ones. The first clause is the one that survives a long
prompt, so it is the clause to spend on the thing that matters.

The order BFL recommends:

1. **Image type and medium** - `high-angle black and white photograph, grainy 35mm film`
2. **Subject** - `a brushed steel kettle`, and what it is doing
3. **Setting** - `on a slate counter in a narrow kitchen`
4. **Light** - source, direction, quality, colour: `soft overcast light from a tall window`
5. **Framing and detail** - `50mm, shallow focus, steam catching the light`

That order is a habit and not a rule. A 21:9 landscape earning its width is a reason to open with the
frame; a character study is a reason to open with the face.

## Length

| Band | Words | For |
|---|---|---|
| short | 10-30 | testing a style before a grid is committed to it |
| medium | 30-80 | most editions |
| long | 80+ | several subjects, a specific layout, text in the image |

Length is not quality. A prompt that is long because it is padded renders the padding. Add a clause
when it changes what a camera would do, and stop there.

## Say what is in the frame

FLUX.2 has no negative prompt: the model is not told what to avoid, so `no clouds` is read as
`clouds`. An edition excludes by describing the frame instead.

| Instead of | Write |
|---|---|
| `no people` | `empty, deserted, solitary` |
| `without glasses` | describe the bare face and stop mentioning glasses |
| `no clutter` | `a clean surface, one object, open space` |
| `not blurry` | `tack sharp, visible grain, deep focus` |
| `no text` | `unmarked, blank, clean` |
| `not dark` | `high-key, sunlit, even illumination` |
| `no harsh shadows` | `soft diffused light, gradual falloff` |
| `not smiling` | `a level, closed expression` |

Monochrome is naturally a subtraction - `black and white, grayscale, monochrome` - and that is the
one place a treatment is named by what it removes. Everywhere else, describe what fills the space the
excluded thing was leaving empty.

The `negative:` line in a template's frontmatter is **not** the tool for this. `graphs/flux2.json`
declares a negative node and renders it at `cfg: 1`, and BFL's answer for FLUX.2 is that the field
does not exist upstream. `docs/research.md` §7 carries the open question and the render that would
settle it; until that lands, treat `negative:` as inert.

## Text to render

1. Quote it exactly: `"OPEN"`.
2. Say where it sits: `on the door above the handle`.
3. Name the type: `bold industrial sans-serif letterforms`.

Front-load it. FLUX renders quoted text best when the words to render arrive early rather than at the
end of a long scene, so text that arrives at word fourteen is text the model may not render at all.

## Focus

Decide what the picture is for and order around it:

- **character** - subject and their state first, then the room, then the lens
- **context** - place and weather first, then whoever is in it
- **style** - the aesthetic first, then the subject, then the execution
- **technical** - subject, background, then light and lens as a specification

## What the lint checks, and what it will never check

`calotype plan` and `calotype run` print a `warn` line, naming the file and the line, for a body that:

- names something by its absence - `no`, `without`, `avoid`, `exclude`, `not`
- carries a quality tag that names nothing in the frame - `masterpiece`, `8k`, `highly detailed`
- leans on an adjective no camera can act on - `beautiful`, `stunning`, `amazing`
- opens a style with `in the style of`, which names an artist where a style belongs
- runs under ten words, or past eighty
- quotes text to render after the twelfth word

A negation inside quotation marks is text to render and not an instruction, so a `"NO PARKING"` sign
is not warned about. The word range is measured on the filled prompts rather than the body, so a
placeholder counts as whatever its row says and a grid whose rows differ in length still reports one
range for the whole template.

What the lint cannot do is tell you whether the picture is good. It reads words, and a plan is a
price rather than a review. Render the grid; the log and the images are the review.

## Where this comes from

Retrieved 2026-12-03. Re-check before quoting: BFL rewords its guide, and a four-step distilled model
is not the one the guide was written against.

| Source | Used for |
|---|---|
| https://docs.bfl.ai/guides/prompting_guide_flux2 | structure, word order, length bands, "no negative prompts" |
| https://docs.bfl.ml/guides/prompting_guide_t2i_negative | negation, and the replacement strategy |
| https://help.bfl.ai/articles/7734566352-does-flux-2-support-negative-prompting | the flat answer for FLUX.2 |
| https://docs.bfl.ai/guides/prompting_unified_building | the five-part order, quality tags |
| https://docs.bfl.ai/guides/prompting_unified_basics | text to render, front-loading it |
| https://docs.bfl.ai/guides/prompting_unified_reference | camera, lighting, style and composition vocabulary |
| https://docs.bfl.ai/guides/usecases_t2i_json_prompting | JSON prompts, if a template ever needs one |

A JSON prompt is a string in the `prompt` field, so a template body that is a JSON object with
`{{placeholders}}` inside its string values would render today without a parser change. Nothing in
this repository tests that yet, and no measurement says it helps a 4B model at four steps.
