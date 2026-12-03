// The CLI is a table and a dispatcher, and the table is the contract: a verb that does not work
// is not listed, and a verb that is listed returns the code its row promises. These tests drive
// `main` itself, with a captured stream, so the contract is checked rather than described.

import assert from 'node:assert/strict';
import test from 'node:test';

import { BOOLEANS, main, parseArgs, VERSION } from '../src/cli.js';
import { downEngine, fakeEngine } from './fake-engine.js';
import { PROJECT, makeRoot, read, remove, write } from './tree.js';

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

test('parseArgs reads a flag, a value, an equals form and a positional', () => {
  assert.deepEqual(parseArgs(['doctor', '--live']), { positional: ['doctor'], opts: { live: true } });
  assert.deepEqual(parseArgs(['doctor', '--profile', 'heavy']), {
    positional: ['doctor'],
    opts: { profile: 'heavy' },
  });
  assert.deepEqual(parseArgs(['--profile=heavy', 'init']), { positional: ['init'], opts: { profile: 'heavy' } });
  assert.deepEqual(parseArgs(['-h']), { positional: [], opts: { help: true } });
  assert.deepEqual(parseArgs(['--force', 'init']), { positional: [], opts: { force: 'init' } });
  assert.deepEqual(parseArgs(['--force', 'init'], BOOLEANS), { positional: ['init'], opts: { force: true } });
  assert.deepEqual(parseArgs(['doctor', '--live', '--profile', 'heavy'], BOOLEANS), {
    positional: ['doctor'],
    opts: { live: true, profile: 'heavy' },
  });
});

test('help prints the table, including the exit codes a shell reads', async () => {
  const { streams, out } = capture();
  assert.equal(await main(['help'], streams), 0);
  const text = out.join('\n');
  assert.match(text, /calotype init \[--force\]/);
  assert.match(text, /exit codes/);
});

test('--version prints the version and nothing else', async () => {
  const { streams, out } = capture();
  assert.equal(await main(['--version'], streams), 0);
  assert.deepEqual(out, [VERSION]);
});

test('a verb that is not implemented is not a verb', async () => {
  const { streams, err } = capture();
  // `nonesuch` is no verb and never will be. It used to be `critic`, which was the right word until this
  // tool grew the verb: a placeholder that becomes real turns this test into a green tick over something
  // that works, so the example moved rather than the assertion.
  assert.equal(await main(['nonesuch'], streams), 2);
  assert.match(err.join('\n'), /not a verb: nonesuch/);
});

test('init provisions the project and exits 0', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  const { streams, out } = capture();
  assert.equal(await main(['init'], streams, root), 0);
  assert.match(out.join('\n'), /wrote\s+.*calotype\.json/);
  assert.match(read(root, 'profiles/klein-4b-fp8.json'), /apache-2\.0/);
});

test('doctor without --live decides nothing about the engine and exits 0', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  const engine = fakeEngine();
  const { streams, out } = capture();
  assert.equal(await main(['doctor'], streams, root, { engine, fetch: noFetch }), 0);
  assert.equal(engine.calls.stats, 0);
  assert.match(out.join('\n'), /skip\s+engine\s+not probed/);
});

test('doctor --live exits 0 on a healthy engine and 2 on a dark one', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);

  const healthy = capture();
  assert.equal(await main(['doctor', '--live'], healthy.streams, root, { engine: fakeEngine(), fetch: noFetch }), 0);

  const dark = capture();
  assert.equal(await main(['doctor', '--live'], dark.streams, root, { engine: downEngine(), fetch: noFetch }), 2);
});

test('doctor --profile reads the profile the flag names', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  const { streams, out } = capture();
  assert.equal(await main(['doctor', '--profile', 'hoard'], streams, root, { engine: fakeEngine(), fetch: noFetch }), 3);
  assert.match(out.join('\n'), /have: klein-4b-fp8/);
});

test('a broken calotype.json is a plan error at the CLI boundary', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { ...PROJECT, 'calotype.json': '{ nope' });
  const { streams, err } = capture();
  assert.equal(await main(['doctor'], streams, root), 3);
  assert.match(err.join('\n'), /FAIL\s+calotype\.json is not JSON/);
});
