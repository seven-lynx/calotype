// init writes five files and one ignore line, and a second run touches none of them. The
// profile it writes is the licence-clean one: an init that provisions a non-commercial model
// would be a trap for whoever runs the tool next, and the trap would be invisible until a
// client asked where the image came from.

import assert from 'node:assert/strict';
import test from 'node:test';

import { readConfig } from '../src/config.js';
import { init } from '../src/init.js';
import { loadProfile, RENDER_KEYS } from '../src/profiles.js';
import { makeRoot, read, remove, write } from './tree.js';

test('init writes what a first doctor can read, and nothing it cannot', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  const result = init({ root });
  assert.equal(result.code, 0);

  const config = readConfig(root);
  assert.equal(config.found, true);
  assert.equal(config.defaultProfile, 'klein-4b-fp8');

  const profile = loadProfile(root, 'klein-4b-fp8');
  assert.equal(profile.license, 'apache-2.0');
  assert.equal(profile.steps, 4);
  assert.equal(profile.width, 1024);

  assert.match(read(root, 'templates/smoke.md'), /\{\{product\}\} on \{\{surface\}\}/);
  assert.match(read(root, 'vars/example.csv'), /^product,surface$/m);
  assert.match(read(root, '.gitignore'), /^runs\/$/m);
  assert.match(result.lines.at(-1), /^next\s+calotype doctor$/);
});

// The three names are the files ComfyUI actually publishes, with the repository named beside each:
// a default that names a file nobody ships is a weights check `doctor` can only fail, and a `run`
// that submits a `unet_name` the engine has never heard of.
test('the profile init writes names the files ComfyUI ships', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  init({ root });
  const profile = loadProfile(root, 'klein-4b-fp8');
  assert.deepEqual(profile.files, [
    // black-forest-labs/FLUX.2-klein-4b-fp8
    'models/diffusion_models/flux-2-klein-4b-fp8.safetensors',
    // Comfy-Org/Flux-2-Klein-4B, split_files/text_encoders (bf16; there is no fp8 encoder to name)
    'models/text_encoders/qwen_3_4b.safetensors',
    // Comfy-Org/flux2-dev, split_files/vae
    'models/vae/flux2-vae.safetensors',
  ]);
});

test('a second init keeps every file and says so', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  init({ root });
  const again = init({ root });
  assert.equal(again.code, 0);
  const fileLines = again.lines.filter((line) => /^(wrote|kept)\s/.test(line));
  assert.equal(fileLines.filter((line) => line.startsWith('kept')).length, fileLines.length);
});

test('--force is the only thing that overwrites a template someone edited', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  init({ root });
  write(root, { 'templates/smoke.md': 'mine\n' });

  init({ root });
  assert.equal(read(root, 'templates/smoke.md'), 'mine\n');

  init({ root, force: true });
  assert.match(read(root, 'templates/smoke.md'), /\{\{product\}\}/);
});

test('an ignore file that already hides runs is not rewritten', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { '.gitignore': 'node_modules/\nruns/\n' });
  init({ root });
  assert.equal(read(root, '.gitignore'), 'node_modules/\nruns/\n');
});

test('an ignore file without a final newline gains one line, not a joined one', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { '.gitignore': 'node_modules/' });
  init({ root });
  assert.equal(read(root, '.gitignore'), 'node_modules/\nruns/\n');
});

// A render key the shipped graph cannot read moves the seed and changes no node, so `run` names it on
// every image. When `init` wrote one, the first run of an untouched project was already warning about
// a file its own author had just written - which is the one warning a fresh project should never see.
test('the profile init writes carries no render key its own graph cannot honour', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  init({ root });
  const profile = loadProfile(root, 'klein-4b-fp8');
  const graph = JSON.parse(read(root, 'graphs/flux2.json'));
  const declared = new Set(Object.keys(graph.declare));
  const inert = Object.keys(profile).filter((key) => RENDER_KEYS.includes(key) && !declared.has(key));
  assert.deepEqual(inert, []);
});
