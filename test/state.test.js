// A status is folded from the log, so what is worth proving is that the fold is associative and
// total: half a log folded onto the other half is the whole log folded, whatever the events were.
//
// The examples below pin the states a person reads - done, failed, pending, paused - and the
// property pins the one `resume` depends on. Nothing here opens a file: the fold's whole claim is
// that a log is enough.

import assert from 'node:assert/strict';
import fc from 'fast-check';
import test from 'node:test';

import { emptyState, fold, runStatus, stepList } from '../src/state.js';

const STAMP = '2026-12-02T14-31-08-123Z';

/** Every type the wire format names, plus one it does not, so "skipped" is decided by a draw. */
const TYPES = [
  'run.start',
  'run.resume',
  'run.pause',
  'run.abort',
  'run.end',
  'step.start',
  'step.submit',
  'step.done',
  'step.fail',
  'step.skip',
  'license.ack',
  'nonesuch',
];

const eventish = fc
  .tuple(
    fc.constantFrom(...TYPES),
    fc.option(fc.integer({ min: 1, max: 6 }), { nil: undefined }),
    fc.option(fc.nat({ max: 2 ** 40 }), { nil: undefined }),
    fc.option(fc.integer({ min: 1, max: 5 }), { nil: undefined }),
  )
  .map(([type, step, seed, planned]) => {
    const event = { type };
    if (step !== undefined) event.step = step;
    if (seed !== undefined) event.seed = seed;
    if (planned !== undefined) event.planned = planned;
    return event;
  });

/**
 * A log: the events above, each with a `seq` drawn rather than counted, so a draw covers a hole in
 * the numbering and a line that arrives out of order as well as a tidy log. The fold reports those
 * as warnings, and a warning about a cut must not depend on where the log was cut.
 */
const log = fc
  .array(fc.tuple(eventish, fc.integer({ min: 1, max: 12 })), { maxLength: 40 })
  .map((pairs) => pairs.map(([event, seq]) => ({ ...event, seq })));

test('folding a log in two halves is folding it whole, over 200 cases', () => {
  let cases = 0;
  fc.assert(
    fc.property(log, fc.nat(), (events, cut) => {
      const at = events.length === 0 ? 0 : cut % (events.length + 1);
      const whole = fold(events);
      const halves = fold(events.slice(at), fold(events.slice(0, at)));
      assert.deepEqual(halves, whole);
      cases += 1;
    }),
    { numRuns: 200 },
  );
  assert.equal(cases, 200);
});

test('a finished step is done, a failed one is failed, and the rest are what they were planned as', () => {
  const state = fold([
    { seq: 1, type: 'run.start', planned: 3, stamp: STAMP },
    { seq: 2, type: 'step.done', step: 1, seed: 42, ms: 820, image: '0001__a__s42.png' },
    { seq: 3, type: 'step.fail', step: 2, error: 'engine answered 500 at /prompt' },
  ]);

  assert.deepEqual(state.counts, { planned: 3, done: 1, failed: 1, skipped: 0, underway: 0, pending: 1 });
  assert.deepEqual(
    stepList(state).map((step) => [step.step, step.status]),
    [
      [1, 'done'],
      [2, 'failed'],
      [3, 'pending'],
    ],
  );
  assert.equal(state.steps[1].image, '0001__a__s42.png');
  assert.equal(state.steps[1].seed, 42);
  assert.equal(state.steps[2].error, 'engine answered 500 at /prompt');
  assert.equal(state.nextSeq, 4);
});

test('a planned step the log never names is pending, so a report can name it', () => {
  const state = fold([{ seq: 1, type: 'run.start', planned: 3, stamp: STAMP }]);
  assert.equal(runStatus(state), 'running');
  assert.equal(state.counts.pending, 3);
  assert.deepEqual(
    stepList(state).map((step) => step.step),
    [1, 2, 3],
  );
});

test('a pause holds until a resume, and a resume is not a second report', () => {
  const paused = fold([
    { seq: 1, type: 'run.start', planned: 1 },
    { seq: 2, type: 'run.pause' },
  ]);
  assert.equal(runStatus(paused), 'paused');

  const resumed = fold([{ seq: 3, type: 'run.resume' }], paused);
  assert.equal(runStatus(resumed), 'running');
  assert.equal(resumed.run.resumes, 1);
  assert.equal(resumed.counts.planned, 1);

  // The step has to be rendered for the end to be a whole edition: a log closed over pending steps
  // is `partial`, which is the next test's subject and not this one's.
  const ended = fold([{ seq: 4, type: 'step.done', step: 1 }, { seq: 5, type: 'run.end' }], resumed);
  assert.equal(runStatus(ended), 'done');
  assert.equal(ended.nextSeq, 6);
});

