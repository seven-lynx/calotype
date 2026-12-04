# troubleshooting

Find the code the shell returned, then the sentence the tool printed, then the fix. The sentences
below are the ones this build can actually emit; each row names the wording you would recognise and
what it means, so a search for half a line lands here.

The code decides who fixes it. 3 is a file in your project, 2 is the machine, 1 is a check that found
something (or a bug in this tool), and 4 is a stop you asked for. `docs/cli.md` has the table.

## exit 3 - the plan is wrong

| Says | Why | Fix |
|---|---|---|
| `--live=yes is not a boolean` | a boolean flag takes `=true`, `=false`, `=1` or `=0`, and nothing else | write `--live`, or `--live=false` to say no |
| `--life is not a flag of doctor - did you mean --live?` | a slipped finger, named by the nearest flag the grammar has | read the suggestion: `doctor --live` |
| `--live is a flag of doctor, not of eject` | every verb reads only the flags it declares, so a flag of another verb is refused by name | move the flag to that verb |
| `calotype.json is not JSON` | the project file has to be one JSON object, and `doctor` reads it before anything else | fix the file, or delete it and run `calotype init` |
| `no profile "heavy" (have: klein-4b-fp8)` | the name is the file's stem, and `profiles/heavy.json` is not there | create the profile, or name one of the ones listed |
| `profile klein-4b-fp8: needs model` | a profile without `model`, `width`, `height`, `steps` and `license` cannot describe a render | add the key; `init` writes a complete one |
| `unknown licence "mit"` | four licences are known, and each says whether commercial output is allowed | one of apache-2.0, openrail++-m, kommunity-1.0, non-commercial |
| `not licensed for commercial output` | a non-commercial profile is refused before an image exists, not warned about | choose a profile whose licence permits the work |
| `templates/ holds a, b - name one with --template NAME` | with no flag the project has to be unambiguous, and two templates is a question | name the one you mean |
| `asks for {{surface}}, and vars/example.csv names: product` | every placeholder is a column of the grid | add the column, or fix the spelling in the template |
| `count is "0", and a count says how many images each row renders` | `count:` is a whole number from 1 up; zero would be an edition that exits 0 having rendered nothing | write `count: 1`, or remove the line |
| `--limit is "0"` | a limit renders a prefix: a whole number from 1 up, or no flag at all | drop the flag, or use `--limit 1` |
| `--max-minutes is "0"` | a budget is whole minutes from 1 up | `--max-minutes 30`, or no flag |
| `--skip is "abc"` | a skip names ordinals: whole numbers from 1 up, separated by commas, or no flag at all | `--skip 2`, `--skip 2,4`, or drop the flag |
| `--skip 9 names step 9, and 2 steps is the whole edition` | a skip is a decision the log reads back, so it has to name a step the edition holds | name an ordinal the edition has |
| `--skip 1,2 leaves 0 of 2 steps to render` | a run that renders nothing is the empty pass this project does not print, and a `resume` of it would have nothing to finish | skip fewer steps, or none at all |
| `runs/<stamp>/run.json is missing` | a run writes its manifest before its first image, so a directory without one is not a run | name a real run, or delete the directory |
| `changed since runs/<stamp>/run.json was written` | the template, the grid, the profile's render keys or the graph moved, and a resume finishes the edition the log began | revert the edit, or start a new run |
| `calls 2 of 3 steps done and 0 skipped - there is nothing to resume` | the edition is finished, and a verb that renders nothing is the empty pass this project does not print | nothing to do |
| `no runs in runs/` | no run has been written, so there is no log to report on | `calotype run`, then `calotype status` |
| `no run "2026-12-02" (have: none in runs/)` | a stamp is the whole directory name, in UTC | copy one from the list the refusal prints |
| `--run takes a stamp, not a path: "../elsewhere"` | a stamp is one directory name, and `..` in a flag is how a verb reads a directory nobody in this project wrote | name the directory, not a path to it |
| `export needs --out DIR: the directory an edition is copied into` | an edition is copied where someone says, and there is no default target | `calotype export --out editions/smoke` |
| `editions/smoke already holds 3 files - an edition is never merged into half of one` | two editions in one directory is neither edition, and a stale one would look finished | empty the directory, or name a new one |
| `editions/smoke is a file, and export copies into a directory` | `--out` named a path that exists and is not a directory | name a directory, or delete the file |
| `runs/<stamp>/images/0002__...png is missing, and the log calls step 0002 done - export copies a whole edition or none of it` | the log says the step happened and the file is not on disk, so the edition is a hole | restore the file, or export a run that is whole |
| `no step in runs/<stamp>/ is done, and there is nothing to export yet` | no image in that run is one the log calls done | finish it with `calotype resume`, then export |
| `no runs in runs/ - a run writes one under its stamp, and there is nothing to export yet` | the project holds no run at all, in the wording `export` and `verify` give the refusal | `calotype run`, then the verb again |
| `--out takes a file, not a directory: drafts` | `expand` writes one page, and `--out` names that page; a directory would be renamed over rather than filled | name a file: `--out drafts/smoke.md` |
| `calotype.json names no ollama.textModel` | `expand` has to ask a model for the longer sentence, and the project file emptied the key | set `ollama.textModel`, or delete the line and take the default `qwen3:8b` |
| `calotype.json names no ollama.visionModel` | `critic` has to ask a model to read an image back, and the project file emptied the key | set `ollama.visionModel`, or delete the line and take the default `qwen3-vl:8b` |
| `runs/<stamp>/images/0002__...png is missing, and the log calls step 0002 done - critic reviews the edition the record describes, or none of it` | the log says the step happened and the file is not on disk, so there is no image to show the model | restore the file, or review a run that is whole |
| `runs/<stamp>/images/0002__....json records no prompt, so there is nothing to read the image against` | the sidecar is there and says nothing about the sentence its image came from | render the step again, or fix the sidecar from the log |
| `no runs in runs/ - a run writes one under its stamp, and there is nothing to review yet` | the project holds no run, in the wording `critic` gives the refusal `export` and `verify` also give | `calotype run`, then `calotype critic` |

