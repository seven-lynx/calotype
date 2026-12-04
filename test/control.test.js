// A stop is the one thing a run does that leaves it unfinished on purpose, so these tests read the
// same three things `run`'s do - the images, the fold of the log and the manifest - plus the one
// event a kill cannot write.
//
// No process is signalled and no terminal is involved: the SIGINT arrives through an `EventEmitter`
// the suite owns, because the listener is a seam `run` takes (`signals`) and not a global. The other
// way a stop arrives, D3's `runs/<stamp>/.pause`, is a file, so the suite writes one.
//
// The edition is five rows of a grid, because the number in the DoD is "2 of 5": a stop is only
// meaningful against a run that had somewhere to go.
//
// The third source of a stop is the clock, and `--max-minutes` is read at the same boundary, so the
// budget tests pay for time the way a real render does: one image, one slide of an injected clock.
// A `fastClock(stepMs)` alone would not move here - `waitFor` only sleeps when the engine has not
// finished, and this suite's engine finishes on its first `history` poll.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../src/cli.js';
import { ABORT, BUDGET, PAUSE, createControl } from '../src/control.js';
import { EngineError } from '../src/engine/comfyui.js';
import { readEvents } from '../src/journal.js';
import { eventsPath, imagesDir, pausePath, runJsonPath, runsDir } from '../src/paths.js';
import { PNG_MAGIC, sha256 } from '../src/shots.js';
import { emptyState, fold, runStatus } from '../src/state.js';
import { fastClock, makeRoot, remove, write } from './tree.js';

/** Five rows, so "image 2 of 5" is a sentence about a run with three left to render. */
const GRID = [
  'product,surface',
  'a matte black coffee tumbler,a weathered oak desk',
  'a cream knit sweater,raw linen',
  'a brass desk lamp,a slate slab',
  'a ceramic mug,an oak shelf',
  'a wool scarf,a pine bench',
  '',
].join('\n');

/**
 * A poll that costs half a minute: two images are 1:01, past a 1-minute budget and short of two. The
 * budget is decided by the boundary arithmetic, so no test waits for a real one.
 */
const HALF_MINUTE = 30 * 1000;

/** A GiB, because `eject` prints a difference in one and the fake engine has to hold bytes. */
const GIB = 1024 ** 3;

function capture() {
  const out = [];
  const err = [];
  return {
    streams: { out: (line = '') => out.push(line), err: (line = '') => err.push(line) },
    out,
    err,
  };
}

/**
 * An engine that finishes every prompt, and calls `onStep` on each history poll so a test can do
 * something at a step boundary - emit a signal, write a sentinel - without a thread of its own.
 */
function scriptedEngine({ onStep = () => {} } = {}) {
  const calls = { submits: [] };
  return {
    baseUrl: 'http://127.0.0.1:8188',
    calls,
    async stats() {
      return { version: '0.3.60', devices: [], vramTotal: 0, vramFree: 0 };
    },
    async submit(prompt) {
      calls.submits.push(prompt);
      return { promptId: `prompt-${calls.submits.length}`, number: calls.submits.length };
    },
    async history(promptId) {
      const step = Number(promptId.slice('prompt-'.length));
      onStep(step);
      return {
        state: 'done',
        outputs: { save: { images: [{ filename: `calotype_0000${step}_.png`, subfolder: '', type: 'output' }] } },
        error: null,
        raw: {},
      };
    },
  };
}

/**
 * An engine holding `before` bytes free, and `after` once it has been asked to let go, so the number
 * `eject` prints is a difference and not a reading. `order` is the sequence of calls: the second
 * `stats` is the whole point, because `/free` answers a request and not a measurement.
 *
 * `refuse` is the `/free` an engine answers with an error - a proxy's 500, a worker that is gone -
 * which is the machine's failure and not the project's, so the verb has to exit 2 on it.
 */
function freeingEngine({ before = 0, after = before, refuse = null } = {}) {
  const calls = { stats: 0, free: 0, order: [] };
  let letGo = false;
  return {
    baseUrl: 'http://127.0.0.1:8188',
    calls,
    async stats() {
      calls.stats += 1;
      calls.order.push('stats');
      return { version: '0.3.60', devices: [], vramTotal: 8 * GIB, vramFree: letGo ? after : before };
    },
    async free() {
      calls.free += 1;
      calls.order.push('free');
      if (refuse !== null) throw refuse;
      letGo = true;
      return true;
    },
  };
}

