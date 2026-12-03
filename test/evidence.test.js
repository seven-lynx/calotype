// `run.csv` is the fold in a spreadsheet, so these tests write the log the way a run writes one -
// through the journal, one event at a time - and then read the file beside it: the header, the rows,
// and the bytes they were written as.
//
// One of them writes the images a run would have left and then empties `images/` on purpose: the
// report is folded from the log and the directory is never listed, so an edition whose images are gone
// exports the same four lines. Nothing here has a `calotype.json`, an engine that answers, or a `fetch`
// that returns: the verb reads one file and writes one, and a test that handed it a working engine
// could not tell whether it asked.
//
// `export` is held to the same rule from the other side. A run stopped two images into three leaves a
// PNG on disk for the third - a stray from an interrupted render, written here on purpose - and the
// copy must not take it, because the log never called that step done. The refusals are where the verb
// earns its keep: a target that already holds files, a done step whose image is gone, a project with
// no run, a run with nothing done. Each one is read as an exit code and as the sentence a person
// meets, so a refusal that quietly copied less would fail here rather than in someone's hands.
//
// `verify` is the one test group whose fixture cannot lie about a hash. `three()` records `'a'` sixty
// four times, which is fine for a report that copies the string and useless for a verb that compares
// it with the bytes, so `painted()` writes the shots through `writeShot` and records the digest it
// returns - the same call `run.js` makes. The tampering is a flipped byte rather than a shorter file,
// so the length still agrees and the test can say which of the two records caught it.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../src/cli.js';
import { openJournal } from '../src/journal.js';
import { imageName } from '../src/naming.js';
import { eventsPath, imagePath, imagesDir, runDir, sidecarPath } from '../src/paths.js';
import { PNG_MAGIC, writeShot } from '../src/shots.js';
import { fakeEngine } from './fake-engine.js';
import { fastClock, makeRoot, read, remove, write } from './tree.js';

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

/** The shot a run leaves for one row: the bytes under the name it built, and the record beside them. */
function shot(root, { step, row, seed }, stamp = STAMP) {
  const name = imageName({ step, row: { name: row }, seed });
  return writeShot({
    root,
    stamp,
    name,
    bytes: Buffer.concat([PNG_MAGIC, Buffer.from(name, 'utf8')]),
    record: { name: row, step, seed },
  });
}

/**
 * A finished run whose log records the digest of the bytes it wrote, in `run.js`'s order: the shot, then
 * the `step.done` that carries the `sha256` a verifier has to meet. `three()` writes `'a'` sixty four
 * times instead, which is a string no file on disk hashes to.
 */
function painted(root, rows = ROWS, stamp = STAMP) {
  const events = [{ type: 'run.start', stamp, planned: ROWS.length }];
  for (const { step, row, seed } of rows) {
    const { name, sha256: digest } = shot(root, { step, row, seed }, stamp);
    events.push({ type: 'step.start', step, seed });
    events.push({ type: 'step.done', step, seed, ms: 1200, image: `${name}.png`, sha256: digest });
  }
  events.push({ type: 'run.end' });
  return events;
}

/** Two steps done and a third the render never reached: the edition this step's `Done means:` describes. */
function unfinished(stamp = STAMP) {
  const events = [{ type: 'run.start', stamp, planned: ROWS.length }];
  for (const { step, row, seed } of ROWS.slice(0, 2)) {
    const name = imageName({ step, row: { name: row }, seed });
    events.push({ type: 'step.start', step, seed });
    events.push({ type: 'step.done', step, seed, ms: 1200, image: `${name}.png`, sha256: 'a'.repeat(64) });
  }
  return events;
}

/** The four files two done steps copy, spelled as `--out` holds them: flat, and a sidecar per image. */
function twoStepFiles(rows = ROWS.slice(0, 2)) {
  return rows
    .flatMap(({ step, row, seed }) => {
      const stem = imageName({ step, row: { name: row }, seed });
      return [`${stem}.json`, `${stem}.png`];
    })
    .sort();
}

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

const OUT = 'edition';

