// `run` is the verb that spends the card, so these tests read what it leaves behind rather than what
// it printed: two images and two sidecars on a fake engine, a manifest whose counts are the log's
// fold, and an image that is on disk before the event that claims it.
//
// No engine, no port, no GPU: `engine` answers from a script and `fetch` answers `/view` with the
// bytes of a PNG this file built, so the two seams a render has are both in the suite's hands. The
// clock is `fastClock`, which is what lets a poll loop and a thirty-minute deadline cost nothing.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../src/cli.js';
import { readEvents } from '../src/journal.js';
import { eventsPath, imagesDir, runJsonPath, runsDir } from '../src/paths.js';
import { PNG_MAGIC, sha256 } from '../src/shots.js';
import { emptyState, fold } from '../src/state.js';
import { PROFILE, fastClock, makeRoot, remove, write } from './tree.js';

/** The seed and the prompt `init`'s own template and grid resolve to, pinned by `test/plan.test.js`. */
const FIRST_SEED = 665593907688707;
const FIRST_PROMPT = 'a matte black coffee tumbler on a weathered oak desk, soft window light, 35mm film, no text overlays';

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
 * An engine that finishes every prompt, or refuses the ones `answer` names. The image it reports is
 * named after the prompt, so two steps of one edition resolve to two different bodies.
 */
function scriptedEngine({ answer = () => 'done' } = {}) {
  const calls = { stats: 0, submits: [], histories: [] };
  return {
    baseUrl: 'http://127.0.0.1:8188',
    calls,
    async stats() {
      calls.stats += 1;
      return { version: '0.3.60', devices: [], vramTotal: 0, vramFree: 0 };
    },
    async submit(prompt) {
      calls.submits.push(prompt);
      return { promptId: `prompt-${calls.submits.length}`, number: calls.submits.length };
    },
    async history(promptId) {
      calls.histories.push(promptId);
      const step = Number(promptId.slice('prompt-'.length));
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
  assert.deepEqual(landed.images, [
    '0001__a-matte-black-coffee-tumbler__s665593907688707.png',
    '0002__a-cream-knit-sweater__s3760414491458818.png',
  ]);
  assert.deepEqual(landed.sidecars, [
    '0001__a-matte-black-coffee-tumbler__s665593907688707.json',
    '0002__a-cream-knit-sweater__s3760414491458818.json',
  ]);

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
});

test('the sidecar beside an image is the record of that image, and its sha256 is the bytes on disk', async (t) => {
  const root = await project(t);
  await render(root, ['run', '--limit', '1']);
  const stamp = onlyStamp(root);
  const name = '0001__a-matte-black-coffee-tumbler__s665593907688707';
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
  assert.equal(graph.unet.inputs.unet_name, 'flux2-klein-4b-fp8.safetensors');
  assert.equal(graph.vae.inputs.vae_name, 'flux2-vae.safetensors');

  // Two steps are two prompts: the loaded file is read once and filled per step, not submitted as is.
  assert.notEqual(engine.calls.submits[1].positive.inputs.text, FIRST_PROMPT);
  assert.notEqual(engine.calls.submits[1].noise.inputs.noise_seed, FIRST_SEED);
});

test('a render key the graph declares nowhere is named before the first image', async (t) => {
  const root = await project(t);
  const { out } = await render(root);
  // `init` writes `scheduler: simple` and Flux2Scheduler has no such input, so two values of the key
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
