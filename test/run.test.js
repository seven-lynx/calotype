// `run` is the verb that spends the card, so these tests mostly read what it leaves behind: two
// images and two sidecars on a fake engine, a manifest whose counts are the log's fold, and an image
// that is on disk before the event that claims it. What it says while it renders is read here too -
// one line per image, carrying the `ms` the log records, above the report `calotype status` prints.
//
// No engine, no port, no GPU: `engine` answers from a script and `fetch` answers `/view` with the
// bytes of a PNG this file built, so the two seams a render has are both in the suite's hands. The
// clock is `fastClock`, which is what lets a poll loop and a thirty-minute deadline cost nothing.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../src/cli.js';
import { EngineError } from '../src/engine/comfyui.js';
import { readEvents } from '../src/journal.js';
import { eventsPath, imagesDir, runJsonPath, runsDir } from '../src/paths.js';
import { run, resume } from '../src/run.js';
import { PNG_MAGIC, sha256 } from '../src/shots.js';
import { emptyState, fold } from '../src/state.js';
import { PROFILE, fastClock, makeRoot, read, remove, write } from './tree.js';

/** The seeds and prompts `init`'s own template and grid resolve to, pinned by `test/plan.test.js`. */
const FIRST_SEED = 699181577982742;
const SECOND_SEED = 4012455434747627;
const FIRST_PROMPT = 'a matte black coffee tumbler on a weathered oak desk, soft window light, 35mm film, no text overlays';
const FIRST_IMAGE = '0001__a-matte-black-coffee-tumbler__s699181577982742';
const SECOND_IMAGE = '0002__a-cream-knit-sweater__s4012455434747627';

/**
 * The shape a run speaks in, one line per image: the verb's label, the step's ordinal as the report's
 * table writes it, the word the step's own event carries, and the `ms` that event recorded. The
 * report's header is `step  status     file`, so the shape is matched and not the prefix.
 */
const STEP_LINE = /^step {2}\d{4} {2}(done|fail) {2}\d+\.\d s$/;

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
 * An engine that finishes every prompt, or refuses the ones `answer` names, or goes away on the ones
 * `die` names. The last is a kill: an `EngineError` leaves `renderStep` as the environment's failure,
 * so a run stops between two images with the step it was waiting on left underway.
 */
function scriptedEngine({ answer = () => 'done', die = () => false, version = '0.3.60' } = {}) {
  const calls = { stats: 0, submits: [], histories: [] };
  return {
    baseUrl: 'http://127.0.0.1:8188',
    calls,
    async stats() {
      calls.stats += 1;
      return { version, devices: [], vramTotal: 0, vramFree: 0 };
    },
    async submit(prompt) {
      calls.submits.push(prompt);
      return { promptId: `prompt-${calls.submits.length}`, number: calls.submits.length };
    },
    async history(promptId) {
      calls.histories.push(promptId);
      const step = Number(promptId.slice('prompt-'.length));
      if (die(step)) {
        throw new EngineError(`the engine went away while step ${step} rendered`, { code: 'unreachable' });
      }
      if (answer(step) === 'failed') {
        return {
          state: 'failed',
          outputs: {},
          error: { type: 'execution_error', message: `node 7 blew up on step ${step}`, nodeId: '7', nodeType: 'KSampler' },
          raw: {},
        };
      }
      return {
        state: 'done',
        outputs: { save: { images: [{ filename: `calotype_0000${step}_.png`, subfolder: '', type: 'output' }] } },
        error: null,
        raw: {},
      };
    },
  };
}

/** A `fetch` that answers `/view` with a PNG whose tail is the url, so two shots hash differently. */
function answering(body = null) {
  const urls = [];
  return {
    urls,
    fetch: async (url) => {
      urls.push(String(url));
      return new Response(body ?? Buffer.concat([PNG_MAGIC, Buffer.from(String(url), 'utf8')]), { status: 200 });
    },
  };
}

/** The project `run` is measured against: exactly what `init` writes, and nothing else. */
async function project(t) {
  const root = makeRoot();
  t.after(() => remove(root));
  assert.equal(await main(['init'], capture().streams, root), 0);
  return root;
}

