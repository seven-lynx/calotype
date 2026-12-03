// The config is the one file a project commits, so it has two jobs that pull against each
// other: it must be complete enough that a missing key never crashes a verb, and it must say
// exactly what the project chose. Defaults fill the first, and the deep merge is one level
// because the file is one level deep.

import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULTS, readConfig, writeConfig } from '../src/config.js';
import { PlanError } from '../src/errors.js';
import { CONFIG, makeRoot, read, remove, write } from './tree.js';

test('a project with no calotype.json still works, from the defaults', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  const config = readConfig(root);
  assert.equal(config.found, false);
  assert.equal(config.engine.url, DEFAULTS.engine.url);
  assert.equal(config.ollama.url, DEFAULTS.ollama.url);
  assert.equal(config.defaultProfile, DEFAULTS.defaultProfile);
});

test('one nested key is overridden and its sibling survives', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, {
    'calotype.json': JSON.stringify({ engine: { url: 'http://127.0.0.1:9999' } }),
  });
  const config = readConfig(root);
  assert.equal(config.found, true);
  assert.equal(config.engine.url, 'http://127.0.0.1:9999');
  assert.equal(config.engine.home, DEFAULTS.engine.home);
  assert.equal(config.defaultProfile, DEFAULTS.defaultProfile);
});

test('a file that is not JSON names the file it could not read', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { 'calotype.json': '{ engine: nope }' });
  assert.throws(() => readConfig(root), (error) => error instanceof PlanError && /calotype\.json is not JSON/.test(error.message));
});

test('a file that holds an array is refused as a plan error, not read as an object', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { 'calotype.json': '[]' });
  assert.throws(() => readConfig(root), /must hold a JSON object/);
});

test('writing drops the two fields that describe the read', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { 'calotype.json': `${JSON.stringify(CONFIG, null, 2)}\n` });
  const config = readConfig(root);
  writeConfig(root, { ...config, defaultProfile: 'small' });
  const saved = JSON.parse(read(root, 'calotype.json'));
  assert.equal(saved.defaultProfile, 'small');
  assert.equal(saved.file, undefined);
  assert.equal(saved.found, undefined);
  assert.equal(readConfig(root).defaultProfile, 'small');
});
