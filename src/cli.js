#!/usr/bin/env node
// The whole command surface in one table. A verb appears here only when it works: no reserved
// names, no "coming soon", and nothing that exits 0 having done nothing.
//
// `main` takes its streams, its root, its engine and its clock as arguments, so the suite
// drives every verb without a child process, a port or a GPU. The defaults further down are
// the only place a real socket or the real working directory is reached.

import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { realClock } from './clock.js';
import { readConfig } from './config.js';
import { doctor } from './doctor.js';
import { createComfy } from './engine/comfyui.js';
import { init } from './init.js';

export const VERSION = '0.1.0';

const USAGE = `calotype ${VERSION} - batch render local image models from prompt templates

usage
  calotype init [--force]             write calotype.json, a profile, a template and a grid
  calotype doctor [--live]            what is missing before a run
        [--profile NAME]
  calotype help                       this text
  calotype --version

environment
  CALOTYPE_ROOT       the directory to operate on (default: the working directory)

a project holds
  calotype.json       engine url, ComfyUI home, ollama url, default profile
  profiles/NAME.json  model files, size, steps, licence, expected VRAM
  templates/*.md      a prompt family, with frontmatter
  vars/*.csv          the grid a template is expanded over
  runs/<stamp>/       events.jsonl, run.log, images/ - never committed

exit codes
  0 done   1 a check failed   2 environment error   3 plan error   4 budget stop`;

/**
 * `--flag`, `--key value`, `--key=value`, `-h`, `-v`, and positionals.
 *
 * A flag that takes no value has to be named in `booleans`, or `--force init` would read `init`
 * as the value of `force` and lose the verb. Naming them is the price of a grammar where
 * `--profile heavy` works without a quoting rule; the alternative, guessing, is how a CLI
 * silently does the wrong thing.
 */
export function parseArgs(argv, booleans = new Set()) {
  const positional = [];
  const opts = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      if (equals > 2) {
        opts[arg.slice(2, equals)] = arg.slice(equals + 1);
        continue;
      }
      const name = arg.slice(2);
      const following = argv[index + 1];
      if (booleans.has(name) || following === undefined || following.startsWith('--')) {
        opts[name] = true;
      } else {
        opts[name] = following;
        index += 1;
      }
      continue;
    }
    if (arg === '-h') {
      opts.help = true;
      continue;
    }
    if (arg === '-v') {
      opts.version = true;
      continue;
    }
    positional.push(arg);
  }
  return { positional, opts };
}

/** The flags that never take a value. Every one of them is documented in `USAGE`. */
export const BOOLEANS = new Set(['force', 'live', 'help', 'version']);

function printLines(out, lines) {
  for (const line of lines) out(line);
}

/**
 * Exit codes are the contract with a shell and with CI: 0 nothing missing, 1 a check failed,
 * 2 the environment is wrong, 3 the plan is wrong, 4 a budget stop. A verb returns one; only
 * this function sets `process.exitCode`.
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

  if (opts.version === true) {
    streams.out(VERSION);
    return 0;
  }
  if (opts.help === true || verb === 'help') {
    printLines(streams.out, USAGE.split('\n'));
    return 0;
  }

  try {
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
  } catch (error) {
    streams.err(`FAIL  ${error.message}`);
    return error instanceof TypeError ? 3 : 1;
  }

  streams.err(`not a verb: ${verb}`);
  streams.err('run `calotype help`');
  return 2;
}

const invoked = process.argv[1] === undefined ? '' : pathToFileURL(path.resolve(process.argv[1])).href;
if (import.meta.url === invoked) {
  process.exitCode = await main(process.argv.slice(2));
}