/**
 * An edition in which every image costs `ms`, which is what a budget is measured against: the engine
 * and the clock are built together, because a test that injected the clock without the engine would
 * be a test with a clock that never moves.
 */
function costing(ms = HALF_MINUTE) {
  const clock = fastClock(0);
  return { clock, engine: scriptedEngine({ onStep: () => clock.advance(ms) }) };
}

/** A `fetch` that answers `/view` with a PNG whose tail is the url, so two shots hash differently. */
function answering() {
  return async (url) => new Response(Buffer.concat([PNG_MAGIC, Buffer.from(String(url), 'utf8')]), { status: 200 });
}

/** The project a stop is measured against: `init`'s own tree, plus the five-row grid. */
async function project(t) {
  const root = makeRoot();
  t.after(() => remove(root));
  assert.equal(await main(['init'], capture().streams, root), 0);
  write(root, { 'vars/five.csv': GRID });
  return root;
}

/** `main` with every seam a stopped run needs, including the emitter a SIGINT arrives on. */
async function render(root, argv, { signals = new EventEmitter(), engine = null, clock = fastClock(10) } = {}) {
  const { streams, out, err } = capture();
  const script = engine ?? scriptedEngine();
  const code = await main(argv, streams, root, {
    engine: script,
    fetch: answering(),
    clock,
    signals,
  });
  return { code, out, err, engine: script };
}

/** The one run this root holds. A test that makes two is a test that needs a second root. */
function onlyStamp(root) {
  const stamps = readdirSync(runsDir(root)).sort();
  assert.equal(stamps.length, 1, 'one run per root');
  return stamps[0];
}

/** The images and the sidecars in a run's `images/`, split the way a person reads it. */
function shots(root, stamp) {
  const dir = imagesDir(root, stamp);
  if (!existsSync(dir)) return { images: [], sidecars: [] };
  const names = readdirSync(dir).sort();
  return {
    images: names.filter((name) => name.endsWith('.png')),
    sidecars: names.filter((name) => name.endsWith('.json')),
  };
}

/** The log as events, and the fold of it: the two things every test here asserts against. */
function log(root, stamp) {
  const read = readEvents(eventsPath(root, stamp));
  const state = fold(read.events, emptyState(read.warnings));
  return { events: read.events, warnings: read.warnings, state, status: runStatus(state) };
}

function manifest(root, stamp) {
  return JSON.parse(readFileSync(runJsonPath(root, stamp), 'utf8'));
}

/** The single event of a type: a stopped run appends exactly one of them. */
function once(events, type) {
  const matching = events.filter((event) => event.type === type);
  assert.equal(matching.length, 1, `exactly one ${type}`);
  return matching[0];
}

/**
 * The last event of a type: a run that paused and a resume that paused again hold two `run.pause`
 * lines in one log, and the one that matters is the line the last verb wrote.
 */
function last(events, type) {
  const matching = events.filter((event) => event.type === type);
  assert.ok(matching.length > 0, `a ${type} was appended`);
  return matching[matching.length - 1];
}

test('one SIGINT during image 2 of 5 leaves 2 images, a run.pause event, and exit 0', async (t) => {
  const root = await project(t);
  const signals = new EventEmitter();
  let fired = false;
  const engine = scriptedEngine({
    onStep: (step) => {
      if (step === 2 && !fired) {
        fired = true;
        signals.emit('SIGINT');
      }
    },
  });

  const { code, out } = await render(root, ['run', '--vars', 'five'], { signals, engine });
  const stamp = onlyStamp(root);
  const shot = shots(root, stamp);
  const read = log(root, stamp);

  assert.equal(code, 0, 'a pause is not a failure and not a budget stop');
  assert.equal(shot.images.length, 2, 'the image in flight is written, and the three behind it are not');
  assert.equal(shot.sidecars.length, 2);
  assert.equal(read.events.some((event) => event.type === 'run.end'), false, 'a paused run has not ended');
  assert.equal(read.status, 'paused');

  const pause = once(read.events, 'run.pause');
  assert.equal(pause.reason, 'signal');
  assert.equal(pause.after, 2);
  assert.ok(
    out.some((line) => line.includes('paused on SIGINT after 2 of 5 images')),
    `the stop is printed: ${JSON.stringify(out)}`,
  );
  assert.ok(out.some((line) => line.includes('calotype resume')), 'and so is the verb that finishes it');
});