/** `main` with the three seams a run needs, and the clock a poll loop needs to be free. */
async function render(root, argv = ['run'], { engine = null, fetch = null } = {}) {
  const { streams, out, err } = capture();
  const script = engine ?? scriptedEngine();
  const view = fetch === null ? answering() : { urls: [], fetch };
  const code = await main(argv, streams, root, { engine: script, fetch: view.fetch, clock: fastClock(10) });
  return { code, out, err, engine: script, view };
}

/** The one run this root holds: a test that makes two is a test that needs a second root. */
function onlyStamp(root) {
  const stamps = readdirSync(runsDir(root)).sort();
  assert.equal(stamps.length, 1, 'one run per root');
  return stamps[0];
}

/** What landed in a run's `images/`, split the way a person reads it. */
function shots(root, stamp) {
  const dir = imagesDir(root, stamp);
  if (!existsSync(dir)) return { images: [], sidecars: [] };
  const names = readdirSync(dir).sort();
  return {
    images: names.filter((name) => name.endsWith('.png')),
    sidecars: names.filter((name) => name.endsWith('.json')),
  };
}

/** The manifest, and the fold of the log beside it: the two have to agree about the counts. */
function manifestAndState(root, stamp) {
  const read = readEvents(eventsPath(root, stamp));
  const state = fold(read.events, emptyState(read.warnings));
  return { manifest: JSON.parse(readFileSync(runJsonPath(root, stamp), 'utf8')), state };
}


test('the init edition renders two images and two sidecars, and the manifest counts what the log says', async (t) => {
  const root = await project(t);
  const { code, out, err } = await render(root);
  assert.equal(code, 0);
  assert.deepEqual(err, []);

  const stamp = onlyStamp(root);
  const landed = shots(root, stamp);
  assert.deepEqual(landed.images, [`${FIRST_IMAGE}.png`, `${SECOND_IMAGE}.png`]);
  assert.deepEqual(landed.sidecars, [`${FIRST_IMAGE}.json`, `${SECOND_IMAGE}.json`]);

  const { manifest, state } = manifestAndState(root, stamp);
  assert.deepEqual(manifest.counts, { planned: 2, done: 2, failed: 0, skipped: 0 });
  assert.deepEqual(manifest.counts, {
    planned: state.counts.planned,
    done: state.counts.done,
    failed: state.counts.failed,
    skipped: state.counts.skipped,
  });
  // The bracketing a resume reads: an event before the work, and `done` after the bytes.
  const read = readEvents(eventsPath(root, stamp));
  assert.deepEqual(
    read.events.map((event) => event.type),
    ['run.start', 'step.start', 'step.submit', 'step.done', 'step.start', 'step.submit', 'step.done', 'run.end'],
  );
  // The report is `status`'s, printed by the verb that made the log.
  assert.match(out.join('\n'), /^status\s+done$/m);
  assert.match(out.join('\n'), /2 planned, 2 done, 0 failed, 0 skipped, 0 remaining/);
  // The template's own finding is on the run's report too, in the words `plan` uses for it: one
  // implementation of the line, so whoever read the plan reads nothing new here.
  assert.match(
    out.join('\n'),
    /^warn {2}templates\/smoke\.md:6: "no text overlays" names what is not there/m,
  );
});

test('a run says one line per image, and the report it printed before is under them', async (t) => {
  const root = await project(t);
  const { code, out, err } = await render(root);
  assert.equal(code, 0);
  assert.deepEqual(err, []);

  // `0.0 s` is this clock's measurement and not a stopped watch: the scripted engine answers `done`
  // on the first `/history`, so the poll loop never sleeps and the `ms` each event records is zero.
  const said = out.filter((line) => STEP_LINE.test(line));
  assert.deepEqual(said, ['step  0001  done  0.0 s', 'step  0002  done  0.0 s']);

  // Under them is the report a run printed before this step: a blank line, then the fold, unchanged.
  const tail = out.slice(out.lastIndexOf(said[1]) + 1);
  assert.deepEqual(tail.slice(0, 2), ['', `run     ${onlyStamp(root)}`]);
  assert.match(tail.join('\n'), /^status\s+done$/m);
  assert.match(tail.join('\n'), /2 planned, 2 done, 0 failed, 0 skipped, 0 remaining/);

  // The warnings stay above the lines, because a run is read from its findings down: the blocks are
  // said in the order they were collected and not in the order they were decided.
  assert.ok(out.indexOf(said[0]) > out.findIndex((line) => line.startsWith('warn  ')));
  assert.equal(out[out.indexOf(said[0]) - 1], '', 'a blank line above the first image, as before');
});

