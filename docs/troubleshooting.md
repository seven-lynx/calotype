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
| `runs/<stamp>/run.json is missing` | a run writes its manifest before its first image, so a directory without one is not a run | name a real run, or delete the directory |
| `changed since runs/<stamp>/run.json was written` | the template, the grid, the profile's render keys or the graph moved, and a resume finishes the edition the log began | revert the edit, or start a new run |
| `calls 2 of 3 steps done and 0 skipped - there is nothing to resume` | the edition is finished, and a verb that renders nothing is the empty pass this project does not print | nothing to do |
| `no runs in runs/` | no run has been written, so there is no log to report on | `calotype run`, then `calotype status` |
| `no run "2026-12-02" (have: none in runs/)` | a stamp is the whole directory name, in UTC | copy one from the list the refusal prints |

## exit 2 - the machine

| Says | Why | Fix |
|---|---|---|
| `engine unreachable at http://127.0.0.1:8188/system_stats: fetch failed` | ComfyUI is not listening: it is a service this tool talks to and never starts | run `run_nvidia_gpu.bat`, then `doctor --live` (see `install.md`) |
| `engine unreachable at ...: no answer within 8000 ms` | the port is bound and the process is not answering yet | a cold portable install takes minutes; wait and retry |
| `engine answered 400 at /prompt: KSampler (node 3) - ...` | the graph asked for a node or an input this installation has not got, and the engine named the node | fix that node in `graphs/<family>.json`, or install what it names |
| `engine did not finish within 1800 s` | a step outlived the 30-minute deadline, and the steps the log calls done stay done | `calotype resume` finishes the rest |
| `runs/<stamp> cannot be created` | the directory cannot be written: permissions, a read-only drive, no space | fix the path or the drive |
| `not a verb: runn` | the first word is not a verb | `calotype help` |

## exit 1 - a check found something

| Says | Why | Fix |
|---|---|---|
| `FAIL  0002  KSampler: ...` beside `counts  2 planned, 1 done, 1 failed` | the engine refused one image and the edition carried on: the step is a hole in the counts, not a reason to stop | read the reason, fix it, `calotype resume` |
| `FAIL  <message>` followed by a stack | a bug in this tool rather than in your project, which is why it does not exit 3 | copy the stack into an issue; the project is fine |
| `warn  runs/<stamp>/events.jsonl:12 is not a whole line` | a kill landed mid-write; the half-written line is dropped and everything before it stands | nothing: the run is what the rest of the log says |
| `warn  runs/<stamp>/events.jsonl:9 is not an event - the log was edited` | a line that is not this tool's, in the middle of the log | the events around it are still true; stop editing the log |
| `warn  seq 7 comes after seq 9: the log was edited` | `seq` increases by one per event, and a log that goes backwards was edited | the fold reports it instead of guessing; work from the evidence you have |

## exit 4 - a stop you asked for

| Says | Why | Fix |
|---|---|---|
| `stop  paused on SIGINT after 2 of 6 images` | one Ctrl-C finishes the image in flight and appends `run.pause` | `calotype resume` renders the rest |
| `stop  paused on the .pause file in the run's directory` | something outside the process asked for the same stop, from a host that cannot send it a signal | `calotype resume` renders the rest |
| `stop  the 30-minute budget ran out after 4 of 6 images` | `--max-minutes` was read at an image boundary, and the log stayed whole | `calotype resume` renders the rest |
| `stop  aborted on SIGINT after 4 of 6 images` | a second Ctrl-C means stop now, and the log is whole all the same | `calotype resume` renders the rest |

## What to read next

- `docs/cli.md` - what each verb prints, writes and exits with.
- `docs/install.md` - ComfyUI, the weights and the eject proof, which is where exit 2 usually ends.
- `docs/prompts.md` - the `warn` lines a `plan` prints about the sentence.

| `--run takes a stamp, not a path` | `..` in a flag is how a verb reads a directory nobody in this project wrote | name the directory, not a path to it |