test('a pause is a boundary and not a kill: the image in flight is whole on disk', async (t) => {
  const root = await project(t);
  const signals = new EventEmitter();
  const engine = scriptedEngine({ onStep: (step) => step === 2 && signals.emit('SIGINT') });

  await render(root, ['run', '--vars', 'five'], { signals, engine });
  const stamp = onlyStamp(root);
  const { events } = log(root, stamp);
  const done = events.filter((event) => event.type === 'step.done' && event.step === 2);
  assert.equal(done.length, 1, 'step 2 finished rather than being abandoned');

  const file = path.join(imagesDir(root, stamp), done[0].image);
  assert.equal(existsSync(file), true, 'the image the log claims is on disk');
  assert.equal(sha256(readFileSync(file)), done[0].sha256, 'and it is the bytes the event hashed');
});

test('two SIGINTs in the same image append run.abort and exit 4', async (t) => {
  const root = await project(t);
  const signals = new EventEmitter();
  let fired = false;
  const engine = scriptedEngine({
    onStep: (step) => {
      if (step === 2 && !fired) {
        fired = true;
        signals.emit('SIGINT');
        signals.emit('SIGINT');
      }
    },
  });

  const { code, out } = await render(root, ['run', '--vars', 'five'], { signals, engine });
  const stamp = onlyStamp(root);
  const read = log(root, stamp);

  assert.equal(code, 4, 'an abort is a budget stop: the edition is unfinished in the log');
  assert.equal(shots(root, stamp).images.length, 2);
  assert.equal(read.events.some((event) => event.type === 'run.end'), false);
  assert.equal(read.status, 'aborted');

  const abort = once(read.events, 'run.abort');
  assert.equal(abort.reason, 'signal');
  assert.equal(abort.after, 2);
  assert.ok(out.some((line) => line.includes('aborted on SIGINT after 2 of 5 images')), JSON.stringify(out));
});

test('an aborted log is still resumable, and the resume finishes the edition', async (t) => {
  const root = await project(t);
  const signals = new EventEmitter();
  let fired = false;
  await render(root, ['run', '--vars', 'five'], {
    signals,
    engine: scriptedEngine({
      onStep: (step) => {
        if (step === 2 && !fired) {
          fired = true;
          signals.emit('SIGINT');
          signals.emit('SIGINT');
        }
      },
    }),
  });

  const stamp = onlyStamp(root);
  const { code } = await render(root, ['resume'], { signals: new EventEmitter() });
  const read = log(root, stamp);

  assert.equal(code, 0);
  assert.equal(shots(root, stamp).images.length, 5, 'the three the abort left are rendered by the resume');
  assert.equal(read.state.counts.done, 5);
  // The fold keeps `aborted` set on a run a resume finished (`run.resume` clears `paused` and nothing
  // else), so this test asks the question a stop owes the next verb: is the log one a resume can
  // finish? Whether `status` should say `done` afterwards is the fold's rule, logged as a finding.
  assert.equal(read.events.some((event) => event.type === 'run.end'), true, 'the resume wrote the end the abort did not');
  assert.equal(read.state.run.closed, true);
});

test('a .pause file pauses between images, as a stop from outside the process', async (t) => {
  const root = await project(t);
  const engine = scriptedEngine({
    onStep: (step) => {
      if (step === 1) writeFileSync(pausePath(root, onlyStamp(root)), '', 'utf8');
    },
  });

  const { code, out } = await render(root, ['run', '--vars', 'five'], { engine });
  const stamp = onlyStamp(root);
  const read = log(root, stamp);

  assert.equal(code, 0);
  assert.equal(shots(root, stamp).images.length, 1);
  const pause = once(read.events, 'run.pause');
  assert.equal(pause.reason, 'sentinel');
  assert.equal(pause.after, 1);
  assert.equal(existsSync(pausePath(root, stamp)), true, 'the sentinel stays, so a person can see what stopped it');
  assert.ok(out.some((line) => line.includes('paused on the .pause file')), JSON.stringify(out));
});