test('a run with no say answers with the lines it always did, and no step line among them', async (t) => {
  const root = await project(t);
  const view = answering();

  const result = await run({ root, engine: scriptedEngine(), fetch: view.fetch, clock: fastClock(10) });

  assert.equal(result.code, 0);
  assert.deepEqual(
    result.lines.filter((line) => STEP_LINE.test(line)),
    [],
    'a verb with no screen says nothing it was not asked to say',
  );
  // The drain is conditional, so a caller that hands in no `say` keeps the warnings in `lines`: the
  // answer this verb gave before it had a screen at all.
  assert.match(result.lines.join('\n'), /^warn {2}templates\/smoke\.md:6:/m);
  assert.match(result.lines.join('\n'), /^status\s+done$/m);
});

test('the sidecar beside an image is the record of that image, and its sha256 is the bytes on disk', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--limit', '1']);
  const stamp = onlyStamp(root);
  const name = FIRST_IMAGE;
  const sidecar = JSON.parse(readFileSync(path.join(imagesDir(root, stamp), `${name}.json`), 'utf8'));
  const bytes = readFileSync(path.join(imagesDir(root, stamp), `${name}.png`));

  assert.equal(sidecar.version, 1);
  assert.equal(sidecar.step, 1);
  assert.equal(sidecar.seed, FIRST_SEED);
  assert.equal(sidecar.name, 'a matte black coffee tumbler');
  assert.equal(sidecar.prompt, FIRST_PROMPT);
  assert.equal(sidecar.negative, 'text, watermark, logo, extra fingers');
  assert.deepEqual(sidecar.vars, { product: 'a matte black coffee tumbler', surface: 'a weathered oak desk' });
  // The graph's bytes are in the sidecar because they are a render input the seed cannot see.
  assert.equal(sidecar.graph.file, 'graphs/flux2.json');
  assert.match(sidecar.graph.sha256, /^[0-9a-f]{64}$/);
  assert.equal(sidecar.sha256, sha256(bytes));
  assert.equal(sidecar.bytes, bytes.length);
});

test('the graph is submitted filled: the prompt, the seed, the size and the profile weights', async (t) => {
  const root = await project(t);
  const { engine } = await render(root);
  assert.equal(engine.calls.submits.length, 2);

  const graph = engine.calls.submits[0];
  assert.equal(graph.positive.inputs.text, FIRST_PROMPT);
  assert.equal(graph.negative.inputs.text, 'text, watermark, logo, extra fingers');
  assert.equal(graph.noise.inputs.noise_seed, FIRST_SEED);
  assert.equal(graph.schedule.inputs.steps, 4);
  assert.equal(graph.schedule.inputs.width, 1024);
  assert.equal(graph.latent.inputs.height, 1024);
  assert.equal(graph.guider.inputs.cfg, 1);
  assert.equal(graph.select.inputs.sampler_name, 'euler');
  assert.equal(graph.unet.inputs.unet_name, 'flux-2-klein-4b-fp8.safetensors');
  assert.equal(graph.vae.inputs.vae_name, 'flux2-vae.safetensors');

  // Two steps are two prompts: the loaded file is read once and filled per step, not submitted as is.
  assert.notEqual(engine.calls.submits[1].positive.inputs.text, FIRST_PROMPT);
  assert.notEqual(engine.calls.submits[1].noise.inputs.noise_seed, FIRST_SEED);
});