## exit 2 - the machine

| Says | Why | Fix |
|---|---|---|
| `engine unreachable at http://127.0.0.1:8188/system_stats: fetch failed` | ComfyUI is not listening: it is a service this tool talks to and never starts | run `run_nvidia_gpu.bat`, then `doctor --live` (see `install.md`) |
| `engine unreachable at ...: no answer within 8000 ms` | the port is bound and the process is not answering yet | a cold portable install takes minutes; wait and retry |
| `engine answered 400 at /prompt: KSampler (node 3) - ...` | the graph asked for a node or an input this installation has not got, and the engine named the node | fix that node in `graphs/<family>.json`, or install what it names |
| `engine did not finish within 1800 s` | a step outlived the 30-minute deadline, and the steps the log calls done stay done | `calotype resume` finishes the rest |
| `runs/<stamp> cannot be created` | the directory cannot be written: permissions, a read-only drive, no space | fix the path or the drive |
| `runs/<stamp>/images/0002__...png cannot be read: EACCES: permission denied` | the file is there and the machine will not hand it over, so `verify` reports the machine rather than a bad image | fix the permission or the drive, then run it again |
| `not a verb: runn` | the first word is not a verb | `calotype help` |
| `ollama unreachable at http://127.0.0.1:11434/api/chat: fetch failed` | Ollama is not running, and `expand` and `critic` are the verbs that need it - `doctor --live` only probes it | start Ollama, then `ollama pull` the model the verb names (see `install.md`) |
| `ollama answered 500 at /api/chat` | the sidecar is up and refused; the body usually says `model not found` | `ollama pull` the model `ollama.textModel` or `ollama.visionModel` names, or point the key at one you have |
| `ollama answered the row at vars/example.csv:2 (oak desk) with an empty sentence` | the model answered with whitespace, and a heading with nothing under it is not a prompt | run it again, or name a larger `ollama.textModel` |
| `ollama answered the image at runs/<stamp>/images/0002__...png with an empty review` | the model answered with whitespace, and a heading with nothing under it is not a review | run it again, or pull the vision model: `ollama pull qwen3-vl:8b` |