test('a paused run writes no endedAt, and its counts are the fold of the log', async (t) => {
  const root = await project(t);
  const signals = new EventEmitter();
  const engine = scriptedEngine({ onStep: (step) => step === 2 && signals.emit('SIGINT') });

  await render(root, ['run', '--vars', 'five'], { signals, engine });
  const stamp = onlyStamp(root);
  const written = manifest(root, stamp);

  assert.equal(written.endedAt, null, 'a run that stopped has not ended');
  assert.deepEqual(written.counts, { planned: 5, done: 2, failed: 0, skipped: 0 });
  assert.equal(typeof written.startedAt, 'string');
});

test('resume consumes the .pause it answers, so the pause does not stop the run that finishes it', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--vars', 'five'], {
    engine: scriptedEngine({
      onStep: (step) => {
        if (step === 1) writeFileSync(pausePath(root, onlyStamp(root)), '', 'utf8');
      },
    }),
  });

  const stamp = onlyStamp(root);
  assert.equal(existsSync(pausePath(root, stamp)), true, 'the run stopped on it');

  const { code } = await render(root, ['resume'], { signals: new EventEmitter() });
  const read = log(root, stamp);

  assert.equal(code, 0);
  assert.equal(existsSync(pausePath(root, stamp)), false, 'the verb that answers a stop clears the file');
  assert.equal(shots(root, stamp).images.length, 5);
  assert.equal(read.status, 'done');
});

// A stop during a resume is the boundary `run` already answers, and the codes are the same ones: a
// pause belongs to the operator and keeps the code the counts earn, an abort says the log is
// unfinished on purpose. `pausedAtTwo` is the state a resume begins in - two images on disk, a
// `run.pause` in the log, and three steps left - so "2 of 3" is a sentence about a verb with
// somewhere to go.

/** Five rows, paused inside image 2: the state a resume picks up, and the stamp it finishes. */
async function pausedAtTwo(root) {
  const signals = new EventEmitter();
  await render(root, ['run', '--vars', 'five'], {
    signals,
    engine: scriptedEngine({ onStep: (step) => step === 2 && signals.emit('SIGINT') }),
  });
  const stamp = onlyStamp(root);
  assert.equal(shots(root, stamp).images.length, 2, 'the run paused where it was asked to');
  return stamp;
}

test('one SIGINT during a resume lands the image in flight, appends run.pause, and exits 0', async (t) => {
  const root = await project(t);
  const stamp = await pausedAtTwo(root);

  const signals = new EventEmitter();
  const engine = scriptedEngine({ onStep: (step) => step === 2 && signals.emit('SIGINT') });
  const { code, out } = await render(root, ['resume'], { signals, engine });
  const read = log(root, stamp);

  assert.equal(code, 0, 'a pause is not a failure and not a budget stop here either');
  assert.equal(shots(root, stamp).images.length, 4, 'the image in flight landed, and the last one waited');
  assert.equal(shots(root, stamp).sidecars.length, 4);

  const pause = last(read.events, 'run.pause');
  assert.equal(pause.reason, 'signal');
  assert.equal(pause.after, 2, 'the images this resume rendered, not the edition ordinal');
  assert.equal(
    read.events.filter((event) => event.type === 'run.end').length,
    0,
    'a paused resume has not ended',
  );
  assert.equal(read.status, 'paused');
  assert.equal(read.state.run.resumes, 1);
  assert.ok(
    out.some((line) => line.includes('paused on SIGINT after 2 of 3 images')),
    `the stop is printed against the remainder: ${JSON.stringify(out)}`,
  );
  assert.ok(out.some((line) => line.includes('calotype resume')), 'and so is the verb that finishes it');
});