test('a render key the graph declares nowhere is named before the first image', async (t) => {
  const root = await project(t);
  // `init` no longer writes an inert key - a profile it authors has to be one its own graph can
  // honour - so the project is given one here. The rule under test is that `run` names a render key
  // the graph cannot read, not that `init` writes one.
  const file = 'profiles/klein-4b-fp8.json';
  write(root, { [file]: `${JSON.stringify({ ...JSON.parse(read(root, file)), scheduler: 'simple' }, null, 2)}\n` });
  const { out } = await render(root);
  // Flux2Scheduler derives its sigmas from steps, width and height, so two values of `scheduler`
  // render one graph: the run says so instead of rendering the key silently.
  assert.match(
    out.join('\n'),
    /warn {2}klein-4b-fp8\.scheduler is "simple", and graphs\/flux2\.json declares no scheduler/,
  );
  assert.match(out.join('\n'), /the key moves the seed and nothing else/);
});

test('--limit renders a prefix and leaves the rest pending', async (t) => {
  const root = await project(t);
  const { code, out } = await render(root, ['run', '--limit', '1']);
  assert.equal(code, 0);

  const stamp = onlyStamp(root);
  assert.equal(shots(root, stamp).images.length, 1);
  const { manifest, state } = manifestAndState(root, stamp);
  // The edition's size, not this run's share: the step it left alone is pending, not missing.
  assert.deepEqual(manifest.counts, { planned: 2, done: 1, failed: 0, skipped: 0 });
  assert.equal(state.counts.pending, 1);
  assert.equal(state.run.closed, true);
  assert.match(out.join('\n'), /1 remaining/);
});

test('--limit 0 and --limit two are refused before a run directory exists', async (t) => {
  const root = await project(t);
  for (const value of ['0', 'two', '2.5']) {
    const { code, err } = await render(root, ['run', '--limit', value]);
    assert.equal(code, 3, value);
    assert.match(err.join('\n'), /--limit/, value);
  }
  assert.equal(existsSync(runsDir(root)), false);
});

test('--skip records a decision instead of rendering the step, and the log says so first', async (t) => {
  const root = await project(t);
  const { code, out } = await render(root, ['run', '--skip', '2']);
  assert.equal(code, 0);

  const stamp = onlyStamp(root);
  assert.deepEqual(shots(root, stamp).images, [`${FIRST_IMAGE}.png`]);
  const { events } = readEvents(eventsPath(root, stamp));
  assert.deepEqual(
    events.map((event) => event.type),
    ['run.start', 'step.skip', 'step.start', 'step.submit', 'step.done', 'run.end'],
  );
  // The decision is the log's second line, appended before the loop: the log is read back as a
  // sequence, and a skip written after the render would read as a decision made after the fact.
  assert.equal(events[1].step, 2);
  const { manifest, state } = manifestAndState(root, stamp);
  assert.deepEqual(manifest.counts, { planned: 2, done: 1, failed: 0, skipped: 1 });
  assert.equal(state.counts.pending, 0);
  assert.match(out.join('\n'), /2 planned, 1 done, 0 failed, 1 skipped, 0 remaining/);
  // The report is `status`'s, so a skipped step is a word in the step column and not a blank file.
  assert.match(out.join('\n'), /^0002 {2}skipped$/m);
});

test('--skip refuses a word, an ordinal past the edition, and a list that leaves nothing', async (t) => {
  const root = await project(t);
  for (const value of ['0', 'abc', '2.5', '9']) {
    const { code, err } = await render(root, ['run', '--skip', value]);
    assert.equal(code, 3, value);
    assert.match(err.join('\n'), /--skip/, value);
  }
  // A skip that swallowed the prefix is the empty pass `--limit 0` refuses, arriving through another
  // flag: the run would exit 0 having written no image, and a resume of it would have nothing to do.
  const empty = await render(root, ['run', '--skip', '1,2']);
  assert.equal(empty.code, 3);
  assert.match(empty.err.join('\n'), /leaves 0 of 2 steps to render/);
  assert.equal(existsSync(runsDir(root)), false);
});

