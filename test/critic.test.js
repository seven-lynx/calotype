// `critic` is the one verb whose reader is a model looking at pixels, so this suite pins the request it makes
// and the page it leaves: one call per image the log calls done, the sentence the sidecar recorded inside
// that call, and a `critic.md` beside the log with a section per image. Every answer below is a `Response`
// built here, so no port, no model and no GPU is involved.
//
// Two boundaries are worth as much as the request body. The images come from the fold and never from
// `images/`, so a PNG an interrupted render left behind cannot become a section - the rule `run.csv` already
// holds for its rows. And a review appends no event: it is a reading of the run, so the log after it is the
// log before it, byte for byte, which is what lets `status`, `verify` and a second `critic` agree about the
// same edition.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../src/cli.js';
import { openJournal } from '../src/journal.js';
import { imageName } from '../src/naming.js';
import { criticPath, eventsPath, imagePath, runDir } from '../src/paths.js';
import { PNG_MAGIC, writeShot } from '../src/shots.js';
import { fastClock, makeRoot, read, remove, write } from './tree.js';

const STAMP = '2026-12-02T14-31-08-123Z';
const LATER = '2026-12-02T15-00-00-000Z';

/** The two rows `init`'s own template and grid make, with the sentence a sidecar records for each. */
const ROWS = [
  { step: 1, row: 'a matte black coffee tumbler', seed: 665593907688707, prompt: 'a matte black coffee tumbler on an oak desk' },
  { step: 2, row: 'a cream knit sweater', seed: 3760414491458818, prompt: 'a cream knit sweater on a slate counter' },
];

function capture() {
  const out = [];
  const err = [];
  return {
    streams: { out: (line = '') => out.push(line), err: (line = '') => err.push(line) },
    out,
    err,
  };
}

/** A project holding `files` and nothing else: with no `calotype.json` the defaults are what a verb reads. */
function project(t, files = {}) {
  const root = write(makeRoot(), files);
  t.after(() => remove(root));
  return root;
}

/** A run, written the way a run writes one: through the journal, one event at a time. */
function logged(root, events, stamp = STAMP) {
  mkdirSync(runDir(root, stamp), { recursive: true });
  const journal = openJournal({ file: eventsPath(root, stamp), clock: fastClock() });
  for (const event of events) journal.append(event);
  journal.close();
  return root;
}

/** The stem `naming.js` builds for one row, which is the name the image, the sidecar and the log share. */
function stemOf(one) {
  return imageName({ step: one.step, row: { name: one.row }, seed: one.seed });
}

/**
 * A run whose log calls the first `doneUpTo` rows done, with every image and sidecar written through
 * `shots.js` - so the review reads a tree a run could have left rather than a fixture that agrees with it by
 * construction. A `doneUpTo` short of the last row is the shape a stopped edition has: an image for a step
 * the log never finished is on disk, and it is not part of the edition.
 */
function painted(root, { steps = ROWS, doneUpTo = steps.length, stamp = STAMP } = {}) {
  const events = [{ type: 'run.start', stamp, planned: steps.length }];
  for (const one of steps) {
    const stem = stemOf(one);
    const shot = writeShot({
      root,
      stamp,
      name: stem,
      bytes: Buffer.concat([PNG_MAGIC, Buffer.from(stem, 'utf8')]),
      record: { name: one.row, step: one.step, seed: one.seed, prompt: one.prompt, vars: {} },
    });
    events.push({ type: 'step.start', step: one.step, seed: one.seed });
    if (one.step > doneUpTo) continue;
    events.push({ type: 'step.done', step: one.step, seed: one.seed, ms: 900, image: `${stem}.png`, sha256: shot.sha256 });
  }
  if (doneUpTo === steps.length) events.push({ type: 'run.end' });
  return logged(root, events, stamp);
}

/**
 * A sidecar that answers every vision call with a review naming the prompt it was shown. `calls` is what the
 * request bodies were, which is how a test reads the model, the sentence and the image without a server: the
 * body is the only place any of them is visible.
 */