test('the resume after a paused resume renders only the remainder, then ends the log', async (t) => {
  const root = await project(t);
  const stamp = await pausedAtTwo(root);
  const second = new EventEmitter();
  await render(root, ['resume'], {
    signals: second,
    engine: scriptedEngine({ onStep: (step) => step === 2 && second.emit('SIGINT') }),
  });
  assert.equal(shots(root, stamp).images.length, 4);

  const engine = scriptedEngine();
  const { code } = await render(root, ['resume'], { signals: new EventEmitter(), engine });
  const read = log(root, stamp);
  const done = read.events.filter((event) => event.type === 'step.done').map((event) => event.step);

  assert.equal(code, 0);
  assert.equal(engine.calls.submits.length, 1, 'one step was left, and one was submitted');
  assert.equal(shots(root, stamp).images.length, 5);
  assert.deepEqual(done, [1, 2, 3, 4, 5], 'no step was rendered twice');
  assert.equal(read.events.filter((event) => event.type === 'run.end').length, 1, 'the third verb ended it');
  assert.equal(read.state.run.resumes, 2);
  assert.equal(read.status, 'done');
});

test('two SIGINTs during a resume append run.abort and exit 4', async (t) => {
  const root = await project(t);
  const stamp = await pausedAtTwo(root);

  const signals = new EventEmitter();
  const engine = scriptedEngine({
    onStep: (step) => {
      if (step !== 2) return;
      signals.emit('SIGINT');
      signals.emit('SIGINT');
    },
  });
  const { code, out } = await render(root, ['resume'], { signals, engine });
  const read = log(root, stamp);

  assert.equal(code, 4, 'an abort is a stop: the edition is unfinished in the log');
  assert.equal(shots(root, stamp).images.length, 4);
  assert.equal(read.events.filter((event) => event.type === 'run.abort').length, 1);
  assert.equal(last(read.events, 'run.abort').reason, 'signal');
  assert.equal(read.status, 'aborted');
  assert.ok(out.some((line) => line.includes('aborted on SIGINT after 2 of 3 images')), JSON.stringify(out));
});

test('a resume leaves no SIGINT listener behind, so Ctrl-C still kills the process', async (t) => {
  const root = await project(t);
  await pausedAtTwo(root);

  const signals = new EventEmitter();
  const { code } = await render(root, ['resume'], { signals });

  assert.equal(code, 0);
  assert.equal(signals.listenerCount('SIGINT'), 0, 'the verb removed what it installed');
});

test('a .pause written during a resume stops it at the next boundary, from outside the process', async (t) => {
  const root = await project(t);
  const stamp = await pausedAtTwo(root);

  const engine = scriptedEngine({
    onStep: (step) => {
      if (step === 1) writeFileSync(pausePath(root, stamp), '', 'utf8');
    },
  });
  const { code, out } = await render(root, ['resume'], { signals: new EventEmitter(), engine });
  const read = log(root, stamp);

  assert.equal(code, 0);
  assert.equal(shots(root, stamp).images.length, 3, 'the image in flight landed, and two are still a resume');
  const pause = last(read.events, 'run.pause');
  assert.equal(pause.reason, 'sentinel');
  assert.equal(pause.after, 1);
  assert.ok(out.some((line) => line.includes('paused on the .pause file')), JSON.stringify(out));
});

// The last image is the one boundary that is not a stop. Both loops ask `control.pending` after every
// image and the last one included, so a Ctrl-C there appended a `run.pause` to a log whose every step
// was `done`: `resume` of that log is the exit-3 empty pass, so the run said `paused` with no verb
// that would finish it. The edition ended, whatever the finger was doing, so the stop is discarded
// and the `run.end` closes the log instead.

test('one SIGINT during the last image of a run ends the edition instead of pausing it', async (t) => {
  const root = await project(t);
  const signals = new EventEmitter();
  const engine = scriptedEngine({ onStep: (step) => step === 5 && signals.emit('SIGINT') });

  const { code, out } = await render(root, ['run', '--vars', 'five'], { signals, engine });
  const stamp = onlyStamp(root);
  const read = log(root, stamp);

  assert.equal(code, 0, 'the counts earned 0: five images landed and none failed');
  assert.equal(shots(root, stamp).images.length, 5, 'the last image was rendered, not abandoned');
  assert.equal(shots(root, stamp).sidecars.length, 5);
  assert.equal(read.events.filter((event) => event.type === 'run.pause').length, 0, 'nothing was paused');
  assert.equal(read.events.filter((event) => event.type === 'run.abort').length, 0);
  assert.equal(read.events.filter((event) => event.type === 'run.end').length, 1, 'the log ended');
  assert.equal(read.status, 'done', 'not `paused`, so the verb this run needs is not another one');
  assert.equal(
    out.some((line) => line.startsWith('stop')),
    false,
    `a stop line would name a resume that refuses: ${JSON.stringify(out)}`,
  );
  assert.equal(typeof manifest(root, stamp).endedAt, 'string', 'the end the run was not kept from writing');
});