test('a skipped step is a decision a resume keeps, not a hole it fills', async (t) => {
  const root = await project(t);
  // A third row, and `--limit 2`, so the edition holds a step after the skipped one: a resume with
  // nothing left refuses, which is its own test and not this one.
  write(root, {
    'vars/example.csv':
      'product,surface\na matte black coffee tumbler,a weathered oak desk\na cream knit sweater,raw linen\na stoneware mug,a slate counter\n',
  });

  const first = await render(root, ['run', '--limit', '2', '--skip', '2']);
  assert.equal(first.code, 0);

  const stamp = onlyStamp(root);
  assert.deepEqual(shots(root, stamp).images, [`${FIRST_IMAGE}.png`]);
  const after = manifestAndState(root, stamp);
  assert.equal(after.state.steps[2].status, 'skipped');
  assert.equal(after.state.counts.pending, 1);

  const second = await render(root, ['resume']);
  assert.equal(second.code, 0);
  // One submission, for the step that was left: the skipped step has no image at all, and the one the
  // run already rendered is not drawn again.
  assert.equal(second.engine.calls.submits.length, 1);
  assert.deepEqual(shots(root, stamp).images.map((name) => name.slice(0, 4)), ['0001', '0003']);
  const resumed = readEvents(eventsPath(root, stamp)).events.filter((event) => event.type === 'run.resume');
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0].remaining, 1);
});

test('a step the engine refused is one image fewer, and the run exits 1 with the reason', async (t) => {
  const root = await project(t);
  const engine = scriptedEngine({ answer: (step) => (step === 2 ? 'failed' : 'done') });
  const { code, out, err } = await render(root, ['run'], { engine });
  assert.equal(code, 1);
  assert.deepEqual(err, []);

  const stamp = onlyStamp(root);
  assert.equal(shots(root, stamp).images.length, 1);
  const { manifest, state } = manifestAndState(root, stamp);
  assert.deepEqual(manifest.counts, { planned: 2, done: 1, failed: 1, skipped: 0 });
  assert.equal(state.steps[2].status, 'failed');
  assert.equal(state.steps[2].error, 'execution_error: node 7 blew up on step 2');
  assert.match(out.join('\n'), /FAIL {2}0002 {2}execution_error: node 7 blew up on step 2/);
  // A step that failed still lands a line of its own: the screen says so as it happens, and the
  // reason is the report's, one block below.
  assert.ok(out.includes('step  0002  fail  0.0 s'), JSON.stringify(out));
});

test('an image that cannot land writes no step.done, and the manifest is already on disk', async (t) => {
  const root = await project(t);
  const engine = scriptedEngine();
  const html = async () => new Response('<html>sign in</html>', { status: 200 });
  const { code, err } = await render(root, ['run'], { engine, fetch: html });
  // A body that is not a PNG is the environment's failure - a proxy answering for the engine - so the
  // edition stops rather than asking the same proxy about the next step.
  assert.equal(code, 2);
  assert.match(err.join('\n'), /not a PNG/);
  assert.equal(engine.calls.submits.length, 1);

  const stamp = onlyStamp(root);
  assert.deepEqual(shots(root, stamp), { images: [], sidecars: [] });
  assert.equal(existsSync(runJsonPath(root, stamp)), true);
  const { manifest, state } = manifestAndState(root, stamp);
  assert.equal(state.steps[1].status, 'failed');
  assert.equal(state.counts.done, 0);
  assert.deepEqual(manifest.counts, { planned: 2, done: 0, failed: 1, skipped: 0 });
  // A run that stopped on a failure has not ended: there is no `run.end` line to fold a time from.
  assert.equal(manifest.endedAt, null);
});

test('a profile that names no graph stops at exit 3 with the engine untouched', async (t) => {
  const root = await project(t);
  write(root, { 'profiles/klein-4b-fp8.json': `${JSON.stringify(PROFILE, null, 2)}\n` });
  const { code, err, engine } = await render(root);
  assert.equal(code, 3);
  assert.match(err.join('\n'), /names no graph/);
  assert.equal(engine.calls.stats, 0);
  assert.equal(existsSync(runsDir(root)), false);
});

