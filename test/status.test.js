// `status` reports on a log that already exists, so these tests write the log the way a run writes
// one - through the journal, one event at a time - and then read the report: the exit code, the
// head, and the steps it names.
//
// Writing through `openJournal` rather than by hand matters: a hand-written line is a line this
// tool was never asked to read, and the seam between the writer and the report is what is under
// test. Nothing here has a `calotype.json`: `status` reads one file, and a verb that needed the
// config to report on a log would be refusing to say what the log says.

import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync } from 'node:fs';
import test from 'node:test';

import { main } from '../src/cli.js';
import { openJournal } from '../src/journal.js';
import { eventsPath, runDir } from '../src/paths.js';
import { fakeEngine } from './fake-engine.js';
import { fastClock, makeRoot, remove } from './tree.js';

const noFetch = async () => {
  throw new TypeError('fetch failed');
};

const STAMP = '2026-12-02T14-31-08-123Z';
const LATER = '2026-12-02T15-00-00-000Z';

function capture() {
  const out = [];
  const err = [];
  return {
    streams: { out: (line = '') => out.push(line), err: (line = '') => err.push(line) },
    out,
    err,
  };
}

function project(t) {
  const root = makeRoot();
  t.after(() => remove(root));
  return root;
}

/** A run, written the way a run writes one. */
function logged(root, events, stamp = STAMP) {
  mkdirSync(runDir(root, stamp), { recursive: true });
  const journal = openJournal({ file: eventsPath(root, stamp), clock: fastClock() });
  for (const event of events) journal.append(event);
  journal.close();
  return root;
}

/** `main`, with an engine that would throw if anything reached for it, and a fetch that would too. */
async function report(root, argv = ['status']) {
  const { streams, out, err } = capture();
  const engine = fakeEngine();
  const code = await main(argv, streams, root, { engine, fetch: noFetch });
  return { code, out, err, engine };
}

/** Six planned, three done: a run killed in the middle of its edition. */
const HALF = [
  { type: 'run.start', stamp: STAMP, planned: 6 },
  { type: 'step.start', step: 1 },
  { type: 'step.done', step: 1, seed: 42, image: '0001__a__s42.png' },
  { type: 'step.start', step: 2 },
  { type: 'step.done', step: 2, seed: 43, image: '0002__b__s43.png' },
  { type: 'step.start', step: 3 },
  { type: 'step.done', step: 3, seed: 44, image: '0003__c__s44.png' },
];

/**
 * The same edition closed by `--limit`: the run ended and four of the six steps are a `resume`'s. It is
 * the log `docs/guide.md:112-114` printed as `status  done` until a partial edition had a word.
 */
const LIMITED = [...HALF, { type: 'run.end' }];

/**
 * The same edition after `run --skip 4`: a step the operator decided against, which is neither a
 * pending step nor a `resume`'s work. The fold knows the word (`src/state.js:19`), the column prints
 * it (`src/status.js:80`) and this is the log that shows the two agreeing.
 */
const SKIPPED = [...HALF, { type: 'step.skip', step: 4 }, { type: 'run.end' }];

test('status on a half-finished run names the 3 remaining steps and exits 0', async (t) => {
  const root = logged(project(t), HALF);
  const { code, out, err, engine } = await report(root);

  assert.equal(code, 0);
  assert.deepEqual(err, []);
  assert.equal(engine.calls.stats, 0);
  assert.deepEqual(out, [
    `run     ${STAMP}`,
    'status  running',
    'counts  6 planned, 3 done, 0 failed, 0 skipped, 3 remaining',
    '',
    'step  status     file',
    '0001  done       0001__a__s42.png',
    '0002  done       0002__b__s43.png',
    '0003  done       0003__c__s44.png',
    '0004  pending',
    '0005  pending',
    '0006  pending',
  ]);
});

test('a run that ended over a half edition reads partial, in text and in --json', async (t) => {
  const root = logged(project(t), LIMITED);
  const { code, out, err } = await report(root);

  assert.equal(code, 0);
  assert.deepEqual(err, []);
  assert.equal(out[1], 'status  partial');
  assert.equal(out[2], 'counts  6 planned, 3 done, 0 failed, 0 skipped, 3 remaining');
  assert.equal(out.includes('0006  done'), false);

  // The document a script reads carries the same distinction, because a script cannot ask a question
  // the page was written to answer.
  const other = logged(project(t), LIMITED);
  const document = JSON.parse((await report(other, ['status', '--json'])).out.join('\n'));
  assert.equal(document.status, 'partial');
  assert.equal(document.counts.pending, 3);
});