test("one SIGINT during a resume's last remaining image ends the log instead of pausing it", async (t) => {
  const root = await project(t);
  const stamp = await pausedAtTwo(root);

  const signals = new EventEmitter();
  const engine = scriptedEngine({ onStep: (step) => step === 3 && signals.emit('SIGINT') });
  const { code, out } = await render(root, ['resume'], { signals, engine });
  const read = log(root, stamp);

  assert.equal(code, 0);
  assert.equal(shots(root, stamp).images.length, 5, 'the three this resume owed are three images');
  assert.equal(
    read.events.filter((event) => event.type === 'run.pause').length,
    1,
    'the only pause in the log is the run that began it: this verb paused nothing',
  );
  assert.equal(read.events.filter((event) => event.type === 'run.end').length, 1, 'the resume wrote the end');
  assert.equal(read.status, 'done', 'the log is whole, so the next `resume` has nothing to refuse with');
  assert.equal(out.some((line) => line.startsWith('stop')), false, JSON.stringify(out));
});

test('a 1-minute budget on a 5-minute edition renders 2 images and exits 4', async (t) => {
  const root = await project(t);
  const { code, out } = await render(root, ['run', '--vars', 'five', '--max-minutes', '1'], costing());
  const stamp = onlyStamp(root);
  const read = log(root, stamp);

  assert.equal(code, 4, 'a budget stop is not a failure and not a clean finish');
  assert.equal(shots(root, stamp).images.length, 2, 'the image in flight lands, the three behind it wait');
  assert.equal(shots(root, stamp).sidecars.length, 2);
  assert.equal(read.events.some((event) => event.type === 'run.end'), false, 'the clock stopped an unfinished run');
  assert.equal(read.status, 'paused', 'the log is one a resume picks up, not one that aborted');

  const pause = once(read.events, 'run.pause');
  assert.equal(pause.reason, 'budget');
  assert.equal(pause.after, 2);
  assert.equal(pause.minutes, 1, 'the line says the budget it stopped on');
  assert.ok(
    out.some((line) => line.includes('the 1-minute budget ran out after 2 of 5 images')),
    `the stop is printed: ${JSON.stringify(out)}`,
  );
  assert.ok(out.some((line) => line.includes('calotype resume')), 'and so is the verb that finishes it');
});

test('a budget stop leaves a log a resume finishes, and the fold then says done', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--vars', 'five', '--max-minutes', '1'], costing());
  const stamp = onlyStamp(root);
  assert.equal(log(root, stamp).status, 'paused');

  // No budget on the resume: `--max-minutes` is a flag of `run`, and the edition it finishes is the
  // one the log began (D2), which is why the clock here is the plain one.
  const { code } = await render(root, ['resume']);
  const read = log(root, stamp);

  assert.equal(code, 0);
  assert.equal(shots(root, stamp).images.length, 5, 'the three the budget left are rendered by the resume');
  assert.equal(read.events.some((event) => event.type === 'run.end'), true, 'the resume wrote the end the budget did not');
  assert.equal(read.state.counts.done, 5);
  assert.equal(read.status, 'done', 'a budget stop is a pause, so the resume that answers it clears it');
});

test('a budget stop writes no endedAt, and its counts are the fold of the log', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--vars', 'five', '--max-minutes', '1'], costing());
  const stamp = onlyStamp(root);
  const written = manifest(root, stamp);

  assert.equal(written.endedAt, null, 'a run out of budget has not ended');
  assert.deepEqual(written.counts, { planned: 5, done: 2, failed: 0, skipped: 0 });
});