test('export copies the two done steps, and leaves the step the run never reached behind', async (t) => {
  const root = logged(project(t), unfinished());
  // Every row has a shot on disk, including the third: a copy that listed `images/` would take six.
  for (const row of ROWS) shot(root, row);

  const { code, out, err, engine } = await report(root, ['export', '--out', OUT]);

  assert.equal(code, 0);
  assert.deepEqual(err, []);
  // The log says which files and the disk only has to hold them, so nothing here asks an engine.
  assert.equal(engine.calls.stats, 0);
  assert.deepEqual(readdirSync(path.join(root, OUT)).sort(), twoStepFiles());
  assert.deepEqual(out, [`wrote   ${OUT} - 4 files from 2 of 3 steps`]);

  // A copy of the bytes the run wrote, not a second rendering of them.
  const [{ step, row, seed }] = ROWS;
  const stem = imageName({ step, row: { name: row }, seed });
  assert.deepEqual(
    readFileSync(path.join(root, OUT, `${stem}.png`)),
    readFileSync(imagePath(root, STAMP, stem)),
  );
});

test('a second export into the same DIR is refused, and the first one is left as it was', async (t) => {
  const root = logged(project(t), unfinished());
  for (const row of ROWS.slice(0, 2)) shot(root, row);
  assert.equal((await report(root, ['export', '--out', OUT])).code, 0);

  // A file the operator would notice: a merge that overwrote it would be the half edition this refuses.
  const tampered = `${OUT}/${twoStepFiles().find((name) => name.endsWith('.png'))}`;
  write(root, { [tampered]: 'tampered' });

  const second = await report(root, ['export', '--out', OUT]);

  assert.equal(second.code, 3);
  assert.deepEqual(second.err, [`FAIL  ${OUT} already holds 4 files - an edition is never merged into half of one`]);
  assert.equal(read(root, tampered), 'tampered');
});

test('a done step the disk does not hold refuses the export, and makes no target', async (t) => {
  const root = logged(project(t), unfinished());
  const [first, second] = ROWS;
  shot(root, first);
  const gone = shot(root, second).name;
  rmSync(imagePath(root, STAMP, gone));

  const { code, err } = await report(root, ['export', '--out', OUT]);

  assert.equal(code, 3);
  assert.deepEqual(err, [
    `FAIL  runs/${STAMP}/images/${gone}.png is missing, and the log calls step 0002 done - export copies a whole edition or none of it`,
  ]);
  // Every source was judged before the first byte, so there is no directory to mistake for an edition.
  assert.equal(existsSync(path.join(root, OUT)), false, 'a refused export leaves no target behind');
});

test('export names the run status would report, and refuses a stamp it has not got', async (t) => {
  // The later run holds no images, so the stamp an export takes is visible in whether it can copy.
  const root = logged(logged(project(t), unfinished(STAMP), STAMP), unfinished(LATER), LATER);
  for (const row of ROWS.slice(0, 2)) shot(root, row, STAMP);

  const older = await report(root, ['export', '--run', STAMP, '--out', OUT]);
  assert.equal(older.code, 0);
  assert.deepEqual(older.out, [`wrote   ${OUT} - 4 files from 2 of 3 steps`]);

  const newest = await report(root, ['export', '--out', 'newest']);
  assert.equal(newest.code, 3);
  assert.match(newest.err.join('\n'), new RegExp(`runs/${LATER}/images/.* is missing`));

  const unknown = await report(root, ['export', '--run', '2026-01-01T00-00-00-000Z', '--out', 'other']);
  assert.equal(unknown.code, 3);
  assert.match(unknown.err.join('\n'), /no run "2026-01-01T00-00-00-000Z"/);
});

test('export refuses a project with no run, a run with nothing done, and no DIR to land in', async (t) => {
  const nothing = await report(project(t), ['export', '--out', OUT]);
  assert.equal(nothing.code, 3);
  assert.deepEqual(nothing.err, [
    'FAIL  no runs in runs/ - a run writes one under its stamp, and there is nothing to export yet',
  ]);

  const started = logged(project(t), [
    { type: 'run.start', stamp: STAMP, planned: 3 },
    { type: 'step.start', step: 1, seed: 42 },
  ]);
  const noDone = await report(started, ['export', '--out', OUT]);
  assert.equal(noDone.code, 3);
  assert.deepEqual(noDone.err, [`FAIL  no step in runs/${STAMP}/ is done, and there is nothing to export yet`]);

  const noOut = await report(started, ['export']);
  assert.equal(noOut.code, 3);
  assert.deepEqual(noOut.err, ['FAIL  export needs --out DIR: the directory an edition is copied into']);
});

