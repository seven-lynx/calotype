// `run.csv` is the fold in a spreadsheet, so these tests write the log the way a run writes one -
// through the journal, one event at a time - and then read the file beside it: the header, the rows,
// and the bytes they were written as.
//
// One of them writes the images a run would have left and then empties `images/` on purpose: the
// report is folded from the log and the directory is never listed, so an edition whose images are gone
// exports the same four lines. Nothing here has a `calotype.json`, an engine that answers, or a `fetch`
// that returns: the verb reads one file and writes one, and a test that handed it a working engine
// could not tell whether it asked.

import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import test from 'node:test';

import { main } from '../src/cli.js';
import { openJournal } from '../src/journal.js';
import { imageName } from '../src/naming.js';
import { eventsPath, imagesDir, runDir } from '../src/paths.js';
import { PNG_MAGIC, writeShot } from '../src/shots.js';
import { fakeEngine } from './fake-engine.js';
import { fastClock, makeRoot, read, remove } from './tree.js';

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

/** `main`, with an engine and a fetch that both throw if the verb reaches for either. */
async function report(root, argv = ['run.csv']) {
  const { streams, out, err } = capture();
  const engine = fakeEngine();
  const code = await main(argv, streams, root, { engine, fetch: noFetch });
  return { code, out, err, engine };
}

/** The three rows `init`'s own template and grid make, as the names a render would have built. */
const ROWS = [
  { step: 1, row: 'a matte black coffee tumbler', seed: 665593907688707 },
  { step: 2, row: 'a cream knit sweater', seed: 3760414491458818 },
  { step: 3, row: 'a brass desk lamp', seed: 1234567890 },
];

/** A finished three-step run: what the log of an edition holds once every image is on disk. */
function three(stamp = STAMP) {
  const events = [{ type: 'run.start', stamp, planned: ROWS.length }];
  for (const { step, row, seed } of ROWS) {
    const name = imageName({ step, row: { name: row }, seed });
    events.push({ type: 'step.start', step, seed });
    events.push({ type: 'step.done', step, seed, ms: 1200, image: `${name}.png`, sha256: 'a'.repeat(64) });
  }
  events.push({ type: 'run.end' });
  return events;
}

/** The file the three-step log exports, so two tests can say "the same lines" and mean the bytes. */
const THREE_TABLE = [
  'step,name,seed,status,image,sidecar',
  '0001,a-matte-black-coffee-tumbler,665593907688707,done,0001__a-matte-black-coffee-tumbler__s665593907688707.png,0001__a-matte-black-coffee-tumbler__s665593907688707.json',
  '0002,a-cream-knit-sweater,3760414491458818,done,0002__a-cream-knit-sweater__s3760414491458818.png,0002__a-cream-knit-sweater__s3760414491458818.json',
  '0003,a-brass-desk-lamp,1234567890,done,0003__a-brass-desk-lamp__s1234567890.png,0003__a-brass-desk-lamp__s1234567890.json',
  '',
].join('\n');

test('run.csv is the fold, in a spreadsheet', async (t) => {
  const root = logged(project(t), three());
  const { code, out, err, engine } = await report(root);

  assert.equal(code, 0);
  assert.deepEqual(err, []);
  assert.equal(engine.calls.stats, 0);
  assert.deepEqual(out, [`wrote   runs/${STAMP}/run.csv - 3 steps`]);
  assert.equal(read(root, `runs/${STAMP}/run.csv`), THREE_TABLE);
  assert.equal(THREE_TABLE.trimEnd().split('\n').length, 4, 'a header and one row per step');
});

test('a run whose images/ was emptied writes the same four lines', async (t) => {
  const root = logged(project(t), three());
  for (const { step, row, seed } of ROWS) {
    const name = imageName({ step, row: { name: row }, seed });
    writeShot({
      root,
      stamp: STAMP,
      name,
      bytes: Buffer.concat([PNG_MAGIC, Buffer.from(name, 'utf8')]),
      record: { name: row, step, seed },
    });
  }
  // The images a run left, taken away: the report is folded from the log, so it cannot notice.
  rmSync(imagesDir(root, STAMP), { recursive: true, force: true });

  const { code } = await report(root);
  assert.equal(code, 0);
  assert.equal(read(root, `runs/${STAMP}/run.csv`), THREE_TABLE);
});

test('a failed step is a row with what the log recorded and no image', async (t) => {
  const root = logged(project(t), [
    { type: 'run.start', stamp: STAMP, planned: 3 },
    { type: 'step.start', step: 1, seed: 42 },
    { type: 'step.done', step: 1, seed: 42, image: '0001__a-matte-black-coffee-tumbler__s42.png' },
    { type: 'step.start', step: 2, seed: 43 },
    { type: 'step.fail', step: 2, seed: 43, error: 'execution_error: node 7 blew up' },
  ]);

  const { code } = await report(root);
  assert.equal(code, 0);
  assert.deepEqual(read(root, `runs/${STAMP}/run.csv`).trimEnd().split('\n'), [
    'step,name,seed,status,image,sidecar',
    '0001,a-matte-black-coffee-tumbler,42,done,0001__a-matte-black-coffee-tumbler__s42.png,0001__a-matte-black-coffee-tumbler__s42.json',
    // The log records the seed and the outcome of the step it lost, and no file: the name is blank
    // because nothing in the record says it, and the row exists because the edition held the step.
    '0002,,43,failed,,',
    '0003,,,pending,,',
  ]);
});

test('run.csv names the run status would report, and refuses a stamp it has not got', async (t) => {
  const empty = project(t);
  const nothing = await report(empty);
  assert.equal(nothing.code, 3);
  assert.deepEqual(nothing.err, [
    'FAIL  no runs in runs/ - a run writes one under its stamp, and there is nothing to export yet',
  ]);

  const root = logged(logged(project(t), three(STAMP), STAMP), three(LATER), LATER);
  const chosen = await report(root, ['run.csv', '--run', STAMP]);
  assert.equal(chosen.code, 0);
  assert.deepEqual(chosen.out, [`wrote   runs/${STAMP}/run.csv - 3 steps`]);

  const unknown = await report(root, ['run.csv', '--run', '2026-01-01T00-00-00-000Z']);
  assert.equal(unknown.code, 3);
  assert.match(unknown.err.join('\n'), /no run "2026-01-01T00-00-00-000Z"/);
});

test('run.csv writes the one file and appends no event to the record it read', async (t) => {
  const root = logged(project(t), three());
  const { code } = await report(root);

  assert.equal(code, 0);
  // The record of a run is what the run wrote: a report that logged its own reading would turn the
  // log into a diary of who looked at it.
  assert.deepEqual(readdirSync(runDir(root, STAMP)).sort(), ['events.jsonl', 'run.csv']);
});
