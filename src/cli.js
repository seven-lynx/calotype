#!/usr/bin/env node
// The whole command surface in one table. A verb appears here only when it works: no reserved
// names, no "coming soon", and nothing that exits 0 having done nothing.
//
// `main` takes its streams, its root, its engine and its clock as arguments, so the suite
// drives every verb without a child process, a port or a GPU. The defaults further down are
// the only place a real socket or the real working directory is reached.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { BOOLEANS, booleanNames, checkFlags, coerceBooleans, parseArgs } from './args.js';
import { realClock } from './clock.js';
import { readConfig } from './config.js';
import { eject } from './control.js';
import { doctor } from './doctor.js';
import { createComfy } from './engine/comfyui.js';
import { EnvironmentError, PlanError } from './errors.js';
import { expand } from './expand.js';
import { exportEdition, reviewEdition, runCsv, verifyEdition } from './evidence.js';
import { init } from './init.js';
import { plan } from './plan.js';
import { run, resume } from './run.js';
import { status } from './status.js';

// The grammar moved to `src/args.js` and stays reachable from here: the suite drives `parseArgs`
// from this file, and a second copy is how two grammars start to differ.
export { BOOLEANS, parseArgs };

/**
 * The version `package.json` carries, read rather than repeated: a constant beside the manifest is
 * a number that drifts the first time a release bumps one of them.
 */
export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const USAGE = `calotype ${VERSION} - batch render local image models from prompt templates

usage
  calotype init [--force]             write calotype.json, a profile, a template and a grid
  calotype doctor [--live]            what is missing before a run
        [--profile NAME]
  calotype plan [--template NAME]     what the edition would be: images, seeds and minutes
        [--vars NAME]                 (default: the only template and grid in the project)
  calotype expand [--template NAME]   each row's sentence, lengthened by the text model
        [--vars NAME]                 (the same two names plan reads)
        [--out FILE]                  (default: prompts/<template>--<vars>.md)
  calotype critic [--run STAMP]       the images the log calls done, read back by the vision model
                                      (default: the newest run in runs/)
  calotype run [--template NAME]      the edition, one image at a time, as the log records it
        [--vars NAME]                 (the same template and grid plan prices)
        [--limit N]                   a prefix of the edition - one row before the whole grid
        [--max-minutes N]             stop between images when the clock runs out: exit 4, resumable
        [--skip N[,N]]                record those ordinals: neither rendered nor left for resume
  calotype resume [--run STAMP]       finish the steps a run's log does not call done
                                      (default: the newest run in runs/)
  calotype status [--run STAMP]       the fold of a run's log: what is done and what is left
        [--json]                      (default: the newest run in runs/)
  calotype run.csv [--run STAMP]      the same fold as a spreadsheet, written beside the log
  calotype export [--out DIR]         copy the images the log calls done, and their records
        [--run STAMP]                 (default: the newest run in runs/)
  calotype verify [--run STAMP]       re-hash those images: exit 1 when one disagrees
  calotype eject                      unload the models, then print the GiB that came back
  calotype help                       this text
  calotype --version

environment
  CALOTYPE_ROOT       the directory to operate on (default: the working directory)

flags
  --help, -h          this text, for any verb
  --version, -v       the version, and nothing else
  a boolean takes =true|false|1|0, and any other word is a plan error naming the flag
  a flag belongs to the verb that reads it, so eject --live is refused and doctor is named

a project holds
  calotype.json       engine url, ComfyUI home, ollama url, default profile
  profiles/NAME.json  model files, size, steps, licence, expected VRAM
  templates/*.md      a prompt family, with frontmatter
  vars/*.csv          the grid a template is expanded over
  prompts/*.md        what expand wrote - one heading per grid row, and the sentence under it
  runs/<stamp>/       run.json, events.jsonl, images/ - never committed
                      and run.csv, once the log is folded into a spreadsheet
                      and critic.md, once a vision model has read the images back

exit codes
  0 done   1 a check failed   2 environment error   3 plan error   4 budget stop`;

function printLines(out, lines) {
  for (const line of lines) out(line);
}