test('export writes outside the run and appends no event to the record it read', async (t) => {
  const root = logged(project(t), unfinished());
  for (const row of ROWS.slice(0, 2)) shot(root, row);

  const { code } = await report(root, ['export', '--out', OUT]);

  assert.equal(code, 0);
  // The run's directory is what the run wrote: a copy that logged itself would be a second author.
  assert.deepEqual(readdirSync(runDir(root, STAMP)).sort(), ['events.jsonl', 'images']);
});

test('verify re-hashes the three images a finished run left, and writes nothing', async (t) => {
  const root = project(t);
  logged(root, painted(root));

  const { code, out, err, engine } = await report(root, ['verify']);

  assert.equal(code, 0);
  assert.deepEqual(err, []);
  // The hash is on disk twice already, so nothing here asks an engine for a third opinion.
  assert.equal(engine.calls.stats, 0);
  assert.equal(out.length, 4, 'one line per image, and the summary under them');
  for (const [index, { step, row, seed }] of ROWS.entries()) {
    const stem = imageName({ step, row: { name: row }, seed });
    assert.match(out[index], new RegExp(`^ok {3}runs/[^/]+/images/${stem}\\.png {2}\\d+ bytes, sha256 [0-9a-f]{12}$`));
  }
  assert.equal(out[3], 'summary 3 images, 3 ok, 0 FAIL, 0 skip');
  // A check writes no event: the record of a run is what the run wrote, and a checker that appended to
  // it would be a second author.
  assert.deepEqual(readdirSync(runDir(root, STAMP)).sort(), ['events.jsonl', 'images']);
});

test('an edited byte in one PNG exits 1, naming the file and both sha256 prefixes', async (t) => {
  const root = project(t);
  logged(root, painted(root));

  const { step, row, seed } = ROWS[1];
  const stem = imageName({ step, row: { name: row }, seed });
  const where = `runs/${STAMP}/images/${stem}.png`;
  const file = imagePath(root, STAMP, stem);
  // One flipped byte, so the length still agrees and the hash is the only thing that can disagree.
  const edited = Buffer.from(readFileSync(file));
  edited[edited.length - 1] ^= 0xff;
  writeFileSync(file, edited);

  const { code, out, err } = await report(root, ['verify']);

  assert.equal(code, 1, 'a check that failed is exit 1');
  assert.deepEqual(err, []);
  const failed = out.filter((line) => line.startsWith('FAIL'));
  // Two records describe the pixel, so the byte that moved breaks two claims and each gets its line.
  assert.equal(failed.length, 2);
  assert.ok(failed[0].includes(where), 'the line names the file');
  assert.match(failed[0], /sha256 [0-9a-f]{12} is not the [0-9a-f]{12} its sidecar records$/);
  assert.ok(failed[1].includes(where));
  assert.match(failed[1], /sha256 [0-9a-f]{12} is not the [0-9a-f]{12} the log recorded$/);

  const [found, recorded] = [...failed[0].matchAll(/sha256 ([0-9a-f]{12}) is not the ([0-9a-f]{12})/g)][0].slice(1);
  assert.notEqual(found, recorded, 'the prefix on disk is not the one either record kept');
  assert.equal(out.filter((line) => line.includes('bytes on disk')).length, 0, 'the length never moved');
  assert.equal(out.filter((line) => line.startsWith('ok')).length, 2, 'the other two images still check out');
  assert.equal(out.at(-1), 'summary 3 images, 2 ok, 1 FAIL, 0 skip');
});

test('a done step whose image is gone is a hole and not a skip', async (t) => {
  const root = project(t);
  logged(root, painted(root));
  const { step, row, seed } = ROWS[2];
  const stem = imageName({ step, row: { name: row }, seed });
  rmSync(imagePath(root, STAMP, stem));

  const { code, out } = await report(root, ['verify']);

  assert.equal(code, 1);
  assert.deepEqual(out.filter((line) => line.startsWith('skip')), [], 'a file the record names and disk lacks is a hole');
  assert.equal(out.at(-2), `FAIL runs/${STAMP}/images/${stem}.png  is missing, and the log calls step 0003 done`);
  assert.equal(out.at(-1), 'summary 3 images, 2 ok, 1 FAIL, 0 skip');
});