test('--max-minutes that is not whole minutes from 1 up stops at exit 3, before a run exists', async (t) => {
  const root = await project(t);

  for (const raw of ['0', 'soon', '1.5', '-1']) {
    const { code, err } = await render(root, ['run', '--vars', 'five', '--max-minutes', raw]);
    assert.equal(code, 3, `--max-minutes ${raw}`);
    assert.match(err.join('\n'), /--max-minutes is/, `--max-minutes ${raw} names the flag`);
  }
  assert.equal(existsSync(runsDir(root)), false, 'a refused budget creates no run directory');

  // The verb that finishes a stopped edition does not take the budget that stopped it (D2).
  const refused = await render(root, ['resume', '--max-minutes', '1']);
  assert.equal(refused.code, 3);
  assert.match(refused.err.join('\n'), /--max-minutes is a flag of run, not of resume/);
});

test('a budget the run never reaches changes nothing', async (t) => {
  const root = await project(t);
  const { code } = await render(root, ['run', '--vars', 'five', '--max-minutes', '60']);
  const stamp = onlyStamp(root);
  const read = log(root, stamp);

  assert.equal(code, 0);
  assert.equal(shots(root, stamp).images.length, 5);
  assert.equal(read.events.some((event) => event.type === 'run.pause'), false);
  assert.equal(read.events.some((event) => event.type === 'run.abort'), false);
  assert.equal(read.status, 'done');
});

test('a run nobody stops appends no run.pause and still writes run.end', async (t) => {
  const root = await project(t);
  const { code } = await render(root, ['run', '--vars', 'five'], { signals: new EventEmitter() });
  const stamp = onlyStamp(root);
  const read = log(root, stamp);

  assert.equal(code, 0);
  assert.equal(shots(root, stamp).images.length, 5);
  assert.equal(read.events.some((event) => event.type === 'run.pause'), false);
  assert.equal(read.events.some((event) => event.type === 'run.abort'), false);
  assert.equal(read.events.some((event) => event.type === 'run.end'), true);
  assert.equal(typeof manifest(root, stamp).endedAt, 'string');
});

test('the first signal asks for a pause and the second for an abort', () => {
  const signals = new EventEmitter();
  const control = createControl({ signals });
  try {
    assert.equal(control.pending(), null, 'nothing has happened');
    signals.emit('SIGINT');
    assert.deepEqual(control.pending(), { stop: PAUSE, reason: 'signal', count: 1 });
    assert.equal(control.pending().stop, PAUSE, 'a pure question: asking twice does not count twice');
    signals.emit('SIGINT');
    assert.deepEqual(control.pending(), { stop: ABORT, reason: 'signal', count: 2 });
  } finally {
    control.dispose();
  }
});

test('a signal outranks a sentinel, and a sentinel is answered when no signal arrived', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  const sentinel = pausePath(root, 'stamp');
  mkdirSync(path.dirname(sentinel), { recursive: true });
  writeFileSync(sentinel, '', 'utf8');

  const signals = new EventEmitter();
  const control = createControl({ signals, sentinel });
  try {
    assert.deepEqual(control.pending(), { stop: PAUSE, reason: 'sentinel', count: 0 });
    signals.emit('SIGINT');
    assert.equal(control.pending().reason, 'signal');
  } finally {
    control.dispose();
  }
});

test('a budget is read at the boundary, and the clock is answered last', () => {
  const signals = new EventEmitter();
  const control = createControl({ signals, budget: { limitMs: 60 * 1000, minutes: 1, startedAt: 1_000 } });
  try {
    assert.equal(control.pending(1_000), null, 'the budget has just started');
    assert.equal(control.pending(60_999), null, 'a millisecond short of the deadline is not the budget');

    const stop = control.pending(61_000);
    assert.deepEqual(stop, { stop: BUDGET, reason: 'budget', count: 0, minutes: 1 });
    assert.deepEqual(control.pending(61_000), stop, 'a pure question: asking twice does not spend a second');
    assert.equal(control.pending(), null, 'a caller that hands in no reading asks about the clock not at all');

    signals.emit('SIGINT');
    assert.equal(control.pending(61_000).reason, 'signal', 'the hand at the terminal outranks the clock');
  } finally {
    control.dispose();
  }

  const unbudgeted = createControl({ signals: new EventEmitter() });
  try {
    assert.equal(unbudgeted.pending(Number.MAX_SAFE_INTEGER), null, 'no budget is no stop from the clock');
  } finally {
    unbudgeted.dispose();
  }

  assert.throws(
    () => createControl({ signals: new EventEmitter(), budget: { minutes: 1 } }),
    /a budget needs limitMs and startedAt/,
    'a budget that cannot time anything out is a bug in the caller, and it installs no listener',
  );
});

