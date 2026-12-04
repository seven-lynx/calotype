// The flags a verb reads are the operator's words, or they are an error. These tests pin both
// halves: `parseArgs` keeps the text it was given, `coerceBooleans` turns true/false/1/0 into a
// boolean and refuses anything else, and `main` coerces before a verb reads, so `--live=true` no
// longer skips the probe it asked for and exits 0 saying nothing was missing.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BOOLEANS,
  BOOLEAN_WORDS,
  VERB_FLAGS,
  booleanNames,
  checkFlags,
  coerceBoolean,
  coerceBooleans,
  nearestFlag,
  parseArgs,
} from '../src/args.js';
import { main } from '../src/cli.js';
import { PlanError } from '../src/errors.js';
import { downEngine, fakeEngine } from './fake-engine.js';
import { PROJECT, makeRoot, remove, write } from './tree.js';

const noFetch = async () => {
  throw new TypeError('fetch failed');
};

function capture() {
  const out = [];
  const err = [];
  return {
    streams: { out: (line = '') => out.push(line), err: (line = '') => err.push(line) },
    out,
    err,
  };
}

test('a written boolean stays text until it is coerced', () => {
  assert.deepEqual(parseArgs(['doctor', '--live=true'], BOOLEANS), {
    positional: ['doctor'],
    opts: { live: 'true' },
  });
  assert.deepEqual(parseArgs(['doctor', '--live'], BOOLEANS), { positional: ['doctor'], opts: { live: true } });
  assert.deepEqual(coerceBooleans(parseArgs(['doctor', '--live=true'], BOOLEANS).opts, booleanNames('doctor')), {
    live: true,
  });
});

test('coerceBoolean reads true, false, 1 and 0, and reads them without care for case', () => {
  const words = [['true', true], ['1', true], ['false', false], ['0', false], [' TRUE ', true], ['FALSE', false]];
  for (const [text, expected] of words) assert.equal(coerceBoolean('live', text), expected, text);
  assert.equal(coerceBoolean('live', true), true);
  assert.equal(coerceBoolean('live', undefined), undefined);
});

test('a word that is not a boolean is a PlanError naming the flag and what it takes', () => {
  assert.throws(
    () => coerceBoolean('live', 'yes'),
    (error) => {
      assert.ok(error instanceof PlanError);
      assert.equal(error.name, 'PlanError');
      assert.match(error.message, /--live=yes is not a boolean/);
      assert.match(error.message, new RegExp(`\(${BOOLEAN_WORDS.join(', ')}\)`));
      return true;
    },
  );
});

test('booleanNames is the global pair plus the flags the verb declares', () => {
  assert.deepEqual([...booleanNames('doctor')].sort(), ['help', 'live', 'version']);
  assert.deepEqual([...booleanNames('init')].sort(), ['force', 'help', 'version']);
  assert.deepEqual([...booleanNames('nonesuch')].sort(), ['help', 'version']);
  assert.deepEqual(Object.keys(VERB_FLAGS).sort(), ['critic', 'doctor', 'eject', 'expand', 'export', 'help', 'init', 'plan', 'resume', 'run', 'run.csv', 'status', 'verify']);
  assert.deepEqual([...BOOLEANS].sort(), ['force', 'help', 'json', 'live', 'version']);
});

test('--skip is a flag of run, and resume is told whose it is', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);

  assert.ok(VERB_FLAGS.run.values.includes('skip'), 'run does not declare --skip');
  // `resume` finishes the edition a log already describes, and a skip is part of that description: a
  // second flag for it would be one decision told twice, so the grammar refuses it by name.
  const { streams, err } = capture();
  assert.equal(await main(['resume', '--skip', '2'], streams, root, { engine: fakeEngine(), fetch: noFetch }), 3);
  assert.match(err.join('\n'), /--skip is a flag of run, not of resume/);
});

test('coerceBooleans leaves a flag the verb does not read as text', () => {
  assert.deepEqual(coerceBooleans({ live: '0', force: '0', profile: 'heavy' }, booleanNames('doctor')), {
    live: false,
    force: '0',
    profile: 'heavy',
  });
});