/**
 * Exit codes are the contract with a shell and with CI: 0 nothing missing, 1 a check failed,
 * 2 the environment is wrong, 3 the plan is wrong, 4 a budget stop. A verb returns one; only
 * this function sets `process.exitCode`.
 *
 * An error nothing caught is mapped from its type and from nothing else: a `PlanError` is the
 * project (3), an `EnvironmentError` is the machine (2), and anything else is a bug in this tool,
 * so it exits 1 with its stack, because the person reading it is the one who can report it.
 *
 * Coercion happens first, inside the same `try` as the verbs, so `--live=yes` is a plan error
 * with an exit code instead of a string that compares unequal to `true` and reports a clean
 * bill of health.
 */
export async function main(
  argv,
  streams = { out: (line = '') => console.log(line), err: (line = '') => console.error(line) },
  root = process.env.CALOTYPE_ROOT || process.cwd(),
  deps = {},
) {
  const { positional, opts } = parseArgs(argv, BOOLEANS);
  const clock = deps.clock ?? realClock();
  const verb = positional[0] ?? 'help';

  try {
    coerceBooleans(opts, booleanNames(verb));
    checkFlags(opts, verb);

    if (opts.version === true) {
      streams.out(VERSION);
      return 0;
    }
    if (opts.help === true || verb === 'help') {
      printLines(streams.out, USAGE.split('\n'));
      return 0;
    }

    if (verb === 'init') {
      const result = init({ root, force: opts.force === true });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'doctor') {
      const config = readConfig(root);
      const fetch = deps.fetch ?? globalThis.fetch;
      const engine = deps.engine ?? createComfy({ baseUrl: config.engine.url, clock, fetch });
      const result = await doctor({
        root,
        config,
        engine,
        clock,
        live: opts.live === true,
        profile: typeof opts.profile === 'string' ? opts.profile : '',
        fetch,
      });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'plan') {
      // No engine and no fetch: the verb prices an edition from three files, and a plan that opened
      // a socket would be a run that stopped after the report.
      const config = readConfig(root);
      const result = plan({
        root,
        config,
        template: typeof opts.template === 'string' ? opts.template : '',
        vars: typeof opts.vars === 'string' ? opts.vars : '',
      });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'expand') {
      // The one verb that spends a model instead of the card: one chat call per grid row and one page
      // under `prompts/`. No clock and no journal, because it opens no run - and the `fetch` is the one
      // `doctor` probes with, so the suite answers a sidecar that is not installed.
      const config = readConfig(root);
      const result = await expand({
        root,
        config,
        fetch: deps.fetch ?? globalThis.fetch,
        template: typeof opts.template === 'string' ? opts.template : '',
        vars: typeof opts.vars === 'string' ? opts.vars : '',
        out: typeof opts.out === 'string' ? opts.out : '',
      });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'critic') {
      // The second verb that spends a model, and the first that spends one on pixels: one vision call per
      // image the log calls done, and one `critic.md` beside that log. No engine, no clock and no journal,
      // because a review reads a run that already happened - it appends no event, so the fold a review was
      // made from is the fold it leaves behind.
      const result = await reviewEdition({
        root,
        config: readConfig(root),
        fetch: deps.fetch ?? globalThis.fetch,
        run: typeof opts.run === 'string' ? opts.run : '',
      });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'run') {
      // The one verb that spends the card. Both requests it makes - `/prompt` and `/view` - go
      // through the same injected `fetch`, so the suite renders a whole edition with no ComfyUI
      // running, and a run that is asked for on a machine with no engine stops at exit 2 before a
      // directory is created. `signals` is the same seam for the SIGINT a pause reads: a test hands
      // in an emitter, a real run gets `process`.
      const config = readConfig(root);
      const fetch = deps.fetch ?? globalThis.fetch;
      const engine = deps.engine ?? createComfy({ baseUrl: config.engine.url, clock, fetch });
      const result = await run({
        root,
        config,
        engine,
        fetch,
        clock,
        signals: deps.signals,
        // The screen this verb speaks to while it renders. This file is the only place a real stream
        // is reached, so the default lives here and not in `run`: a caller that hands in no `say` -
        // the suite asking for a report - still gets one array of lines at the end.
        say: deps.say ?? streams.out,
        template: typeof opts.template === 'string' ? opts.template : '',
        vars: typeof opts.vars === 'string' ? opts.vars : '',
        limit: typeof opts.limit === 'string' ? opts.limit : '',
        maxMinutes: typeof opts['max-minutes'] === 'string' ? opts['max-minutes'] : '',
        // The steps the operator has decided against. `run` appends a `step.skip` for each before
        // its first image, so the decision is in the log `resume` and `status` read - not a flag
        // that a second verb would have to be told again.
        skip: typeof opts.skip === 'string' ? opts.skip : '',
      });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'resume') {
      // The log is the plan here: the template, the grid and the seeds come from `run.json`, and the
      // steps come from the fold. Both requests go through the same injected `fetch`, so a resume on
      // a machine with no engine stops at exit 2 with the log exactly as the run left it. `signals` is
      // the same seam it is for `run`: a resume can still be stopped at an image boundary, and the
      // listener that answers it belongs to the verb and not to this process.
      const config = readConfig(root);
      const fetch = deps.fetch ?? globalThis.fetch;
      const engine = deps.engine ?? createComfy({ baseUrl: config.engine.url, clock, fetch });
      // The screen a resume speaks to while it renders, defaulted here for `run`'s reason: this file is
      // the only place a real stream is reached, so a caller that hands in no `say` - the suite asking
      // for a report - still gets one array of lines at the end.
      const result = await resume({
        root,
        config,
        engine,
        fetch,
        clock,
        signals: deps.signals,
        say: deps.say ?? streams.out,
        run: typeof opts.run === 'string' ? opts.run : '',
      });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'status') {
      // The log is the record, so this reads one file and folds it: no config, no engine, no clock.
      // A `status` that probed the engine would report on a machine as well as on a run, and the two
      // do not have the same fix.
      const result = status({
        root,
        run: typeof opts.run === 'string' ? opts.run : '',
        json: opts.json === true,
      });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'run.csv') {
      // The fold as a spreadsheet: one file read and one written, so no config, no engine and no clock.
      // The run is chosen the way `status` chooses it, and the page for this verb is 09's recipe and
      // 10-evidence/04's step - a verb that works is documented where it is met, which is what that
      // step holds.
      const result = runCsv({
        root,
        run: typeof opts.run === 'string' ? opts.run : '',
      });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'export') {
      // The edition leaving the tree: the images and sidecars of the steps the fold calls done, copied
      // into `--out` and nowhere else. No config, no engine and no clock, for the reason `run.csv`
      // gives - the log already answered which files those are - and the target is refused rather than
      // merged, because a directory holding two half editions is the one thing a copy must not make.
      const result = exportEdition({
        root,
        run: typeof opts.run === 'string' ? opts.run : '',
        out: typeof opts.out === 'string' ? opts.out : '',
      });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'verify') {
      // The pixels against the two records that describe them: the sidecar beside the image and the
      // `sha256` the log recorded. No config, no engine and no clock, for the reason `run.csv` gives -
      // the log and the sidecar are already on disk - and this verb writes nothing at all, because the
      // record of a run is what the run wrote. Exit 1 is the mismatch, and 3 is a run that is not there.
      const result = verifyEdition({ root, run: typeof opts.run === 'string' ? opts.run : '' });
      printLines(streams.out, result.lines);
      return result.code;
    }

    if (verb === 'eject') {
      // The one verb that writes nothing: `/free` is a request and `/system_stats` is the answer, so
      // the engine is built from the config the way `doctor` builds it and the verb prints a
      // difference. No run is opened, because the memory belongs to the machine and not to a
      // directory.
      const config = readConfig(root);
      const fetch = deps.fetch ?? globalThis.fetch;
      const engine = deps.engine ?? createComfy({ baseUrl: config.engine.url, clock, fetch });
      const result = await eject({ engine });
      printLines(streams.out, result.lines);
      return result.code;
    }
  } catch (error) {
    streams.err(`FAIL  ${error.message}`);
    if (error instanceof PlanError) return 3;
    if (error instanceof EnvironmentError) return 2;
    streams.err(error.stack ?? String(error));
    return 1;
  }

  streams.err(`not a verb: ${verb}`);
  streams.err('run `calotype help`');
  return 2;
}

const invoked = process.argv[1] === undefined ? '' : pathToFileURL(path.resolve(process.argv[1])).href;
if (import.meta.url === invoked) {
  process.exitCode = await main(process.argv.slice(2));
}