test('dispose leaves no SIGINT listener behind, because a library that keeps one stops Ctrl-C', () => {
  const signals = new EventEmitter();
  const control = createControl({ signals });
  assert.equal(signals.listenerCount('SIGINT'), 1);
  control.dispose();
  assert.equal(signals.listenerCount('SIGINT'), 0);
  control.dispose();
  assert.equal(signals.listenerCount('SIGINT'), 0, 'disposing twice is not a second removal');
  assert.equal(control.isWatching, false);
});

// `eject` is the one verb in this file that renders nothing: one request and two readings. Its
// numbers are bytes in and bytes out, so the fake holds bytes and the difference is the assertion.

test('eject prints the GiB the engine freed, measured after the request and not asked for', async (t) => {
  const root = await project(t);
  // 1.6 GiB free before and 5.0 after: the line is the difference, not either reading and not the
  // `5.0` the card happens to have. Nothing was asked for, so nothing could be echoed back.
  const engine = freeingEngine({ before: 1.6 * GIB, after: 5 * GIB });
  const { code, out } = await render(root, ['eject'], { engine });

  assert.equal(code, 0, 'a verb that measured the machine is a success');
  assert.deepEqual(out, ['eject   3.4 GiB reclaimed']);
  assert.deepEqual(engine.calls.order, ['stats', 'free', 'stats'], 'the memory is read again after the request');
});

test('eject says 0.0 reclaimed when the engine took the request and unloaded nothing', async (t) => {
  const root = await project(t);
  // `/free` sets a flag the worker acts on; a 200 with the model still resident is the case
  // `docs/install.md` calls the honest report, and it is not an error.
  const engine = freeingEngine({ before: 2 * GIB, after: 2 * GIB });
  const { code, out } = await render(root, ['eject'], { engine });

  assert.equal(code, 0);
  assert.deepEqual(out, ['eject   0.0 GiB reclaimed - the engine took the request and unloaded nothing']);
});

test('a refused /free exits 2 with the engine sentence, and measures nothing after it', async (t) => {
  const root = await project(t);
  const engine = freeingEngine({
    before: 2 * GIB,
    refuse: new EngineError('engine answered 500 at /free: the worker is gone', { code: 'status', status: 500 }),
  });
  const { code, out, err } = await render(root, ['eject'], { engine });

  assert.equal(code, 2, 'the machine, not the project - EngineError is an EnvironmentError');
  assert.deepEqual(out, [], 'no reclaim line for a request that failed');
  assert.equal(err.length, 1);
  assert.match(err[0], /^FAIL\s+engine answered 500 at \/free: the worker is gone$/);
  assert.deepEqual(engine.calls.order, ['stats', 'free'], 'the second reading is only for a request that landed');
});

test('eject writes nothing into the project: no runs/ and no log', async (t) => {
  const root = await project(t);
  const engine = freeingEngine({ before: 1 * GIB, after: 4 * GIB });
  assert.equal(existsSync(runsDir(root)), false, 'the project has no run yet');

  const { code } = await render(root, ['eject'], { engine });

  assert.equal(code, 0);
  // The memory belongs to the machine, not to a directory: a verb that opened `runs/` would leave a
  // run `status` then has to fold, for an edition that never existed.
  assert.equal(existsSync(runsDir(root)), false);
});

test('eject reads no flags, so a probe flag is refused by name and the engine is not asked', async (t) => {
  const root = await project(t);
  const engine = freeingEngine({ before: 1 * GIB, after: 3 * GIB });
  const { code, err } = await render(root, ['eject', '--live'], { engine });

  assert.equal(code, 3);
  assert.match(err.join('\n'), /--live is a flag of doctor, not of eject/);
  assert.deepEqual(engine.calls.order, [], 'a refused flag asks nothing of the engine');
});