test('an edition closed over pending steps is partial, not done', () => {
  const limited = fold([
    { seq: 1, type: 'run.start', planned: 6 },
    { seq: 2, type: 'step.done', step: 1 },
    { seq: 3, type: 'step.done', step: 2 },
    { seq: 4, type: 'run.end' },
  ]);
  assert.equal(runStatus(limited), 'partial', "`run.end` closes the run, and four steps are a resume's");
  assert.equal(limited.counts.pending, 4);
});

test('a pause over a log a --limit run closed is paused, not partial', () => {
  // The shape #14 measured: `run --limit 2` closes the log, a `resume` opens it again and lands one
  // step, then a SIGINT stops that resume. The run is closed and paused at once, and the pause is the
  // state `resume` answers - so it is the word, and `partial` would hide the only verb that finishes it.
  const stopped = fold([
    { seq: 1, type: 'run.start', planned: 5 },
    { seq: 2, type: 'step.done', step: 1 },
    { seq: 3, type: 'step.done', step: 2 },
    { seq: 4, type: 'run.end' },
    { seq: 5, type: 'run.resume' },
    { seq: 6, type: 'step.done', step: 3 },
    { seq: 7, type: 'run.pause', reason: 'signal', after: 1 },
  ]);
  assert.equal(runStatus(stopped), 'paused', 'the pause is what `resume` is asked about');
  assert.equal(stopped.run.closed, true);
  assert.equal(stopped.run.paused, true);
  assert.equal(stopped.counts.pending, 2);
});

test('an abort outranks a failure, which outranks an ending', () => {
  const failed = fold([
    { seq: 1, type: 'run.start', planned: 1 },
    { seq: 2, type: 'step.fail', step: 1, error: 'nope' },
    { seq: 3, type: 'run.end' },
  ]);
  assert.equal(runStatus(failed), 'failed');

  const aborted = fold([{ seq: 4, type: 'run.abort' }], failed);
  assert.equal(runStatus(aborted), 'aborted');
});

test('a type this tool does not know is skipped rather than stopping the fold', () => {
  const state = fold([
    { seq: 1, type: 'run.start', planned: 1 },
    { seq: 2, type: 'engine.melted' },
    { seq: 3, type: 'step.done', step: 1 },
  ]);
  assert.equal(state.counts.done, 1);
  assert.deepEqual(state.warnings, []);
});

test('a step event that names no step is a warning, not a crash and not a silent drop', () => {
  const state = fold([{ seq: 1, type: 'run.start', planned: 1 }, { seq: 2, type: 'step.done' }]);
  assert.equal(state.warnings.length, 1);
  assert.equal(state.warnings[0].kind, 'event');
  assert.equal(state.warnings[0].seq, 2);
  assert.match(state.warnings[0].message, /a step\.done names no step/);
  assert.equal(state.counts.done, 0);
  assert.equal(state.counts.pending, 1);
});

test('a retried step that finished forgets the error it had', () => {
  const state = fold([
    { seq: 1, type: 'step.fail', step: 1, error: 'engine answered 500 at /prompt' },
    { seq: 2, type: 'step.done', step: 1, seed: 7 },
  ]);
  assert.equal(state.steps[1].status, 'done');
  assert.equal('error' in state.steps[1], false);
  assert.equal(state.counts.failed, 0);
  assert.equal(state.counts.done, 1);
});

test('the fold does not write into the state it was handed', () => {
  const first = fold([{ seq: 1, type: 'run.start', planned: 2 }]);
  const before = JSON.parse(JSON.stringify(first));
  fold([{ seq: 2, type: 'step.done', step: 1 }, { seq: 3, type: 'run.end' }], first);
  assert.deepEqual(first, before);
});

test('warnings found while reading are carried, because the fold is where they are reported', () => {
  const torn = [{ kind: 'torn', line: 4 }];
  const state = fold([{ seq: 1, type: 'run.start', planned: 1 }], emptyState(torn));
  assert.deepEqual(state.warnings, torn);
});