test('a skipped step is its own count and its own word in the step column', async (t) => {
  const root = logged(project(t), SKIPPED);
  const { code, out, err } = await report(root);

  assert.equal(code, 0);
  assert.deepEqual(err, []);
  // Three rendered, one decided against, two still waiting: a skip is a decision, and a count that
  // folded it into `pending` would send the operator to a `resume` the verb will not render.
  assert.equal(out[1], 'status  partial');
  assert.equal(out[2], 'counts  6 planned, 3 done, 0 failed, 1 skipped, 2 remaining');
  assert.match(out.join('\n'), /^0004 {2}skipped$/m);

  const other = logged(project(t), SKIPPED);
  const document = JSON.parse((await report(other, ['status', '--json'])).out.join('\n'));
  assert.deepEqual(document.counts, { planned: 6, done: 3, failed: 0, skipped: 1, underway: 0, pending: 2 });
  assert.deepEqual(document.steps[3], { step: 4, status: 'skipped' });
});

test('a resumed run is one line under the same head, not a second report', async (t) => {
  const root = logged(project(t), [...HALF, { type: 'run.resume' }, { type: 'step.start', step: 4 }]);
  const { code, out } = await report(root);

  assert.equal(code, 0);
  assert.equal(out.filter((line) => line.startsWith('run ')).length, 1);
  assert.equal(out.filter((line) => line.startsWith('status')).length, 1);
  assert.equal(
    out.some((line) => /resume|picked up|second/i.test(line)),
    false,
  );
  assert.equal(out[2], 'counts  6 planned, 3 done, 0 failed, 0 skipped, 1 in flight, 2 remaining');
  assert.match(out.join('\n'), /^0004 {2}started$/m);
});

test('the newest run is the one reported, and --run names another', async (t) => {
  const root = logged(project(t), HALF, STAMP);
  logged(root, [{ type: 'run.start', stamp: LATER, planned: 1 }, { type: 'step.done', step: 1 }], LATER);

  assert.equal((await report(root)).out[0], `run     ${LATER}`);
  assert.equal((await report(root, ['status', '--run', STAMP])).out[0], `run     ${STAMP}`);
});

test('a --run that names no run, or a path, is a plan error that lists what exists', async (t) => {
  const root = logged(project(t), HALF);

  const missing = await report(root, ['status', '--run', 'nope']);
  assert.equal(missing.code, 3);
  assert.match(missing.err.join('\n'), /no run "nope" \(have: 2026-12-02T14-31-08-123Z\)/);

  const path = await report(root, ['status', '--run', '../elsewhere']);
  assert.equal(path.code, 3);
  assert.match(path.err.join('\n'), /--run takes a stamp, not a path/);
});

test('a project with no runs is a plan error, not an empty report', async (t) => {
  const { code, out, err } = await report(project(t));
  assert.equal(code, 3);
  assert.deepEqual(out, []);
  assert.match(err.join('\n'), /no runs in runs\/ - a run writes one under its stamp/);
});

test('status --json is a document: the same bytes twice, and one version to read', async (t) => {
  const root = logged(project(t), HALF);
  const first = await report(root, ['status', '--json']);
  const second = await report(root, ['status', '--json']);

  assert.equal(first.code, 0);
  assert.deepEqual(first.out, second.out);
  const document = JSON.parse(first.out.join('\n'));
  assert.equal(document.version, 1);
  assert.equal(document.run, STAMP);
  assert.equal(document.status, 'running');
  assert.deepEqual(document.counts, { planned: 6, done: 3, failed: 0, skipped: 0, underway: 0, pending: 3 });
  assert.equal(document.nextSeq, HALF.length + 1);
  assert.deepEqual(
    document.steps.map((step) => [step.step, step.status]),
    [
      [1, 'done'],
      [2, 'done'],
      [3, 'done'],
      [4, 'pending'],
      [5, 'pending'],
      [6, 'pending'],
    ],
  );
  assert.deepEqual(document.warnings, []);
});

test('a torn last line is a warn, and the report is still made', async (t) => {
  const root = logged(project(t), HALF);
  appendFileSync(eventsPath(root, STAMP), '{"v":1,"ts":"2026');

  const { code, out } = await report(root);
  assert.equal(code, 0);
  assert.match(
    out.join('\n'),
    new RegExp(`warn {2}runs/${STAMP}/events\\.jsonl:8 is not a whole line`),
  );
});

test('a failed step is named with its reason, and the run is failed', async (t) => {
  const root = logged(project(t), [
    { type: 'run.start', stamp: STAMP, planned: 2 },
    { type: 'step.fail', step: 1, error: 'engine answered 500 at /prompt: bad node' },
  ]);

  const { code, out } = await report(root);
  assert.equal(code, 0);
  assert.equal(out[1], 'status  failed');
  assert.match(out.join('\n'), /^FAIL {2}0001 {2}engine answered 500 at \/prompt: bad node$/m);
});

test('status is in the help, because it works', async (t) => {
  const { code, out } = await report(project(t), ['help']);
  assert.equal(code, 0);
  const text = out.join('\n');
  assert.match(text, /calotype status \[--run STAMP\]/);
  assert.match(text, /--json/);
});
