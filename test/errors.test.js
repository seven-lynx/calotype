// The exit code is the contract with a shell and with CI, and the type is what `main` reads to
// choose it: 3 is the operator's project, 2 is the machine, 1 is a bug in this tool. These tests
// are about the types, so they name the class and not only the sentence: a message can be
// reworded, and the exit code must not move with it.

import assert from 'node:assert/strict';
import test from 'node:test';

import { main } from '../src/cli.js';
import { readConfig } from '../src/config.js';
import { createComfy, EngineError } from '../src/engine/comfyui.js';
import { EnvironmentError, PlanError } from '../src/errors.js';
import { loadProfile, validateProfile } from '../src/profiles.js';
import { fakeEngine } from './fake-engine.js';
import { PROFILE, PROJECT, makeRoot, remove, write } from './tree.js';

const noFetch = async () => {
  throw new TypeError('fetch failed');
};

test('the two errors are distinct types, so the exit code can tell the layers apart', () => {
  const plan = new PlanError('no profile');
  const environment = new EnvironmentError('engine down');
  assert.ok(plan instanceof Error);
  assert.ok(environment instanceof Error);
  assert.equal(plan.name, 'PlanError');
  assert.equal(environment.name, 'EnvironmentError');
  assert.equal(plan instanceof EnvironmentError, false);
  assert.equal(environment instanceof PlanError, false);
});

test('an unparseable calotype.json is a plan error that names the file', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { 'calotype.json': '{ engine: nope }' });
  assert.throws(
    () => readConfig(root),
    (error) => error instanceof PlanError && /calotype\.json is not JSON/.test(error.message),
  );
});

test('a calotype.json that holds an array is a plan error, not a crash', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { 'calotype.json': '[]' });
  assert.throws(
    () => readConfig(root),
    (error) => error instanceof PlanError && /must hold a JSON object/.test(error.message),
  );
});

test('a profile missing a key is a plan error, not a crash', () => {
  const { steps, ...rest } = PROFILE;
  assert.throws(
    () => validateProfile(rest),
    (error) => error instanceof PlanError && /needs steps/.test(error.message),
  );
});

test('a missing profile is a plan error that lists what the project has', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  assert.throws(
    () => loadProfile(root, 'hoard'),
    (error) => error instanceof PlanError && /have: klein-4b-fp8/.test(error.message),
  );
});

test('a profile that is not JSON is a plan error', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  write(root, { 'profiles/broken.json': '{ nope' });
  assert.throws(
    () => loadProfile(root, 'broken'),
    (error) => error instanceof PlanError && /profile broken is not JSON/.test(error.message),
  );
});

test('a refused fetch is an environment error, and an engine error as well', async () => {
  const engine = createComfy({ fetch: noFetch });
  await assert.rejects(
    engine.stats(),
    (error) =>
      error instanceof EnvironmentError && error instanceof EngineError && /engine unreachable/.test(error.message),
  );
});

// The mapping is `main`'s answer to an error nothing else caught, so these three reach it the way
// a bug does: from inside a verb, after the verb has started work. A stream is the seam that can
// throw there without inventing a dependency, and after the first step of this segment there is no
// reachable `TypeError` left in `src/` to provoke, which is the point of the segment.

test('a PlanError escaping a verb exits 3, and prints no stack', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { ...PROJECT, 'calotype.json': '{ nope' });
  const err = [];
  const streams = { out: () => {}, err: (line = '') => err.push(line) };
  assert.equal(await main(['doctor'], streams, root, { engine: fakeEngine(), fetch: noFetch }), 3);
  assert.match(err.join('\n'), /FAIL\s+calotype\.json is not JSON/);
  assert.equal(/at .*errors\.test\.js/.test(err.join('\n')), false);
});

test('an EnvironmentError escaping a verb exits 2', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  const err = [];
  const streams = {
    out: () => {
      throw new EnvironmentError('disk full under the project');
    },
    err: (line = '') => err.push(line),
  };
  assert.equal(await main(['doctor'], streams, root, { engine: fakeEngine(), fetch: noFetch }), 2);
  assert.match(err.join('\n'), /FAIL\s+disk full under the project/);
});

test('a TypeError inside a verb exits 1 and puts its first frame on screen', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, PROJECT);
  const err = [];
  const streams = {
    out: () => {
      throw new TypeError('boom inside the tool');
    },
    err: (line = '') => err.push(line),
  };
  assert.equal(await main(['doctor'], streams, root, { engine: fakeEngine(), fetch: noFetch }), 1);
  assert.match(err.join('\n'), /TypeError: boom inside the tool/);
  assert.match(err.join('\n'), /at .*errors\.test\.js/);
});

