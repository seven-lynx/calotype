// `run` is the verb that spends the card: it prices the edition the way `plan` does, then submits
// one step at a time and writes each image as it lands. Nothing is re-derived here - the seed, the
// file name and the prompt come from `plan`'s own step list, because a run that computed its own
// seed would agree with the plan until the first time one of them changed.
//
// The log is the record and the images are the artefact, in that order: an event is appended before
// the engine is asked, and `step.done` only after the bytes are on disk. A kill between the two
// leaves a step the fold calls underway, which `resume` renders again; it cannot leave an image the
// log never mentions, because the image is written before the event that claims it.
//
// Two files are written before the first image: `run.json` and `events.jsonl`. The manifest carries
// the inputs a person cannot reconstruct later - the template's and the grid's hashes, the profile's
// hash and licence, the graph's bytes, the engine's version, the weight files - and it is written
// again after the loop with the counts the fold reports. The second write exists because a counter
// in this file would be a second opinion about how many images landed; the fold is the first.
//
// Nothing here opens a socket: the engine and `/view` arrive through the injected `engine` and
// `fetch`, and the clock is injected too, so a two-minute poll loop and a thirty-minute deadline
// cost a test nothing.
//
// A stop is a boundary and not a kill (D3): a SIGINT, a `.pause` file in the run's own directory, or
// `--max-minutes` running out are read between two images, so the image in flight is written with its
// event and the log ends on a `run.pause` or a `run.abort` that this loop wrote. A paused run exits 0
// and is a `resume`; a stopped one - aborted, or out of budget - exits 4, and its log is a `resume`
// too: the difference is whether the operator meant it, not whether the edition is finished.

import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import path from 'node:path';

import { realClock } from './clock.js';
import { readConfig } from './config.js';
import { ABORT, BUDGET, PAUSE, clearSentinel, createControl, stopLine } from './control.js';
import { EngineError } from './engine/comfyui.js';
import { EnvironmentError, PlanError } from './errors.js';
import { writeAtomic } from './fsx.js';
import { graph, graphFor } from './graph.js';
import { localIso, openJournal, readEvents } from './journal.js';
import { EVENTS_FILE, GRAPHS_DIR, PAUSE_FILE, PROFILES_DIR, RUNS_DIR, RUN_JSON, eventsPath, pausePath, runDir, runJsonPath, runStamp, runsDir } from './paths.js';
import { plan } from './plan.js';
import { renderSubset } from './profiles.js';
import { warningLines } from './prompt.js';
import { fetchView, sha256, writeShot } from './shots.js';
import { emptyState, fold } from './state.js';
import { chooseStamp, status } from './status.js';

/** The `version` `run.json` carries (D6). Bumped only when a field's meaning changes. */
export const RUN_JSON_VERSION = 1;

/**
 * The version of this build, read from the manifest beside the source the way `cli.js` reads it.
 * `cli.js` exports the same number, but it imports this module, so reaching back for it would make
 * the two files import each other to say one string.
 */
const TOOL = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/** How often the history is asked, and how long one step may take before the wait is a failure. */
export const POLL_MS = 500;
export const WAIT_MS = 30 * 60 * 1000;

/** A weight file is hashed in megabyte pieces: a 4 GB checkpoint is not one `readFileSync`. */
const CHUNK = 1024 ** 2;

/**
 * `--limit N` renders a prefix of the edition. It arrives as a string because a flag is text, and it
 * is read here as a whole number rather than trusted: a limit of zero is an edition of nothing that
 * would exit 0, which is the empty pass this project keeps refusing to print.
 */
function limitOf(raw, total, lines) {
  const text = String(raw ?? '').trim();
  if (text === '') return total;
  const count = /^\d+$/.test(text) ? Number(text) : 0;
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new PlanError(
      `--limit is ${JSON.stringify(raw)}, and a limit renders a prefix of the edition - a whole number from 1 up, or no flag at all`,
    );
  }
  if (count > total) {
    lines.push(`warn  --limit ${count} is more steps than the edition holds (${total}) - rendering all of it`);
    return total;
  }
  return count;
}

/**
 * `--max-minutes N` stops the edition at the first image boundary past N minutes. It is read here
 * rather than trusted, the way `--limit` is: a budget of zero renders one image and calls it a stop,
 * and a budget that is not a number is a run that never ends. Whole minutes, one up - the same shape
 * a count has, because a fraction of a minute is a `--limit` of one and a stopwatch.
 */
function budgetOf(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return null;
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) < 1) {
    throw new PlanError(
      `--max-minutes is ${JSON.stringify(raw)}, and a budget is a whole number of minutes from 1 up - or no flag at all`,
    );
  }
  const minutes = Number(text);
  return { minutes, limitMs: minutes * 60 * 1000 };
}

