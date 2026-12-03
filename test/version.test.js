// `--version` answers for the tool, so the number it prints has to be the number a release bumps:
// the one in `package.json`. A copy kept beside the manifest drifts on the first bump. And `npm
// test` has to run the test files, not every file in `test/`, which is how the two helpers came to
// be counted as suites that passed.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { main, VERSION } from '../src/cli.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function capture() {
  const out = [];
  const err = [];
  return {
    streams: { out: (line = '') => out.push(line), err: (line = '') => err.push(line) },
    out,
    err,
  };
}

test('VERSION is the version package.json carries', () => {
  assert.equal(VERSION, pkg.version);
  assert.match(VERSION, /^\d+\.\d+\.\d+/);
});

test('--version prints that number and nothing else', async () => {
  const { streams, out } = capture();
  assert.equal(await main(['--version'], streams), 0);
  assert.deepEqual(out, [pkg.version]);
});

test('-v and --version=1 answer the same', async () => {
  for (const argv of [['-v'], ['--version=1'], ['--version', 'doctor']]) {
    const { streams, out } = capture();
    assert.equal(await main(argv, streams), 0, argv.join(' '));
    assert.deepEqual(out, [pkg.version]);
  }
});

test('--version=no is a plan error, not a version', async () => {
  const { streams, err } = capture();
  assert.equal(await main(['--version=no'], streams), 3);
  assert.match(err.join('\n'), /--version=no is not a boolean/);
});

test('npm test names the test files, so the two helpers are not run as suites', () => {
  assert.equal(pkg.scripts.test, 'node --test test/*.test.js');
});