test('a run killed after image 1 resumes with one submission and two images on disk', async (t) => {
  const root = await project(t);
  const killed = scriptedEngine({ die: (step) => step === 2 });
  const first = await render(root, ['run'], { engine: killed });
  assert.equal(first.code, 2);
  assert.match(first.err.join('\n'), /the engine went away while step 2 rendered/);

  const stamp = onlyStamp(root);
  assert.equal(shots(root, stamp).images.length, 1);
  const killedState = manifestAndState(root, stamp);
  assert.equal(killedState.state.steps[2].status, 'failed');
  assert.equal(killedState.state.run.closed, false);
  assert.equal(killedState.manifest.endedAt, null);

  const resumed = await render(root, ['resume'], { engine: scriptedEngine() });
  assert.equal(resumed.code, 0);
  assert.deepEqual(resumed.err, []);
  // The step the log called done is not submitted again: a kill costs the images it lost, not the run.
  assert.equal(resumed.engine.calls.submits.length, 1);

  const landed = shots(root, stamp);
  assert.deepEqual(landed.images, [`${FIRST_IMAGE}.png`, `${SECOND_IMAGE}.png`]);
  assert.deepEqual(landed.sidecars, [`${FIRST_IMAGE}.json`, `${SECOND_IMAGE}.json`]);

  const { manifest, state } = manifestAndState(root, stamp);
  assert.equal(state.run.resumes, 1);
  assert.deepEqual(manifest.counts, { planned: 2, done: 2, failed: 0, skipped: 0 });
  assert.deepEqual(manifest.counts, {
    planned: state.counts.planned,
    done: state.counts.done,
    failed: state.counts.failed,
    skipped: state.counts.skipped,
  });
  // The run had no end time to write, and the verb that finished the edition writes one.
  assert.equal(typeof manifest.endedAt, 'string');

  const log = readEvents(eventsPath(root, stamp));
  assert.deepEqual(log.events.map((event) => event.type), [
    'run.start',
    'step.start',
    'step.submit',
    'step.done',
    'step.start',
    'step.submit',
    'step.fail',
    'run.resume',
    'step.start',
    'step.submit',
    'step.done',
    'run.end',
  ]);
  // One log, numbered once: the resumed events continue where the run stopped.
  assert.deepEqual(
    log.events.map((event) => event.seq),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  );
  assert.match(resumed.out.join('\n'), /^status\s+done$/m);
  assert.match(resumed.out.join('\n'), /2 planned, 2 done, 0 failed, 0 skipped, 0 remaining/);
});

test('a resume says one line per image it renders, and the report is under them', async (t) => {
  const root = await project(t);
  // A resume speaks `inertWarnings` and nothing else before its first image - it re-reads the
  // manifest rather than the template - so a warning to sit above the line needs an inert key, and
  // `init` no longer writes one.
  const file = 'profiles/klein-4b-fp8.json';
  write(root, { [file]: `${JSON.stringify({ ...JSON.parse(read(root, file)), scheduler: 'simple' }, null, 2)}\n` });
  await render(root, ['run'], { engine: scriptedEngine({ die: (step) => step === 2 }) });

  const { code, out, err } = await render(root, ['resume'], { engine: scriptedEngine() });
  assert.equal(code, 0);
  assert.deepEqual(err, []);

  // One line, for the one image this verb landed - at the edition's ordinal, because the line names a
  // file on disk and `0001` is a step the killed run already finished.
  const said = out.filter((line) => STEP_LINE.test(line));
  assert.deepEqual(said, ['step  0002  done  0.0 s']);
  // Above it the graph's own finding, and a blank line between the two: the warnings go out in the order
  // they were collected, which is the order `run` writes them in.
  assert.equal(out[0].startsWith('warn  '), true);
  assert.equal(out[out.indexOf(said[0]) - 1], '', 'a blank line above the first image, as `run` writes it');

  // Under it is the report a resume printed before this step: a blank line, then the fold, unchanged.
  const tail = out.slice(out.lastIndexOf(said[0]) + 1);
  assert.deepEqual(tail.slice(0, 2), ['', `run     ${onlyStamp(root)}`]);
  assert.match(tail.join('\n'), /^status\s+done$/m);
  assert.match(tail.join('\n'), /2 planned, 2 done, 0 failed, 0 skipped, 0 remaining/);
});