test('the sidecar beside the image is checked, so a record that moved is a FAIL', async (t) => {
  const root = project(t);
  logged(root, painted(root));
  const { step, row, seed } = ROWS[0];
  const stem = imageName({ step, row: { name: row }, seed });
  const sidecar = sidecarPath(root, STAMP, stem);
  const record = JSON.parse(readFileSync(sidecar, 'utf8'));
  // A hand-edited record: the pixels and the log still agree, and the sidecar is the one thing that
  // moved, so it is the one thing the verb has to name.
  writeFileSync(sidecar, JSON.stringify({ ...record, bytes: record.bytes + 1 }));

  const { code, out } = await report(root, ['verify']);

  assert.equal(code, 1);
  assert.deepEqual(out.filter((line) => line.startsWith('FAIL')), [
    `FAIL runs/${STAMP}/images/${stem}.png  ${record.bytes} bytes on disk, and its sidecar records ${record.bytes + 1}`,
  ]);
  assert.equal(out.at(-1), 'summary 3 images, 2 ok, 1 FAIL, 0 skip');
});

test('verify compares the pixel with the sha256 the log recorded', async (t) => {
  const root = project(t);
  const { step, row, seed } = ROWS[0];
  const stem = imageName({ step, row: { name: row }, seed });
  // The image and the sidecar agree - they are the pair the run wrote - and the log records a digest
  // neither of them has: a record that drifted from the edition is the case only this check can see.
  const tampered = painted(root).map((event) =>
    event.type === 'step.done' && event.step === step ? { ...event, sha256: 'b'.repeat(64) } : event,
  );
  logged(root, tampered);
  const { sha256: onDisk } = JSON.parse(readFileSync(sidecarPath(root, STAMP, stem), 'utf8'));

  const { code, out } = await report(root, ['verify']);

  assert.equal(code, 1);
  assert.deepEqual(out.filter((line) => line.startsWith('FAIL')), [
    `FAIL runs/${STAMP}/images/${stem}.png  sha256 ${onDisk.slice(0, 12)} is not the bbbbbbbbbbbb the log recorded`,
  ]);
  assert.equal(out.at(-1), 'summary 3 images, 2 ok, 1 FAIL, 0 skip');
});

test('a step the log never calls done is not checked, and a run with nothing done is a skip', async (t) => {
  const root = project(t);
  // The same shape the export tests use: two steps done, and a third PNG on disk that the log never
  // called done. A verifier that listed `images/` would find it; this one reads the fold.
  logged(root, painted(root, ROWS.slice(0, 2)));
  shot(root, ROWS[2]);

  const two = await report(root, ['verify']);
  assert.equal(two.code, 0);
  assert.equal(two.out.length, 3, 'two images and the summary, and no line for the stray');
  assert.equal(two.out.at(-1), 'summary 2 images, 2 ok, 0 FAIL, 0 skip');

  const started = logged(project(t), [
    { type: 'run.start', stamp: STAMP, planned: 3 },
    { type: 'step.start', step: 1, seed: 42 },
  ]);
  const none = await report(started, ['verify']);
  // Nothing was checked, so nothing passed: `skip` is the word for a check that decided nothing.
  assert.equal(none.code, 0);
  assert.deepEqual(none.out, [
    `skip runs/${STAMP}/  no step is done, so there is no pixel to check`,
    'summary 0 images, 0 ok, 0 FAIL, 1 skip',
  ]);
});

test('verify names the run status would report, and refuses a stamp it has not got', async (t) => {
  const nothing = await report(project(t), ['verify']);
  assert.equal(nothing.code, 3);
  assert.deepEqual(nothing.err, [
    'FAIL  no runs in runs/ - a run writes one under its stamp, and there is nothing to verify yet',
  ]);

  // The later run holds a log and no image, so which stamp verify takes is visible in what it finds.
  const root = project(t);
  logged(root, painted(root));
  logged(root, unfinished(LATER), LATER);

  const older = await report(root, ['verify', '--run', STAMP]);
  assert.equal(older.code, 0);
  assert.equal(older.out.at(-1), 'summary 3 images, 3 ok, 0 FAIL, 0 skip');

  const newest = await report(root, ['verify']);
  assert.equal(newest.code, 1, 'the newest run has no image on disk, so every done step is a hole');
  assert.match(newest.out.join('\n'), new RegExp(`runs/${LATER}/images/.* is missing`));

  const unknown = await report(root, ['verify', '--run', '2026-01-01T00-00-00-000Z']);
  assert.equal(unknown.code, 3);
  assert.match(unknown.err.join('\n'), /no run "2026-01-01T00-00-00-000Z"/);
});