test('--live=true reaches the probe, and --live=false leaves it alone', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);

  const probed = fakeEngine();
  const on = capture();
  assert.equal(await main(['doctor', '--live=true'], on.streams, root, { engine: probed, fetch: noFetch }), 0);
  assert.equal(probed.calls.stats, 1);
  assert.match(on.out.join('\n'), /^ok\s+engine\s+0\.3\.60 at http:\/\/127\.0\.0\.1:8188$/m);
  assert.doesNotMatch(on.out.join('\n'), /not probed/);

  const skipped = fakeEngine();
  const off = capture();
  assert.equal(await main(['doctor', '--live=false'], off.streams, root, { engine: skipped, fetch: noFetch }), 0);
  assert.equal(skipped.calls.stats, 0);
  assert.match(off.out.join('\n'), /^skip\s+engine\s+not probed \(pass --live\)$/m);

  const one = fakeEngine();
  assert.equal(await main(['doctor', '--live=1'], capture().streams, root, { engine: one, fetch: noFetch }), 0);
  assert.equal(one.calls.stats, 1);
});

test('--live=true on a dark engine is an environment error, not a skipped check', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  const { streams, out } = capture();
  assert.equal(await main(['doctor', '--live=true'], streams, root, { engine: downEngine(), fetch: noFetch }), 2);
  assert.match(out.join('\n'), /^FAIL\s+engine\s+engine unreachable at/m);
});

test('--live=yes is refused before the verb runs, and so is --force=maybe', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);

  const engine = fakeEngine();
  const { streams, err } = capture();
  assert.equal(await main(['doctor', '--live=yes'], streams, root, { engine, fetch: noFetch }), 3);
  assert.match(err.join('\n'), /^FAIL\s+--live=yes is not a boolean \(true, false, 1, 0\)$/m);
  assert.equal(engine.calls.stats, 0);

  const typo = capture();
  assert.equal(await main(['init', '--force=maybe'], typo.streams, root), 3);
  assert.match(typo.err.join('\n'), /--force=maybe is not a boolean/);
});

test('init --force=1 overwrites what a bare init keeps', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));

  assert.equal(await main(['init'], capture().streams, root), 0);
  const kept = capture();
  assert.equal(await main(['init'], kept.streams, root), 0);
  assert.match(kept.out.join('\n'), /kept\s+.*calotype\.json/);

  const forced = capture();
  assert.equal(await main(['init', '--force=1'], forced.streams, root), 0);
  assert.match(forced.out.join('\n'), /wrote\s+.*calotype\.json/);
});

test('doctor --life is refused, and the refusal names --live', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  const engine = fakeEngine();
  const { streams, err } = capture();
  assert.equal(await main(['doctor', '--life'], streams, root, { engine, fetch: noFetch }), 3);
  assert.match(err.join('\n'), /^FAIL\s+--life is not a flag of doctor - did you mean --live\?$/m);
  assert.equal(engine.calls.stats, 0);
});

test('a flag another verb owns says whose it is', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  const { streams, err } = capture();
  assert.equal(await main(['init', '--live'], streams, root), 3);
  assert.match(err.join('\n'), /--live is a flag of doctor, not of init/);
});

test('a flag nobody meant is refused without a guess', () => {
  assert.throws(
    () => checkFlags({ nope: true }, 'doctor'),
    (error) =>
      error instanceof PlanError && /--nope is not a flag of doctor \(it reads --live, --profile\)/.test(error.message),
  );
  assert.equal(nearestFlag('life'), 'live');
  assert.equal(nearestFlag('prof'), 'profile');
  assert.equal(nearestFlag('nope'), null);
});

test('--profile with no value is refused rather than read as a boolean', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  const { streams, err } = capture();
  assert.equal(await main(['doctor', '--profile'], streams, root, { engine: fakeEngine(), fetch: noFetch }), 3);
  assert.match(err.join('\n'), /--profile takes a value \(--profile NAME\)/);
});

test('--profile NAME still reads a value, and its result is the check that fails', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  const { streams, out } = capture();
  assert.equal(await main(['doctor', '--profile', 'nope'], streams, root, { engine: fakeEngine(), fetch: noFetch }), 3);
  assert.match(out.join('\n'), /no profile "nope"/);
});

test('an unknown verb is still not a verb, not a flag failure', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  const { streams, err } = capture();
  assert.equal(await main(['runn', '--x'], streams, root), 2);
  assert.match(err.join('\n'), /not a verb: runn/);
});