test('a resume with no say answers with the lines it always did, and no step line among them', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--limit', '1'], { engine: scriptedEngine({ version: '0.3.60' }) });
  const view = answering();

  // The engine asked here is a version the manifest did not record, so this resume has a warning of its
  // own: it is the line that proves the drain is conditional rather than a line dropped on the floor.
  const result = await resume({
    root,
    engine: scriptedEngine({ version: '0.3.61' }),
    fetch: view.fetch,
    clock: fastClock(10),
  });

  assert.equal(result.code, 0);
  assert.deepEqual(
    result.lines.filter((line) => STEP_LINE.test(line)),
    [],
    'a verb with no screen says nothing it was not asked to say',
  );
  assert.match(result.lines.join('\n'), /^warn {2}the engine is 0\.3\.61/m);
  assert.match(result.lines.join('\n'), /^status\s+done$/m);
});

test('a log torn mid-line is a kill a resume finishes, and the fragment stays a warning', async (t) => {
  const root = await project(t);
  const killed = scriptedEngine({ die: (step) => step === 2 });
  await render(root, ['run'], { engine: killed });
  const stamp = onlyStamp(root);

  // A kill lands mid-write: the last line has no newline on it, and it is not an event. The fold drops
  // it with a warn, so the step it belonged to is one the log calls underway - which is the step a
  // resume renders again.
  const file = path.join(runsDir(root), stamp, 'events.jsonl');
  const text = readFileSync(file, 'utf8');
  const torn = text.slice(0, -6);
  assert.notEqual(torn, text);
  write(root, { [`runs/${stamp}/events.jsonl`]: torn });

  const { code } = await render(root, ['resume']);
  assert.equal(code, 0);
  assert.equal(shots(root, stamp).images.length, 2);

  // The journal terminates the fragment before its first append, so the log is whole again; a later
  // read can no longer tell that line from a log someone edited, and it says so as a warning and not
  // a refusal. The events after it are still the record, which is the point of terminating it.
  const { state } = manifestAndState(root, stamp);
  assert.equal(state.warnings.length, 1);
  assert.equal(state.warnings[0].kind, 'line');
  assert.equal(readFileSync(file, 'utf8').endsWith('\n'), true);
});

test('a resumed step is the seed the log recorded, not a second draw', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--limit', '1']);
  const stamp = onlyStamp(root);

  const { engine } = await render(root, ['resume']);
  assert.equal(engine.calls.submits.length, 1);
  // The submitted graph and the sidecar agree, and both agree with `plan`'s own seed for step 2.
  assert.equal(engine.calls.submits[0].noise.inputs.noise_seed, SECOND_SEED);
  const sidecar = JSON.parse(readFileSync(path.join(imagesDir(root, stamp), `${SECOND_IMAGE}.json`), 'utf8'));
  assert.equal(sidecar.seed, SECOND_SEED);
  assert.equal(sidecar.name, 'a cream knit sweater');

  // A run the `--limit` closed is finished the same way a kill's log is: the fold decides, not the flag.
  const { manifest } = manifestAndState(root, stamp);
  assert.deepEqual(manifest.counts, { planned: 2, done: 2, failed: 0, skipped: 0 });
});

test('a graph edited between two runs stops the resume before the engine is asked', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--limit', '1']);
  const stamp = onlyStamp(root);
  const before = readEvents(eventsPath(root, stamp)).events;

  const text = read(root, 'graphs/flux2.json');
  const edited = text.replace('"filename_prefix": "calotype"', '"filename_prefix": "elsewhere"');
  assert.notEqual(edited, text, 'the graph edit has to change a byte');
  write(root, { 'graphs/flux2.json': edited });

  const { code, err, engine } = await render(root, ['resume']);
  assert.equal(code, 3);
  assert.match(
    err.join('\n'),
    /graphs\/flux2\.json changed since runs\/[^/]+\/run\.json was written \(sha256 [0-9a-f]{12} -> [0-9a-f]{12}\)/,
  );
  // The refusal is before the first socket and before the first line: nothing was asked, nothing appended.
  assert.equal(engine.calls.stats, 0);
  assert.equal(engine.calls.submits.length, 0);
  assert.deepEqual(readEvents(eventsPath(root, stamp)).events, before);
});