function sidecar(answer = (body) => `Reviewed: ${body.messages.at(-1).content}`) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), body });
    return new Response(JSON.stringify({ message: { role: 'assistant', content: answer(body) } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch, calls };
}

test('critic writes one page: a section per done image, its prompt quoted, the review under it', async (t) => {
  const root = project(t);
  painted(root);
  const { streams, out } = capture();
  assert.equal(await main(['critic'], streams, root, { fetch: sidecar().fetch }), 0);

  const page = read(root, `runs/${STAMP}/critic.md`);
  assert.ok(page.startsWith(`# runs/${STAMP}/ at qwen3-vl:8b - 2 images\n`), 'the page does not name the run and the model');
  assert.match(page, /^## 0001 a matte black coffee tumbler$/m);
  assert.match(page, /^## 0002 a cream knit sweater$/m);
  assert.ok(page.indexOf('## 0001') < page.indexOf('## 0002'), 'the headings are not in step order');
  assert.ok(
    page.includes(
      '## 0001 a matte black coffee tumbler\n\n> a matte black coffee tumbler on an oak desk\n\n' +
        'Reviewed: a matte black coffee tumbler on an oak desk\n',
    ),
    'a section is not the heading, the quoted prompt and the review under it',
  );

  const text = out.join('\n');
  assert.match(text, /^critic {2}runs\/.+ at qwen3-vl:8b - 2 images$/m);
  assert.match(text, /^read runs\/.+0001__a-matte-black-coffee-tumbler__s\d+\.png {2}a matte black coffee tumbler$/m);
  assert.match(text, /^wrote {3}runs\/.+\/critic\.md$/m);
});

test('each image is one call, with the vision model, the recorded prompt and the bytes', async (t) => {
  const root = project(t);
  painted(root);
  const fake = sidecar();
  assert.equal(await main(['critic'], capture().streams, root, { fetch: fake.fetch }), 0);

  assert.equal(fake.calls.length, 2, 'one call per done image is the whole verb');
  assert.equal(fake.calls[0].url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(fake.calls[0].body.model, 'qwen3-vl:8b');
  assert.equal(fake.calls[0].body.stream, false);
  const shown = fake.calls[0].body.messages.at(-1);
  assert.equal(shown.content, ROWS[0].prompt, "the prompt is the sidecar's, and not the row's name");
  assert.equal(shown.images[0], readFileSync(imagePath(root, STAMP, stemOf(ROWS[0]))).toString('base64'));
  assert.match(fake.calls[0].body.messages[0].content, /never write "no"/, 'the instruction is not the system message');
  assert.equal(fake.calls[1].body.messages.at(-1).content, ROWS[1].prompt);
});

test('a step the log never finished is not reviewed, even though its PNG is in images/', async (t) => {
  const root = project(t);
  painted(root, { doneUpTo: 1 });
  const fake = sidecar();
  assert.equal(await main(['critic'], capture().streams, root, { fetch: fake.fetch }), 0);

  assert.equal(fake.calls.length, 1, 'the image of a step the log never finished was sent to the model');
  const page = read(root, `runs/${STAMP}/critic.md`);
  assert.match(page, /^## 0001 /m);
  assert.doesNotMatch(page, /^## 0002 /m);
  assert.ok(page.includes('- 1 image\n'), 'the page counts an image the log does not call done');
});

test('a run with nothing done prints skip, exits 0 and writes no page', async (t) => {
  const root = project(t);
  painted(root, { doneUpTo: 0 });
  const fake = sidecar();
  const { streams, out } = capture();
  assert.equal(await main(['critic'], streams, root, { fetch: fake.fetch }), 0);

  assert.match(out.join('\n'), /^skip runs\/.+ {2}no step is done, so there is no image to review$/m);
  assert.equal(fake.calls.length, 0, 'a run with nothing done asked the model anyway');
  assert.equal(existsSync(criticPath(root, STAMP)), false, 'a page with no section was written');
});

test('a sidecar that is down exits 2, and the review writes nothing', async (t) => {
  const root = project(t);
  painted(root);
  const { streams, err } = capture();
  const down = async () => {
    throw new TypeError('fetch failed');
  };
  assert.equal(await main(['critic'], streams, root, { fetch: down }), 2);
  assert.match(err.join('\n'), /^FAIL {2}ollama unreachable at http:\/\/127\.0\.0\.1:11434\/api\/chat: fetch failed$/m);
  assert.equal(existsSync(criticPath(root, STAMP)), false, 'a review that never answered left a page');
});

test('a sidecar that answered 500, or answered nothing at all, exits 2 too', async (t) => {
  const root = project(t);
  painted(root);

  const failing = capture();
  const refused = async () => new Response('{"error":"model not found"}', { status: 500 });
  assert.equal(await main(['critic'], failing.streams, root, { fetch: refused }), 2);
  assert.match(failing.err.join('\n'), /ollama answered 500 at \/api\/chat/);

  const silent = capture();
  const nothing = async () => new Response(JSON.stringify({ message: { role: 'assistant', content: '' } }), { status: 200 });
  assert.equal(await main(['critic'], silent.streams, root, { fetch: nothing }), 2);
  assert.match(silent.err.join('\n'), /no message content/);
  assert.equal(existsSync(criticPath(root, STAMP)), false);
});

test('the model is ollama.visionModel, and the url beside it survives the merge', async (t) => {
  const root = project(t, {
    'calotype.json': `${JSON.stringify({ ollama: { url: 'http://127.0.0.1:9999', visionModel: 'llava:13b' } }, null, 2)}\n`,
  });
  painted(root);
  const fake = sidecar();
  assert.equal(await main(['critic'], capture().streams, root, { fetch: fake.fetch }), 0);
  assert.equal(fake.calls[0].url, 'http://127.0.0.1:9999/api/chat', 'ollama.url did not survive the merge');
  assert.equal(fake.calls[0].body.model, 'llava:13b');
});

test('a calotype.json that names no vision model is a plan error naming the key', async (t) => {
  const root = project(t, { 'calotype.json': '{"ollama":{"visionModel":"  "}}\n' });
  painted(root);
  const fake = sidecar();
  const { streams, err } = capture();
  assert.equal(await main(['critic'], streams, root, { fetch: fake.fetch }), 3);
  assert.match(err.join('\n'), /names no ollama\.visionModel/);
  assert.equal(fake.calls.length, 0, 'a model with no name was asked anyway');
  assert.equal(existsSync(criticPath(root, STAMP)), false);
});

test('--run chooses the edition, and a stamp nobody wrote is refused', async (t) => {
  const root = project(t);
  painted(root);
  painted(root, { stamp: LATER });
  const fake = sidecar();
  assert.equal(await main(['critic', '--run', STAMP], capture().streams, root, { fetch: fake.fetch }), 0);
  assert.ok(existsSync(criticPath(root, STAMP)), 'the run that was named got no page');
  assert.equal(existsSync(criticPath(root, LATER)), false, 'the review landed in a run that was not named');

  const missing = capture();
  const absent = '2026-01-01T00-00-00-000Z';
  assert.equal(await main(['critic', '--run', absent], missing.streams, root, { fetch: fake.fetch }), 3);
  assert.match(missing.err.join('\n'), /no run "2026-01-01T00-00-00-000Z" \(have: /);

  const escape = capture();
  assert.equal(await main(['critic', '--run', '../elsewhere'], escape.streams, root, { fetch: fake.fetch }), 3);
  assert.match(escape.err.join('\n'), /--run takes a stamp, not a path/);
});

test('a project with no run is refused before anything is asked', async (t) => {
  const root = project(t);
  const fake = sidecar();
  const { streams, err } = capture();
  assert.equal(await main(['critic'], streams, root, { fetch: fake.fetch }), 3);
  assert.match(err.join('\n'), /no runs in runs\/ - a run writes one under its stamp, and there is nothing to review yet/);
  assert.equal(existsSync(path.join(root, 'runs')), false, 'a project with no run grew a runs/ directory');
  assert.equal(fake.calls.length, 0);
});

test('a done step without its image is a hole: exit 3, and no answer is bought', async (t) => {
  const root = project(t);
  painted(root);
  rmSync(imagePath(root, STAMP, stemOf(ROWS[1])));
  const fake = sidecar();
  const { streams, err } = capture();
  assert.equal(await main(['critic'], streams, root, { fetch: fake.fetch }), 3);

  const text = err.join('\n');
  assert.match(text, /0002__a-cream-knit-sweater__s\d+\.png is missing, and the log calls step 0002 done/);
  assert.match(text, /critic reviews the edition the record describes, or none of it/);
  assert.equal(fake.calls.length, 0, 'an answer was bought for an edition with a hole in it');
  assert.equal(existsSync(criticPath(root, STAMP)), false);
});

test('a sidecar that records no prompt leaves nothing to read the image against', async (t) => {
  const root = project(t);
  const [one] = ROWS;
  const stem = stemOf(one);
  writeShot({
    root,
    stamp: STAMP,
    name: stem,
    bytes: Buffer.concat([PNG_MAGIC, Buffer.from('blank', 'utf8')]),
    record: { name: one.row, step: one.step, seed: one.seed, prompt: '   ', vars: {} },
  });
  logged(root, [
    { type: 'run.start', stamp: STAMP, planned: 1 },
    { type: 'step.start', step: one.step, seed: one.seed },
    { type: 'step.done', step: one.step, seed: one.seed, ms: 900, image: `${stem}.png` },
  ]);

  const fake = sidecar();
  const { streams, err } = capture();
  assert.equal(await main(['critic'], streams, root, { fetch: fake.fetch }), 3);
  assert.match(err.join('\n'), /records no prompt, so there is nothing to read the image against/);
  assert.equal(fake.calls.length, 0);
});

test('a review appends no event: the log is the same bytes afterwards', async (t) => {
  const root = project(t);
  painted(root);
  const before = read(root, `runs/${STAMP}/events.jsonl`);
  assert.equal(await main(['critic'], capture().streams, root, { fetch: sidecar().fetch }), 0);
  assert.equal(read(root, `runs/${STAMP}/events.jsonl`), before, 'the review wrote a line into the log it read');
  assert.ok(existsSync(criticPath(root, STAMP)), 'no page was written');
});