## exit 1 - a check found something

| Says | Why | Fix |
|---|---|---|
| `FAIL  0002  KSampler: ...` beside `counts  2 planned, 1 done, 1 failed` | the engine refused one image and the edition carried on: the step is a hole in the counts, not a reason to stop | read the reason, fix it, `calotype resume` |
| `FAIL  <message>` followed by a stack | a bug in this tool rather than in your project, which is why it does not exit 3 | copy the stack into an issue; the project is fine |
| `warn  runs/<stamp>/events.jsonl:12 is not a whole line` | a kill landed mid-write; the half-written line is dropped and everything before it stands | nothing: the run is what the rest of the log says |
| `warn  runs/<stamp>/events.jsonl:9 is not an event - the log was edited` | a line that is not this tool's, in the middle of the log | the events around it are still true; stop editing the log |
| `warn  seq 7 comes after seq 9: the log was edited` | `seq` increases by one per event, and a log that goes backwards was edited | the fold reports it instead of guessing; work from the evidence you have |
| `FAIL  runs/<stamp>/images/0002__...png  is missing, and the log calls step 0002 done` | the log says the image was written and the file is gone: a hole in the edition, and `verify` says so rather than skipping it | restore the file, or render the run again |
| `FAIL  runs/<stamp>/images/0002__...png  sha256 1a2b3c4d5e6f is not the 9f8e7d6c5b4a its sidecar records` | the PNG changed after the run wrote it, or the record beside it did | a re-encode is not a render: find what rewrote the file before trusting it |
| `FAIL  runs/<stamp>/images/0002__...png  sha256 1a2b3c4d5e6f is not the 9f8e7d6c5b4a the log recorded` | the sidecar agrees and the log does not, so the record of the run itself moved | the log is the record; one digest apart is a file that changed after the run |
| `FAIL  runs/<stamp>/images/0002__...png  412334 bytes on disk, and its sidecar records 412330` | the byte count is a second, independent check of the same file | the same fix as the digest: something rewrote it |
| `FAIL  runs/<stamp>/images/0002__....json  records no sha256, so there is nothing to compare the pixels with` | a sidecar this tool did not write, or one that was edited | rewrite the sidecar by rendering the step again, and keep the file you have |
| `skip  runs/<stamp>/images/0002__...png  the log recorded no sha256 for step 0002, so only the sidecar was compared` | a `step.done` from before the digest was recorded has nothing to compare against, and a skip is not a pass | nothing: the sidecar check still held, and a skip never moves the code |

## exit 4 - a stop you asked for

| Says | Why | Fix |
|---|---|---|
| `stop  paused on SIGINT after 2 of 6 images` | one Ctrl-C finishes the image in flight and appends `run.pause`; `resume` answers the same signal the same way, and its count is the images that verb rendered | `calotype resume` renders the rest |
| `stop  paused on the .pause file in the run's directory` | something outside the process asked for the same stop, from a host that cannot send it a signal | `calotype resume` renders the rest |
| `stop  the 30-minute budget ran out after 4 of 6 images` | `--max-minutes` was read at an image boundary, and the log stayed whole | `calotype resume` renders the rest |
| `stop  aborted on SIGINT after 4 of 6 images` | a second Ctrl-C means stop now - in `run` or in `resume` - and the log is whole all the same | `calotype resume` renders the rest |

The one stop this table cannot list is the one that prints no `stop` line at all, because it exits 0: a
Ctrl-C that lands while the last image of a `run`, or the last remaining one of a `resume`, is
rendering is not a stop. The edition is rendered, so the log ends on `run.end` and the code is what the
counts earned - a `run.pause` there would name a `resume` that can only be the empty pass.

## What to read next

- `docs/cli.md` - what each verb prints, writes and exits with.
- `docs/install.md` - ComfyUI, the weights and the eject proof, which is where exit 2 usually ends.
- `docs/prompts.md` - the `warn` lines a `plan` prints about the sentence.

