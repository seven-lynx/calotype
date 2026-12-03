// The log is the record, so the two things worth proving are order and durability: a thousand
// events are a thousand lines numbered from one, and a line already on disk is never rewritten.
//
// The torn-line cases live here rather than in `state.test.js` because they are about the writer's
// seam with the disk. A kill lands mid-write, and what it leaves behind is a fragment that the
// writer's own next append has to stop swallowing.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';

import { PlanError } from '../src/errors.js';
import { EVENT_VERSION, localIso, openJournal } from '../src/journal.js';
import { eventsPath, runDir } from '../src/paths.js';
import { fastClock, makeRoot, remove } from './tree.js';

const STAMP = '2026-12-02T14-31-08-123Z';

/** A journal in a run directory of its own, closed after the test even if the test forgot to. */
function journalAt(t, options = {}) {
  const root = makeRoot();
  t.after(() => remove(root));
  mkdirSync(runDir(root, STAMP), { recursive: true });
  const file = eventsPath(root, STAMP);
  const journal = openJournal({ file, clock: fastClock(), ...options });
  t.after(() => journal.close());
  return journal;
}

function readLines(file) {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line !== '');
}

test('1000 appended events are 1000 lines, numbered 1 to 1000, in order', (t) => {
  const journal = journalAt(t);
  for (let step = 1; step <= 1000; step += 1) {
    journal.append({ type: 'step.done', step });
  }
  journal.close();

  const lines = readLines(journal.file);
  assert.equal(lines.length, 1000);
  const events = lines.map((line) => JSON.parse(line));
  assert.deepEqual(
    events.map((event) => event.seq),
    Array.from({ length: 1000 }, (_, index) => index + 1),
  );
  assert.deepEqual(
    events.map((event) => event.step),
    Array.from({ length: 1000 }, (_, index) => index + 1),
  );
  assert.equal(journal.nextSeq, 1001);
  assert.ok(events.every((event) => event.v === EVENT_VERSION));
});

test('a line already written is never rewritten', (t) => {
  const journal = journalAt(t);
  journal.append({ type: 'step.start', step: 1 });
  journal.append({ type: 'step.done', step: 1, seed: 42 });
  const before = readFileSync(journal.file, 'utf8');

  journal.append({ type: 'step.start', step: 2 });

  const after = readFileSync(journal.file, 'utf8');
  assert.equal(after.slice(0, before.length), before);
  assert.equal(readLines(journal.file).length, 3);
});

test('ts is the clock it was given, carrying the offset that makes it an instant', (t) => {
  const clock = fastClock();
  const journal = journalAt(t, { clock });
  const first = journal.append({ type: 'run.start', stamp: STAMP });
  clock.advance(1500);
  const second = journal.append({ type: 'run.end' });

  assert.match(first.ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/);
  // The offset is the machine's, so this is about the instant and not the digits: a test that
  // pinned `+01:00` would be green in Lisbon and red in Denver.
  assert.equal(Date.parse(first.ts), 0);
  assert.equal(Date.parse(second.ts), 1500);
  assert.notEqual(first.ts, second.ts);
});

test('localIso names the same instant the number did', () => {
  for (const ms of [0, 1_767_225_123_456, Date.UTC(2026, 11, 2, 14, 31, 8, 123)]) {
    assert.equal(Date.parse(localIso(ms)), ms);
  }
});

test('seq starts where the caller says, so a resumed run continues the numbering', (t) => {
  const journal = journalAt(t, { seq: 1001 });
  const event = journal.append({ type: 'run.resume' });
  assert.equal(event.seq, 1001);
  assert.equal(journal.nextSeq, 1002);
  assert.equal(JSON.parse(readLines(journal.file)[0]).seq, 1001);
});

test('an event with no type is a bug in this tool, not a plan error', (t) => {
  const journal = journalAt(t);
  assert.throws(
    () => journal.append({ step: 1 }),
    (error) => !(error instanceof PlanError) && /needs a type/.test(error.message),
  );
  assert.throws(() => journal.append(null), /is an object with a type/);
  assert.equal(readFileSync(journal.file, 'utf8'), '');
});

test('an event cannot stamp its own v, ts or seq', (t) => {
  const journal = journalAt(t);
  for (const name of ['v', 'ts', 'seq']) {
    assert.throws(
      () => journal.append({ type: 'step.done', [name]: 1 }),
      new RegExp(`an event carries no ${name}`),
    );
  }
  assert.equal(readFileSync(journal.file, 'utf8'), '');
});

test('a fragment left by a kill is terminated, not rewritten, so the next event is its own line', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  mkdirSync(runDir(root, STAMP), { recursive: true });
  const file = eventsPath(root, STAMP);
  const fragment = '{"v":1,"ts":"2026-12-02T14';
  writeFileSync(file, fragment, 'utf8');

  const journal = openJournal({ file, clock: fastClock(), seq: 7 });
  journal.append({ type: 'step.done', step: 7 });
  journal.close();

  const text = readFileSync(file, 'utf8');
  assert.equal(text.startsWith(fragment), true);
  const lines = readLines(file);
  assert.equal(lines.length, 2);
  // The wreckage is still there and still unparseable: this ends a line, it does not repair one.
  assert.equal(lines[0], fragment);
  assert.equal(JSON.parse(lines[1]).seq, 7);
});

test('an empty file is written without a leading newline', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  mkdirSync(runDir(root, STAMP), { recursive: true });
  const file = eventsPath(root, STAMP);
  writeFileSync(file, '', 'utf8');

  const journal = openJournal({ file, clock: fastClock() });
  journal.append({ type: 'run.start' });
  journal.close();

  const text = readFileSync(file, 'utf8');
  assert.equal(text.startsWith('{'), true);
  assert.equal(text.endsWith('\n'), true);
  assert.equal(readLines(file).length, 1);
});

test('a closed journal refuses to append, and closing twice is not a second close', (t) => {
  const journal = journalAt(t);
  journal.append({ type: 'run.start' });
  const before = readFileSync(journal.file, 'utf8');

  journal.close();
  journal.close();
  assert.equal(journal.isOpen, false);
  assert.throws(() => journal.append({ type: 'run.end' }), /is closed/);
  assert.equal(readFileSync(journal.file, 'utf8'), before);
});
