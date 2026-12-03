// A seed decides whether a resume may keep an image, so it has to be derived from everything a
// render reads and from nothing else. The golden vector below is the whole point of this file: it
// pins one template, one grid and one profile to one integer, so a refactor that changes what is
// hashed fails here instead of silently re-rendering every edition made before it.

import assert from 'node:assert/strict';
import test from 'node:test';

import { PlanError } from '../src/errors.js';
import { parseTemplate } from '../src/template.js';
import { parseVars } from '../src/vars.js';
import { seed, seedText } from '../src/seed.js';

/** What `init` writes to `templates/smoke.md`, trailing newline and all. */
const TEMPLATE = `---
profile: klein-4b-fp8
count: 1
negative: text, watermark, logo, extra fingers
---
{{product}} on {{surface}}, soft window light, 35mm film, no text overlays
`;

/** What `init` writes to `vars/example.csv`. */
const GRID = `product,surface
a matte black coffee tumbler,a weathered oak desk
a cream knit sweater,raw linen
`;

/** What `init` writes to `profiles/klein-4b-fp8.json`, parsed back into the object a verb holds. */
const PROFILE = {
  note: 'FLUX.2 klein 4B, Apache-2.0: unrestricted commercial use. Set files to the names your ComfyUI installation has.',
  model: 'flux2-klein-4b-fp8.safetensors',
  textEncoder: 'qwen3-4b-fp8.safetensors',
  vae: 'flux2-vae.safetensors',
  width: 1024,
  height: 1024,
  steps: 4,
  cfg: 1,
  sampler: 'euler',
  scheduler: 'simple',
  license: 'apache-2.0',
  expect: { vramGb: 5, secPerImage: null },
  files: [
    'models/diffusion_models/flux2-klein-4b-fp8.safetensors',
    'models/text_encoders/qwen3-4b-fp8.safetensors',
    'models/vae/flux2-vae.safetensors',
  ],
};

/** The first row of the grid, and the second, as `parseVars` hands them to a verb. */
const rowsOf = (grid = GRID) => parseVars(grid).rows;
const first = rowsOf()[0];

/** One call to `seed` with every part given, so each test can change exactly one of them. */
const at = (over = {}) =>
  seed({ template: parseTemplate(TEMPLATE), row: first, profile: PROFILE, ...over });

test('the golden vector: one template, one grid, one profile, one integer', () => {
  assert.equal(at(), 665593907688707);
});

test('a seed is an integer the engine and the log can both hold', () => {
  assert.ok(Number.isSafeInteger(at()));
  // 52 bits, not 64: a wider digest prints as 1.8e+19 and the log then records a number that
  // cannot be read back into the seed it names.
  assert.ok(at() < 2 ** 52);
  assert.ok(at() >= 0);
});

test('the preimage names each of its four parts', () => {
  const text = seedText({ template: parseTemplate(TEMPLATE), row: first, profile: PROFILE });
  assert.match(text, /^seed:v1\|template:\{/);
  assert.match(text, /\}\|vars:\{/);
  assert.match(text, /\}\|profile:\{/);
  assert.ok(!text.includes('index:'), 'the first image of a row carries no index');
});

test('the same four parts give the same number twice, and after a second parse', () => {
  assert.equal(at(), at());
  const again = parseTemplate(TEMPLATE);
  assert.equal(seed({ template: again, row: rowsOf()[0], profile: { ...PROFILE } }), 665593907688707);
});

test("the order of a row's columns does not move the seed", () => {
  const shuffled = { surface: first.values.surface, product: first.values.product };
  assert.equal(at({ row: { ...first, values: shuffled } }), 665593907688707);
});

test('another row is another edition', () => {
  assert.notEqual(at({ row: rowsOf()[1] }), at());
});

test('a changed body is a different edition, because it is a different prompt', () => {
  const edited = parseTemplate(TEMPLATE.replace('soft window light', 'hard noon light'));
  assert.notEqual(at({ template: edited }), at());
});

test('a changed negative is a different edition: the card is not the only thing read', () => {
  const edited = parseTemplate(TEMPLATE.replace('extra fingers', 'extra fingers, blur'));
  assert.notEqual(at({ template: edited }), at());
});

test('a count says how many images arrive, not which one this is', () => {
  const edited = parseTemplate(TEMPLATE.replace('count: 1', 'count: 3'));
  assert.equal(at({ template: edited }), at());
});

test('a comment moves no seed, and a step count does', () => {
  assert.equal(at({ profile: { ...PROFILE, note: 'rewritten prose' } }), at());
  assert.equal(at({ profile: { ...PROFILE, files: ['elsewhere.safetensors'] } }), 665593907688707);
  assert.notEqual(at({ profile: { ...PROFILE, steps: 8 } }), at());
});

test('a second image of a row is its own seed, and the first is the row\'s', () => {
  const second = at({ index: 1 });
  assert.equal(at({ index: 0 }), at());
  assert.notEqual(second, at());
  assert.notEqual(at({ index: 2 }), second);
});

test('an index that is not a whole number from zero up is refused', () => {
  for (const index of [-1, 1.5, Number.NaN, '2', null]) {
    assert.throws(
      () => at({ index }),
      (error) => error instanceof PlanError && /whole number from 0 up/.test(error.message),
      `index ${String(index)}`,
    );
  }
});
