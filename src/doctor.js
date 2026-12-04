// `doctor` answers one question before an image exists: could a run work on this machine, and
// if not, what is missing. It reads; it never writes and never repairs.
//
// It also never guesses. Without `--live` it does not open a socket, and says so on the lines
// it skipped, because a check that decided nothing is not a pass. A non-commercial profile is
// a plan error rather than a warning: the image would exist before anyone read the licence.

import { statfsSync } from 'node:fs';
import { existsSync } from 'node:fs';
import path from 'node:path';

import { realClock } from './clock.js';
import { readConfig } from './config.js';
import { createOllama } from './ollama.js';
import { licenseOf, loadProfile } from './profiles.js';

const LABEL_WIDTH = 9;
const GIB = 1024 ** 3;
const LOOPBACK = /^(localhost|\[::1\]|::1|127\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i;

function gib(value) {
  return (value / GIB).toFixed(1);
}

/**
 * The address a prompt is sent to, decided before anything is sent. It has to be an http(s) url,
 * and it should be this machine: a LAN address is how a shared ComfyUI box is set up, so it warns
 * rather than fails, but the line says it on every run because it is the operator's call whether a
 * prompt leaves the box. `may` and not `does`: `0.0.0.0` as a target reaches this machine on most
 * stacks and neither answer is worth guessing at.
 */
function checkUrl(value) {
  const url = String(value ?? '').trim();
  if (url === '') return { level: 'FAIL', message: 'engine.url is empty', scope: 'plan' };
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { level: 'FAIL', message: `${url} is not a url - engine.url needs a scheme, like http://127.0.0.1:8188`, scope: 'plan' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { level: 'FAIL', message: `${url} is ${parsed.protocol} - engine.url has to be http or https`, scope: 'plan' };
  }
  if (LOOPBACK.test(parsed.hostname)) return { level: 'ok', message: url };
  return { level: 'warn', message: `${url} - not loopback, so a render may leave this machine` };
}

function format(checks) {
  const width = Math.max(LABEL_WIDTH, ...checks.map((check) => check.label.length + 1));
  return checks.map((check) => `${check.level.padEnd(5)}${check.label.padEnd(width)}${check.message}`);
}

/**
 * The two models `expand` and `critic` name, against the tags the sidecar holds. A `warn` and never
 * a `FAIL`: the sidecar is optional and only a verb the operator asked for treats a named model as
 * required, so a missing pull must not move the exit code (invariant 6). It is still a decision and
 * not a `skip` - the sidecar answered, and the answer was that the model is not there.
 *
 * A held `latest` tag satisfies a wanted tag of the same base name, because `qwen3:latest` and
 * `qwen3:8b` are one set of weights published under two names. The reverse does not hold: a wanted
 * `latest` is satisfied by nothing else, since Ollama would pull a different set.
 */
function sameModel(held, want) {
  if (held === want) return true;
  const [heldBase, heldTag = 'latest'] = held.split(':');
  const [wantBase] = want.split(':');
  return heldBase === wantBase && heldTag === 'latest';
}

async function modelsCheck(ollama, settings) {
  const wanted = [settings.textModel, settings.visionModel]
    .map((name) => String(name ?? '').trim())
    .filter((name) => name !== '');
  if (wanted.length === 0) {
    return ['skip', 'ollama.models', 'calotype.json names no textModel or visionModel'];
  }
  let held;
  try {
    held = await ollama.models();
  } catch (error) {
    return ['warn', 'ollama.models', `the tags route did not answer (${error.message})`];
  }
  const missing = wanted.filter((want) => !held.some((name) => sameModel(name, want)));
  if (missing.length === 0) return ['ok', 'ollama.models', wanted.join(', ')];
  const pull = missing.map((name) => `ollama pull ${name}`).join('; ');
  return ['warn', 'ollama.models', `not pulled: ${missing.join(', ')} - ${pull}`];
}

/**
 * Exit codes: 0 nothing missing, 2 the environment is wrong (engine down, card too small,
 * disk full), 3 the plan is wrong (no profile, unparseable JSON, a licence that forbids the
 * work). A `warn` never moves the code: it is something to know, not something that stops.
 */
export async function doctor(options = {}) {
  const {
    root = process.cwd(),
    config = null,
    engine = null,
    clock = realClock(),
    live = false,
    profile = '',
    fetch = globalThis.fetch,
  } = options;

  const checks = [];
  const add = (level, label, message, scope = 'environment') => {
    checks.push({ level, label, message, scope });
  };

  const settings = config ?? readConfig(root);
  if (settings.found === false) add('warn', 'project', 'no calotype.json - run `calotype init`');
  else add('ok', 'project', settings.file);

  const wanted = profile || settings.defaultProfile || '';
  let loaded = null;
  try {
    loaded = loadProfile(root, wanted);
    add('ok', 'profile', `${loaded.name} - ${loaded.width}x${loaded.height}, ${loaded.steps} steps, ${path.basename(loaded.file)}`);
  } catch (error) {
    add('FAIL', 'profile', error.message, 'plan');
  }

  if (loaded) {
    const license = licenseOf(loaded);
    if (!license.ok) add('FAIL', 'license', `${loaded.license} - ${license.note}`, 'plan');
    else if (license.commercial === 'conditional') add('warn', 'license', `${loaded.license} - ${license.note}`, 'plan');
    else add('ok', 'license', `${loaded.license} - ${license.note}`);
  }

  if (loaded) {
    const files = Array.isArray(loaded.files) ? loaded.files : [];
    const home = settings.engine?.home ?? '';
    if (files.length === 0) add('skip', 'weights', 'the profile lists no files to check');
    else if (home === '') add('skip', 'weights', 'engine.home is empty, so no weight file can be found');
    else {
      const missing = files.filter((relative) => !existsSync(path.join(home, ...String(relative).split('/'))));
      if (missing.length === 0) add('ok', 'weights', `${files.length} files present under ${home}`);
      else add('FAIL', 'weights', `missing: ${missing.join(', ')}`, 'plan');
    }
  }

  const url = checkUrl(settings.engine?.url);
  add(url.level, 'engine.url', url.message, url.scope);

  if (url.level === 'FAIL') {
    add('skip', 'engine', 'not probed: the url above has to change first');
  } else if (!live) {
    add('skip', 'engine', 'not probed (pass --live)');
  } else if (engine === null) {
    add('skip', 'engine', 'no engine given to probe');
  } else {
    try {
      const stats = await engine.stats();
      add('ok', 'engine', `${stats.version || 'version unknown'} at ${engine.baseUrl ?? ''}`);
      if (stats.vramTotal > 0) {
        const message = `${gib(stats.vramTotal)} GiB total, ${gib(stats.vramFree)} GiB free`;
        const wants = Number(loaded?.expect?.vramGb ?? 0);
        // The budget is the smaller of the two numbers. A driver turns the sysmem fallback on when
        // free memory runs out and not when the total does, so a profile that fits on the card and
        // not in what is left of it streams too - same card, ten times the time. An engine that
        // reports no free figure is compared with its total, because `0 free` is a full card only
        // when the number is real.
        const budget = stats.vramFree > 0 ? stats.vramFree : stats.vramTotal;
        if (wants > 0 && wants > budget / GIB) {
          add('warn', 'vram', `${message} - ${loaded.name} expects about ${wants} GiB, so part of it will stream from system RAM`);
        } else {
          add('ok', 'vram', message);
        }
      } else {
        add('skip', 'vram', 'the engine reported no device memory');
      }
    } catch (error) {
      add('FAIL', 'engine', error.message);
    }
  }

  const ollamaUrl = settings.ollama?.url ?? '';
  if (!live) add('skip', 'ollama', 'not probed (pass --live)');
  else if (ollamaUrl === '') add('skip', 'ollama', 'no ollama.url in calotype.json');
  else {
    // The probe keeps a 1.5 s deadline of its own: the client's default is a generation's, and a
    // check that waits two minutes on an absent sidecar is a check nobody runs. Every failure - a
    // 500 as much as a closed port - is a warning here, because the sidecar is optional and only a
    // verb the operator asked for treats it as required (invariant 6).
    const ollama = createOllama({ baseUrl: ollamaUrl, fetch, timeoutMs: 1500 });
    try {
      add('ok', 'ollama', `${await ollama.version()} at ${ollamaUrl}`);
      // The version proves the sidecar answers; it says nothing about the two models `expand` and
      // `critic` will ask for, and that is the question the operator's next command puts to it.
      add(...(await modelsCheck(ollama, settings.ollama ?? {})));
    } catch {
      add('warn', 'ollama', `not reachable at ${ollamaUrl} - optional, used for prompt expansion and review`);
    }
  }

  try {
    const space = statfsSync(root);
    const free = space.bavail * space.bsize;
    if (free / GIB < 5) add('warn', 'disk', `${gib(free)} GiB free under the project, and a large edition fills that`);
    else add('ok', 'disk', `${gib(free)} GiB free`);
  } catch (error) {
    add('skip', 'disk', `cannot read free space: ${error.message}`);
  }

  const fails = checks.filter((check) => check.level === 'FAIL');
  const warns = checks.filter((check) => check.level === 'warn');
  const skips = checks.filter((check) => check.level === 'skip');
  const code = fails.length === 0 ? 0 : fails.some((check) => check.scope === 'plan') ? 3 : 2;
  const lines = format(checks);
  lines.push('');
  lines.push(
    `summary  ${checks.length - fails.length - warns.length - skips.length} ok, ${warns.length} warn, ` +
      `${fails.length} FAIL, ${skips.length} skip`,
  );
  return { code, checks, lines, profile: loaded };
}