test('a template, a grid or a profile edited between two runs is a different edition', async (t) => {
  const cases = [
    // A sentence after the body is a different prompt, so it is a different edition and not a comment.
    { file: 'templates/smoke.md', change: (text) => `${text}\nrender it warm.\n` },
    { file: 'vars/example.csv', change: (text) => `${text}a linen shirt,pine\n` },
    { file: 'profiles/klein-4b-fp8.json', change: (text) => text.replace('"steps": 4', '"steps": 8') },
  ];

  for (const { file, change } of cases) {
    const root = await project(t);
    await render(root, ['run', '--limit', '1']);
    const text = read(root, file);
    const edited = change(text);
    assert.notEqual(edited, text, `${file} has to change a byte`);
    write(root, { [file]: edited });

    const { code, err, engine } = await render(root, ['resume']);
    assert.equal(code, 3, file);
    assert.ok(err.join('\n').includes(`${file} changed since`), `${file}: ${err.join('\n')}`);
    assert.equal(engine.calls.submits.length, 0, file);
  }
});

test('a profile note is prose, so a resume does not refuse it', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--limit', '1']);
  const text = read(root, 'profiles/klein-4b-fp8.json');
  const noted = text.replace('"license"', '"note": "tried on a 3060",\n  "license"');
  assert.notEqual(noted, text);
  write(root, { 'profiles/klein-4b-fp8.json': noted });

  // The manifest compares the profile's render `hash` and not its bytes, so a comment between two
  // runs is not a different edition (D1) - the same rule that keeps a note from reseeding a render.
  const { code, out, engine } = await render(root, ['resume']);
  assert.equal(code, 0);
  assert.equal(engine.calls.submits.length, 1);
  assert.match(out.join('\n'), /2 planned, 2 done/);
});

test('a finished run has nothing to resume, and its log is left alone', async (t) => {
  const root = await project(t);
  await render(root);
  const stamp = onlyStamp(root);
  const before = readEvents(eventsPath(root, stamp)).events;

  const { code, err, engine } = await render(root, ['resume']);
  assert.equal(code, 3);
  assert.match(err.join('\n'), /calls 2 of 2 steps done and 0 skipped - there is nothing to resume/);
  assert.equal(engine.calls.stats, 0);
  assert.deepEqual(readEvents(eventsPath(root, stamp)).events, before);
});

test('resume reads --run, and refuses a flag of run that it does not read', async (t) => {
  const root = await project(t);
  const none = await render(root, ['resume']);
  assert.equal(none.code, 3);
  assert.match(none.err.join('\n'), /no runs in runs\/ - a run writes one under its stamp, and resume has nothing to finish/);

  await render(root, ['run', '--limit', '1']);
  const stamp = onlyStamp(root);

  // `--limit` is `run`'s flag and the edition is already chosen: a resume re-choosing it would be a
  // second run under the first run's stamp (D2).
  const limited = await render(root, ['resume', '--limit', '1']);
  assert.equal(limited.code, 3);
  assert.match(limited.err.join('\n'), /--limit is a flag of run, not of resume/);

  const named = await render(root, ['resume', '--run', stamp]);
  assert.equal(named.code, 0);
  assert.equal(named.engine.calls.submits.length, 1);

  const wrong = await render(root, ['resume', '--run', 'nonesuch']);
  assert.equal(wrong.code, 3);
  assert.match(wrong.err.join('\n'), /no run "nonesuch" \(have: /);
});

test('an engine that finishes an edition started on another one is named, and the manifest keeps the first', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--limit', '1'], { engine: scriptedEngine({ version: '0.3.60' }) });
  const stamp = onlyStamp(root);

  const { code, out } = await render(root, ['resume'], { engine: scriptedEngine({ version: '0.3.61' }) });
  assert.equal(code, 0);
  assert.match(out.join('\n'), /warn {2}the engine is 0\.3\.61 and runs\/[^/]+\/run\.json says 0\.3\.60/);
  assert.match(out.join('\n'), /the seeds are held and the pixels are not \(D8\)/);
  // The version is the one the run began on: an upgrade between two halves is the machine's business,
  // and rewriting the record would hide that the edition has two of them (D8).
  assert.equal(JSON.parse(readFileSync(runJsonPath(root, stamp), 'utf8')).engine.version, '0.3.60');
});