/**
 * `--skip 2,4` records those steps as a decision instead of rendering them. It arrives as text and is
 * read here rather than trusted, the way `--limit` is: a skip is an ordinal the fold can name, so one
 * outside the edition is a decision about a step the edition has not got. A comma list and not a
 * repeated flag, because `parseArgs` keeps the last writing of one.
 */
function skipOf(raw, total) {
  const text = String(raw ?? '').trim();
  if (text === '') return [];
  const steps = new Set();
  for (const part of text.split(',')) {
    const name = part.trim();
    if (!/^\d+$/.test(name) || !Number.isSafeInteger(Number(name)) || Number(name) < 1) {
      throw new PlanError(
        `--skip is ${JSON.stringify(raw)}, and a skip names ordinals - whole numbers from 1 up, separated by commas, or no flag at all`,
      );
    }
    const step = Number(name);
    if (step > total) {
      throw new PlanError(
        `--skip ${text} names step ${step}, and ${total} steps is the whole edition - a skip is a decision the log reads back, so it has to name one of them`,
      );
    }
    steps.add(step);
  }
  return [...steps].sort((left, right) => left - right);
}

/** A file's sha256, in pieces, because the weights are gigabytes and the manifest is not. */
function digestOf(file) {
  const hash = createHash('sha256');
  const fd = openSync(file, 'r');
  try {
    const chunk = Buffer.allocUnsafe(CHUNK);
    let read = readSync(fd, chunk, 0, chunk.length, null);
    while (read > 0) {
      hash.update(chunk.subarray(0, read));
      read = readSync(fd, chunk, 0, chunk.length, null);
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/**
 * The weight files the profile names, resolved under `engine.home` the way `doctor` resolves them.
 * A file that is not there is recorded with nulls: the manifest's job is to say what this run read,
 * and a hash invented for a file nobody opened is worse than the gap it fills.
 *
 * An empty `engine.home` is recorded the same way and reported by nobody: `doctor` already says
 * `skip weights - engine.home is empty`, and that is the verb whose answer it is. A home that is set
 * and a file that is missing is this run's to warn about, because the path it was given is wrong.
 */
function weightsOf(profile, home) {
  const files = Array.isArray(profile.files) ? profile.files : [];
  const lines = [];
  if (files.length === 0) return { weights: [], lines };
  if (home === '') {
    return { weights: files.map((file) => ({ file, sha256: null, bytes: null })), lines };
  }
  const weights = files.map((file) => {
    const full = path.join(home, ...String(file).split('/'));
    let size;
    try {
      size = statSync(full).size;
    } catch {
      lines.push(`warn  weight ${file} is not under engine.home, so run.json records it without a hash`);
      return { file, sha256: null, bytes: null };
    }
    return { file, sha256: digestOf(full), bytes: size };
  });
  return { weights, lines };
}

/**
 * Every key the profile says a render reads that the graph declares nowhere. On the shipped flux2
 * chain that is `scheduler`: `Flux2Scheduler` derives its sigmas from `steps`, `width` and `height`,
 * so a profile's `scheduler: simple` moves the seed and changes no node. It is a warning and not a
 * `RENDER_KEYS` change, because the profile is not wrong about itself - the graph is the file that
 * cannot read the key, and the operator is standing next to it.
 */
function inertKeys(loaded, profile) {
  const declared = new Set(Object.keys(loaded.declare));
  return Object.keys(renderSubset(profile)).filter((key) => !declared.has(key));
}

/**
 * The same warning, as the lines a verb prints before its first image. `resume` prints it too,
 * because it renders the same graph: two verbs warning differently about one file would be two
 * opinions about what a key does, and the operator would have to pick one.
 */
function inertWarnings(loaded, profile, graphWhere) {
  return inertKeys(loaded, profile).map(
    (key) =>
      `warn  ${profile.name}.${key} is ${JSON.stringify(profile[key])}, and ${graphWhere} declares no ${key} - ` +
      'the key moves the seed and nothing else, so two values of it render one graph',
  );
}

/**
 * The values one graph is filled with: every placeholder the file declares, and nothing else. The
 * pool is the profile plus this step's prompt and seed; a declared key the pool cannot answer is
 * left out on purpose, so `graph()` names it - `has no negative, and the graph reads it at
 * negative.text` is a better sentence than one this file would have to write a second time.
 */
function valuesFor({ loaded, step, edition, profile }) {
  const pool = {
    ...profile,
    prompt: step.prompt,
    negative: String(edition.template.meta?.negative ?? ''),
    seed: step.seed,
  };
  const values = {};
  for (const key of Object.keys(loaded.declare)) {
    if (pool[key] !== undefined) values[key] = pool[key];
  }
  return values;
}

/**
 * The entry the engine has once a step is over. `pending` and a missing entry are both "ask again":
 * the first is a prompt that exists and has produced nothing, the second is a prompt the engine has
 * not registered yet. The deadline is the caller's, and a step that outlives it is the environment's
 * failure and not a quietly abandoned image.
 */
async function waitFor({ engine, promptId, clock, pollMs, waitMs, step }) {
  const started = clock.now();
  for (;;) {
    const entry = await engine.history(promptId);
    if (entry !== null && entry.state !== 'pending') return entry;
    const waited = clock.now() - started;
    if (waited >= waitMs) {
      throw new EngineError(
        `step ${step}: the engine did not finish within ${Math.round(waitMs / 1000)} s (prompt ${promptId})` +
          ' - the steps the log calls done stay done, and the rest is a `resume`',
        { code: 'timeout' },
      );
    }
    await clock.sleep(pollMs);
  }
}

/**
 * The file `/view` is asked for: the first image any output node reported. Which node it is belongs
 * to the graph, not to this file - `SaveImage` writes one image per prompt today, and a graph that
 * writes two is still one step of the edition, so the first is taken and the sidecar says which.
 */
function imageRefOf(entry, step) {
  for (const output of Object.values(entry.outputs ?? {})) {
    const first = Array.isArray(output?.images) ? output.images[0] : undefined;
    if (first !== undefined && typeof first.filename === 'string' && first.filename !== '') return first;
  }
  throw new EngineError(
    `step ${step}: the engine finished (${entry.state}) and reported no image to fetch - the graph's SaveImage node is the place to look`,
    { code: 'graph' },
  );
}

/** Why a step failed, in the words the status table prints: the engine's own cause when it has one. */
function reasonOf(entry) {
  const error = entry.error ?? {};
  const type = String(error.type ?? '');
  const message = String(error.message ?? '');
  if (message === '' && type === '') return `the engine reported ${entry.state} and no cause`;
  if (type === '') return message;
  return `${type}: ${message}`;
}

/**
 * The line an image prints as it lands: the step's own number, the word its own event carries, and
 * the `ms` that event recorded - formatted, never read from the clock a second time, so the screen
 * and `events.jsonl` cannot disagree about one step. Four digits is the width the report's table
 * gives a step, so the ordinal here and the row under it are the same number.
 */
function stepLine({ ok, ms }, step) {
  const at = String(step).padStart(4, '0');
  return `step  ${at}  ${ok ? 'done' : 'fail'}  ${(ms / 1000).toFixed(1)} s`;
}

/**
 * One step: start, submit, wait, write, done. The events bracket the work rather than describe it,
 * which is what lets a kill be read: a `step.start` with no answer is a step the log says was
 * underway, and `resume` renders it again.
 *
 * A step the engine finished and refused is one image fewer and the edition goes on - that is what
 * the counts are for. A plan error or an environment error stops the run instead: the project would
 * fail every remaining step the same way, and a run directory full of identical failures is not a
 * report anyone can act on.
 *
 * It answers with what the caller prints: whether its own event says done or fail, and the `ms` that
 * event recorded - one reading of the clock, shared by the journal and the screen.
 */
async function renderStep(context, step) {
  const { journal, engine, clock } = context;
  const started = clock.now();
  journal.append({ type: 'step.start', step: step.step, seed: step.seed });
  try {
    const filled = graph(context.loaded, valuesFor({ ...context, step }), `${context.graphWhere} for step ${step.step}`);
    const { promptId } = await engine.submit(filled);
    journal.append({ type: 'step.submit', step: step.step, seed: step.seed });

    const entry = await waitFor({ ...context, promptId, step: step.step });
    if (entry.state === 'failed' || entry.state === 'cancelled') {
      const failed = clock.now() - started;
      journal.append({
        type: 'step.fail',
        step: step.step,
        seed: step.seed,
        ms: failed,
        error: reasonOf(entry),
      });
      return { ok: false, ms: failed };
    }

    const ref = imageRefOf(entry, step.step);
    const view = await fetchView({ baseUrl: context.baseUrl, fetch: context.fetch, ref });
    const shot = writeShot({
      root: context.root,
      stamp: context.stamp,
      name: step.name,
      bytes: view.bytes,
      record: {
        ...context.shared,
        name: step.rowName,
        step: step.step,
        seed: step.seed,
        prompt: step.prompt,
        vars: step.vars,
      },
    });

    const rendered = clock.now() - started;
    journal.append({
      type: 'step.done',
      step: step.step,
      seed: step.seed,
      ms: rendered,
      image: step.file,
      sha256: shot.sha256,
    });
    return { ok: true, ms: rendered };
  } catch (error) {
    const stopped = clock.now() - started;
    journal.append({
      type: 'step.fail',
      step: step.step,
      seed: step.seed,
      ms: stopped,
      error: error.message,
    });
    if (error instanceof PlanError || error instanceof EnvironmentError) throw error;
    return { ok: false, ms: stopped };
  }
}

/**
 * What one render of this edition needs, built once from the manifest that recorded it: `run` passes
 * the manifest it just wrote and `resume` the one it read, so a step filled by either is the same
 * step. `baseUrl` is the engine's own address and not the manifest's, because `/prompt` and `/view`
 * have to be one host: a resumed run that fetched its bytes from where the first run's engine used
 * to be would be reading another machine's output directory (D8).
 */
function contextFor({ root, stamp, manifest, edition, profile, loaded, clock, engine, fetch, journal, pollMs, waitMs }) {
  return {
    root,
    stamp,
    loaded,
    edition,
    profile,
    clock,
    engine,
    fetch,
    journal,
    pollMs,
    waitMs,
    graphWhere: manifest.graph.file,
    baseUrl: String(engine.baseUrl ?? manifest.engine?.url ?? ''),
    // What every sidecar of the edition says about the edition: the four files a render read, minus
    // the one per step.
    shared: {
      negative: String(edition.template.meta?.negative ?? ''),
      template: manifest.template,
      profile: profile.name,
      profileHash: profile.hash,
      graph: manifest.graph,
      width: profile.width,
      height: profile.height,
    },
  };
}

/**
 * The manifest again, from the log. `counts` is the fold's answer and not a counter's, and `endedAt`
 * is written only for a run the log says ended: a run that stopped on a failure has no end time,
 * because it has not ended - a `resume` does that.
 */
function finish({ root, stamp, manifest, clock }) {
  const where = `${RUNS_DIR}/${stamp}/${EVENTS_FILE}`;
  const read = readEvents(eventsPath(root, stamp), { where });
  const state = fold(read.events, emptyState(read.warnings));
  const counts = {
    planned: state.counts.planned,
    done: state.counts.done,
    failed: state.counts.failed,
    skipped: state.counts.skipped,
  };
  const endedAt = state.run.closed ? state.run.endedAt || localIso(clock.now()) : null;
  const updated = { ...manifest, endedAt, counts };
  const file = writeAtomic(runJsonPath(root, stamp), `${JSON.stringify(updated, null, 2)}\n`);
  return { counts, endedAt, manifest: updated, file, report: status({ root, run: stamp }) };
}

/**
 * `{ code, lines, stamp, manifest, state }`, shaped like `init`, `doctor`, `plan` and `status`, so
 * `main` prints it and returns the code without knowing which verb it ran.
 *
 * The lines are the load warnings, then the report `status` makes of this run's own log: a run's
 * summary and a later `calotype status` are one implementation, because two of them would disagree
 * the first time an event was added to one. The code is 0 when the fold counted no failure and 1
 * when it did - an edition with a hole in it is a check that found something.
 */
export async function run(options = {}) {
  const {
    root = process.cwd(),
    config = null,
    engine = null,
    fetch = globalThis.fetch,
    clock = realClock(),
    template = '',
    vars = '',
    limit = '',
    maxMinutes = '',
    skip = '',
    pollMs = POLL_MS,
    waitMs = WAIT_MS,
    signals = process,
    say = null,
  } = options;

  // A run without an engine is a bug in the caller and not a project error: there is no file the
  // operator could edit, so it exits 1 with this sentence rather than blaming `calotype.json`.
  if (engine === null || typeof engine.submit !== 'function' || typeof engine.history !== 'function') {
    throw new Error('a run needs an engine with submit and history: run({ engine })');
  }

  const settings = config ?? readConfig(root);
  const edition = plan({ root, config: settings, template, vars });
  const profile = edition.profile;
  const loaded = graphFor(root, profile);
  const graphWhere = `${GRAPHS_DIR}/${loaded.family}.json`;
  const hashes = {
    template: sha256(readFileSync(edition.template.file)),
    vars: sha256(readFileSync(edition.grid.file)),
    // The file's own bytes, not the parsed object: a graph whose node values changed is a different
    // render input, and this is the number `resume` compares to know it is not the same edition.
    graph: sha256(readFileSync(loaded.file, 'utf8')),
  };

  const lines = [];
  // The template's findings first, then the graph's: both are warnings about files this run is about
  // to read, and `plan` prints the same lines, so whoever read the plan reads nothing new here.
  lines.push(...warningLines(edition.warnings));
  lines.push(...inertWarnings(loaded, profile, graphWhere));

  const total = edition.steps.length;
  const prefix = limitOf(limit, total, lines);
  // Priced before the engine is asked, like the limit: a budget that is not a number is a question
  // about the command line, and a run that called `/system_stats` first would have reported on a
  // machine as well as on the flag.
  const budget = budgetOf(maxMinutes);

  // A skip is read with the other two, and for the same reason: an ordinal the edition has not got
  // is a question about the command line, and a run that asked the engine first would have reported
  // on a machine as well as on the flag. What is left is what the loop renders, and it has to hold
  // something - `--limit 0` is refused for the same reason, and a skip that swallowed the prefix
  // would be that empty pass arriving through another flag.
  const skipped = skipOf(skip, total);
  const renderable = edition.steps.slice(0, prefix).filter((step) => !skipped.includes(step.step));
  if (renderable.length === 0) {
    throw new PlanError(
      `--skip ${String(skip).trim()} leaves 0 of ${prefix} steps to render - a run that renders nothing is the empty pass this project does not print, and a resume of it would have nothing to finish either`,
    );
  }

  // The engine is read before anything lands on disk: a run that cannot ask `/system_stats` has no
  // version to record and no card to render on, so it leaves no directory to explain away later.
  const stats = await engine.stats();

  const stamp = runStamp(new Date(clock.now()));
  mkdirSync(runsDir(root), { recursive: true });
  try {
    // Not `recursive`: a stamp that already exists is the answer, and it is a plan error rather than
    // a run that quietly writes its images into another run's directory.
    mkdirSync(runDir(root, stamp));
  } catch (error) {
    if (error?.code === 'EEXIST') {
      throw new PlanError(
        `runs/${stamp} already holds a run - a stamp is the millisecond a run started, so this is a clock that stood still`,
      );
    }
    throw new EnvironmentError(`runs/${stamp} cannot be created: ${error.message}`);
  }

  const weights = weightsOf(profile, settings.engine?.home ?? '');
  lines.push(...weights.lines);

  // Everything this run says before its first image - the template's and the graph's findings, a
  // `--limit` past the edition, the weights - goes out here, in the order it was collected, and only
  // when there is a screen to say it to. A caller that handed in no `say` gets those lines back in
  // `lines`, which is what every `run()` before this step did and what `main` then prints.
  let spoke = false;
  if (say !== null && lines.length > 0) {
    for (const line of lines.splice(0)) say(line);
    say('');
    spoke = true;
  }

  const manifest = {
    version: RUN_JSON_VERSION,
    tool: TOOL,
    stamp,
    startedAt: localIso(clock.now()),
    endedAt: null,
    template: { file: edition.template.where, sha256: hashes.template },
    vars: { file: edition.grid.where, sha256: hashes.vars, steps: total },
    profile: { name: profile.name, hash: profile.hash, license: profile.license },
    graph: { file: graphWhere, sha256: hashes.graph },
    engine: { url: String(engine.baseUrl ?? settings.engine?.url ?? ''), version: String(stats?.version ?? '') },
    weights: weights.weights,
    // The edition's size, not this run's share of it: a `--limit` renders a prefix, and the steps it
    // left alone are pending for a `resume`, not missing from the run.
    counts: { planned: total, done: 0, failed: 0, skipped: 0 },
  };
  const manifestFile = writeAtomic(runJsonPath(root, stamp), `${JSON.stringify(manifest, null, 2)}\n`);

  const journal = openJournal({ file: eventsPath(root, stamp), clock });
  const context = contextFor({
    root,
    stamp,
    manifest,
    edition,
    profile,
    loaded,
    clock,
    engine,
    fetch,
    journal,
    pollMs,
    waitMs,
  });

  // The listener outlives no run: it is installed here, where the directory it watches exists, and
  // removed in the `finally` below, so a process that rendered once still dies on Ctrl-C afterwards.
  // The budget starts at this instant, which is the one the log's `run.start` is appended on: a
  // budget measured from a later line would hand the first image time the operator did not give it.
  const control = createControl({
    signals,
    sentinel: pausePath(root, stamp),
    budget: budget === null ? null : { ...budget, startedAt: clock.now() },
  });

  let failure = null;
  let stopped = null;
  try {
    journal.append({ type: 'run.start', stamp, planned: total });
    // Before the loop and in step order, because the log is read back as a sequence: a skip written
    // after the render would read as a decision made after the fact.
    for (const step of skipped) journal.append({ type: 'step.skip', step });
    for (const [index, step] of renderable.entries()) {
      const outcome = await renderStep(context, step);
      // The line belongs to the image that just landed, and it is said here rather than inside
      // `renderStep` because that function has no screen: `resume` runs it too, and it says the same
      // line, at the same point, through the same helper (19/02).
      if (say !== null) {
        say(stepLine(outcome, step.step));
        spoke = true;
      }
      // Between two images and never inside one: a pause that abandoned the image in flight would
      // leave a `step.start` with no answer, which is the shape of a kill and not of a stop.
      //
      // There is no boundary after the last image - the prefix asked for is rendered, whatever the
      // finger was doing - so a stop arriving there is discarded and the `run.end` below closes the
      // log (18/01). A `run.pause` there would name a `resume` that can only be the exit-3 empty pass.
      const landed = index + 1;
      const stop = landed === renderable.length ? null : control.pending(clock.now());
      if (stop !== null) {
        // `after` is the ordinal the log names; the line counts images, so it gets `landed` as well -
        // a step this run skipped is not one of them.
        stopped = { ...stop, after: step.step, landed };
        break;
      }
    }
    // A stopped run has not ended: the log says paused or aborted, and `run.json` keeps its null
    // `endedAt` until a `resume` writes the `run.end` this loop did not.
    if (stopped === null) {
      journal.append({ type: 'run.end' });
    } else {
      // A budget stop is a `run.pause` with its reason and its size on the line, and not a
      // `run.abort`: the log it leaves is one a `resume` finishes, and the fold clears a pause when
      // it does. What tells a script it was not a clean finish is the exit code, which is 4 for both.
      journal.append({
        type: stopped.stop === ABORT ? 'run.abort' : 'run.pause',
        reason: stopped.reason,
        after: stopped.after,
        ...(stopped.stop === BUDGET ? { minutes: stopped.minutes } : {}),
      });
    }
  } catch (error) {
    failure = error;
  } finally {
    control.dispose();
    journal.close();
  }

  // The manifest is rewritten even for a run that failed, because the counts it carries are the
  // log's. A manifest that could not be written is only reported when nothing worse is in flight:
  // the render's own failure is the sentence the operator needs.
  let finished = null;
  try {
    finished = finish({ root, stamp, manifest, clock });
  } catch (error) {
    if (failure === null) throw error;
  }
  if (failure !== null) throw failure;

  if (stopped !== null) lines.push(stopLine({ ...stopped, after: stopped.landed }, renderable.length));
  // A blank line above the report either way: after the warnings this verb collected, or after the
  // step lines it has already said - the report is a block, and `run` and `calotype status` are one
  // implementation of it.
  if (lines.length > 0 || spoke) lines.push('');
  lines.push(...finished.report.lines);

  return {
    // 4 is a budget stop and an abort is one: the edition is whole on disk and unfinished in the log.
    // A pause is neither, so it keeps the code the counts earn - 0 unless a step failed, and the fold
    // already says a failed step outranks a paused run.
    code: stopped !== null && stopped.stop !== PAUSE ? 4 : finished.counts.failed === 0 ? 0 : 1,
    lines,
    stamp,
    manifestFile,
    manifest: finished.manifest,
    state: finished.report.state,
  };
}

/** The stem `plan`'s flags take, out of the `templates/NAME.md` a manifest recorded. */
function stemOfFile(where, ext) {
  const name = String(where ?? '').split('/').pop() ?? '';
  return name.toLowerCase().endsWith(ext) ? name.slice(0, -ext.length) : name;
}

/** Twelve hex digits: enough to see that a hash moved, and the file beside it holds all sixty-four. */
function short(hash) {
  return typeof hash === 'string' && hash !== '' ? hash.slice(0, 12) : 'nothing recorded';
}

/**
 * The manifest a run wrote before its first image, read back. A missing one is a plan error for the
 * reason a missing log is one (06/03): a run writes both before it renders, so a directory without
 * them is not a run. A file that is not a manifest this build understands is the operator's problem
 * only because there is nothing else it can be - a run.json nobody can read names no edition.
 */
function readManifest(root, stamp) {
  const where = `${RUNS_DIR}/${stamp}/${RUN_JSON}`;
  let text;
  try {
    text = readFileSync(runJsonPath(root, stamp), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new PlanError(
        `${where} is missing - a run writes its manifest before its first image, so a directory without one is not a run`,
      );
    }
    throw new EnvironmentError(`${where} cannot be read: ${error.message}`);
  }

  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw new PlanError(`${where} is not JSON - whatever wrote over it took the edition it named with it`);
  }
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new PlanError(`${where} is not a manifest - it holds ${JSON.stringify(manifest)}`);
  }
  if (manifest.version !== RUN_JSON_VERSION) {
    throw new PlanError(
      `${where} is v ${JSON.stringify(manifest.version)}, and this build knows v ${RUN_JSON_VERSION} - a manifest from another build is not an edition this one can finish`,
    );
  }

  // The three files a resume re-reads, and the manifest is the only place they are named: the verb
  // takes no `--template`, `--vars` or graph flag, because the edition to finish is the one the log
  // began and a flag would be a request for a different one.
  for (const key of ['template', 'vars', 'graph']) {
    const input = manifest[key];
    if (input === null || typeof input !== 'object' || typeof input.file !== 'string' || input.file === '') {
      throw new PlanError(
        `${where} names no ${key} - a run records its inputs before its first image, so a manifest without one cannot say which edition to finish`,
      );
    }
  }
  return manifest;
}

/**
 * The edition a manifest recorded, or a plan error naming what moved. The four inputs are compared
 * as `run.json` recorded them: a template's and a grid's sha256, the profile's render `hash`, and the
 * graph's bytes. A graph whose node values changed is a different render input the seed cannot see
 * (07/03); a template or a grid edited in between is a different edition outright. Either way the
 * answer is a new run under a new stamp (D2), because the alternative is an image whose sidecar says
 * a seed that no longer describes what was submitted.
 *
 * The profile is compared by `hash`, which is its render subset, so a `note` edited in between is
 * prose and not a drift (D1) - the same rule that keeps a comment from reseeding an edition. The
 * weights, the engine's version and the hour are the machine's business and are not compared (D8).
 */
function checkEdition({ manifest, edition, profile, hashes, stamp, state }) {
  const where = `${RUNS_DIR}/${stamp}/${RUN_JSON}`;
  const inputs = [
    { file: edition.template.where, key: 'sha256', was: manifest.template.sha256, now: hashes.template },
    { file: edition.grid.where, key: 'sha256', was: manifest.vars.sha256, now: hashes.vars },
    { file: `${PROFILES_DIR}/${profile.name}.json`, key: 'hash', was: manifest.profile?.hash, now: profile.hash },
    { file: manifest.graph.file, key: 'sha256', was: manifest.graph.sha256, now: hashes.graph },
  ];
  for (const input of inputs) {
    if (input.was === input.now) continue;
    throw new PlanError(
      `${input.file} changed since ${where} was written (${input.key} ${short(input.was)} -> ${short(input.now)}) - ` +
        'a resume finishes the edition the log began, so an edited input is a new run',
    );
  }
  if (state.counts.planned !== edition.steps.length) {
    throw new PlanError(
      `${where} plans ${state.counts.planned} steps and ${edition.template.where} x ${edition.grid.where} holds ${edition.steps.length} - ` +
        'the log and the edition disagree, and a resume does not guess which of them to render',
    );
  }
}

/**
 * `resume` finishes the edition a run began. It reads the fold and renders exactly the steps the log
 * does not call done - not what is on disk, and not a prefix: an image is written before the event
 * that claims it, so a step the log calls done has a PNG beside it, and a kill can leave at worst a
 * step the fold calls underway.
 *
 * It is not a second `run`. The log is the plan, `run.json` is the inputs, and nothing this verb
 * chooses may move either: `plan` is re-run from the two files the manifest names, and the four
 * hashes it comes back with have to be the four the manifest recorded. That is what keeps the seeds
 * - a resumed step is rendered at the seed its sidecar will say, not at a second draw that happens
 * to look the same today.
 *
 * The order is deliberate: every refusal happens before the engine is asked anything, and the engine
 * is asked before `run.resume` is appended, so a resume that cannot happen leaves the log exactly as
 * the run left it.
 *
 * A stop is a boundary here too (D3), because the edition this verb finishes is one a signal can still
 * interrupt: a SIGINT or a `.pause` file is read between two of the steps left, the image in flight
 * lands with its bytes and its event, and the log ends on a `run.pause` or a `run.abort` that the next
 * `resume` finishes. The codes are `run`'s (it is one rule and not two): a pause is 0, an abort is 4.
 *
 * What it says while it renders is `run`'s too, and for the same reason the codes are: the line per image
 * is `stepLine`'s reading of `renderStep`'s answer, so a resumed edition that printed nothing per image
 * was one implementation of the line with a second verb that never reached it (19/02).
 */
export async function resume(options = {}) {
  const {
    root = process.cwd(),
    config = null,
    engine = null,
    fetch = globalThis.fetch,
    clock = realClock(),
    run: given = '',
    pollMs = POLL_MS,
    waitMs = WAIT_MS,
    signals = process,
    say = null,
  } = options;

  if (engine === null || typeof engine.submit !== 'function' || typeof engine.history !== 'function') {
    throw new Error('a resume needs an engine with submit and history: resume({ engine })');
  }

  const settings = config ?? readConfig(root);
  const stamp = chooseStamp(root, given, 'resume has nothing to finish');
  const where = `${RUNS_DIR}/${stamp}/${EVENTS_FILE}`;

  const read = readEvents(eventsPath(root, stamp), { where });
  const state = fold(read.events, emptyState(read.warnings));
  const manifest = readManifest(root, stamp);

  const edition = plan({
    root,
    config: settings,
    template: stemOfFile(manifest.template.file, '.md'),
    vars: stemOfFile(manifest.vars.file, '.csv'),
  });
  const profile = edition.profile;
  const loaded = graphFor(root, profile);
  const hashes = {
    template: sha256(readFileSync(edition.template.file)),
    vars: sha256(readFileSync(edition.grid.file)),
    graph: sha256(readFileSync(loaded.file, 'utf8')),
  };
  checkEdition({ manifest, edition, profile, hashes, stamp, state });

  // A step the log calls skipped is a decision and not a hole: re-rendering it would be this verb
  // overriding a record it was given.
  const remaining = edition.steps.filter((step) => {
    const status = state.steps[step.step]?.status;
    return status !== 'done' && status !== 'skipped';
  });
  if (remaining.length === 0) {
    throw new PlanError(
      `${where} calls ${state.counts.done} of ${state.counts.planned} steps done and ${state.counts.skipped} skipped - ` +
        'there is nothing to resume, and a verb that rendered nothing is the empty pass this project does not print',
    );
  }

  const lines = [];
  lines.push(...inertWarnings(loaded, profile, manifest.graph.file));

  // The question `run` asks before its first image, asked before this verb changes anything: a resume
  // on a machine with no engine stops at exit 2 with the log untouched. The answer is also the one
  // sentence the manifest cannot supply - the version is recorded once, and a run finished on another
  // engine keeps the seeds and not the pixels (D8).
  const stats = await engine.stats();
  const version = String(stats?.version ?? '');
  const recorded = String(manifest.engine?.version ?? '');
  if (recorded !== '' && version !== '' && version !== recorded) {
    lines.push(
      `warn  the engine is ${version} and runs/${stamp}/${RUN_JSON} says ${recorded} - ` +
        'the seeds are held and the pixels are not (D8)',
    );
  }

  // `run`'s drain, because it is one rule: the graph's findings and the engine's version go out in the
  // order they were collected, above the first image, and only when there is a screen to say them to.
  // A caller that handed in no `say` keeps them in `lines`, which is the answer this verb gave before
  // it had a screen at all.
  let spoke = false;
  if (say !== null && lines.length > 0) {
    for (const line of lines.splice(0)) say(line);
    say('');
    spoke = true;
  }

  // `seq` continues the log instead of starting a second one, and a torn last line is terminated
  // before the first append: both are the journal's, because both are about this one file.
  const journal = openJournal({ file: eventsPath(root, stamp), clock, seq: state.nextSeq });
  const context = contextFor({
    root,
    stamp,
    manifest,
    edition,
    profile,
    loaded,
    clock,
    engine,
    fetch,
    journal,
    pollMs,
    waitMs,
  });

  // The listener outlives no resume, and it is the control `run` builds and nothing else: without it a
  // signal kills this process mid-image and leaves a `step.start` with no answer. No budget, because
  // `resume` reads no `--max-minutes` (`src/args.js`): the clock that stopped the run is not a second
  // wish the verb that finishes it is allowed to make.
  const control = createControl({ signals, sentinel: pausePath(root, stamp) });

  let failure = null;
  let stopped = null;
  try {
    // D3's file is the stop this verb answers, so it is read and removed here: a `.pause` left on
    // disk would stop the resume at its first boundary and no run would ever get past image one.
    clearSentinel(pausePath(root, stamp), { where: `${RUNS_DIR}/${stamp}/${PAUSE_FILE}` });
    journal.append({ type: 'run.resume', stamp, remaining: remaining.length });
    for (const [index, step] of remaining.entries()) {
      const outcome = await renderStep(context, step);
      // The step's ordinal and not this verb's count of images: the line names a file on disk, and the
      // report under it writes the same four digits (the `stop` line below counts what this resume did).
      if (say !== null) {
        say(stepLine(outcome, step.step));
        spoke = true;
      }
      // Between two images and never inside one, `run`'s own boundary: the image in flight lands, and
      // what the log ends on is a stop this verb wrote. `after` counts the images this resume rendered
      // rather than the edition's ordinal, so the log and the `stop` line carry one number.
      //
      // The last remaining image is the one boundary that is not a stop: the edition is whole again
      // whatever the finger was doing, so a stop there is discarded and the `run.end` below closes
      // the log (18/01) - a `run.pause` would name a `resume` that can only be the empty pass.
      const rendered = index + 1;
      const stop = rendered === remaining.length ? null : control.pending(clock.now());
      if (stop !== null) {
        stopped = { ...stop, after: rendered };
        break;
      }
    }
    // The edition is whole again, so the log says it ended: a run that stopped on a failure had no
    // end time, and a report that kept saying `running` after this verb finished it would be wrong.
    // A stopped resume has not ended - its log is one the next `resume` finishes.
    if (stopped === null) {
      journal.append({ type: 'run.end' });
    } else {
      journal.append({
        type: stopped.stop === ABORT ? 'run.abort' : 'run.pause',
        reason: stopped.reason,
        after: stopped.after,
      });
    }
  } catch (error) {
    failure = error;
  } finally {
    control.dispose();
    journal.close();
  }

  let finished = null;
  try {
    finished = finish({ root, stamp, manifest, clock });
  } catch (error) {
    if (failure === null) throw error;
  }
  if (failure !== null) throw failure;

  if (stopped !== null) lines.push(stopLine(stopped, remaining.length));
  // The blank line that opens the report goes out whether the lines above it were said or returned: a
  // resume that spoke its warnings and its step lines has an empty `lines` and still owes the gap.
  if (lines.length > 0 || spoke) lines.push('');
  lines.push(...finished.report.lines);

  return {
    // `run`'s rule, because it is one rule: a pause is a boundary the operator asked for and keeps the
    // code the counts earn, while an abort means the log is unfinished on purpose and a script that
    // cannot see the difference would treat a stop as a finish.
    code: stopped !== null && stopped.stop !== PAUSE ? 4 : finished.counts.failed === 0 ? 0 : 1,
    lines,
    stamp,
    manifest: finished.manifest,
    state: finished.report.state,
  };
}
