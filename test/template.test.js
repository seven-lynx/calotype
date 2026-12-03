// A template decides what a run renders and phrases it. It is read before any image exists, so
// every refusal here has to be something a person can act on: the line of the frontmatter that is
// not `key: value`, or the row and the column the body asks for and the grid does not have.

import assert from 'node:assert/strict';
import test from 'node:test';

import { PlanError } from '../src/errors.js';
import { fillTemplate, parseTemplate } from '../src/template.js';

const TEMPLATE = `---
profile: klein-4b-fp8
count: 1
negative: text, watermark, logo, extra fingers
---
{{product}} on {{surface}}, soft window light, 35mm film, no text overlays
`;

test('a template is its decisions and its sentence', () => {
  const parsed = parseTemplate(TEMPLATE);
  assert.deepEqual(parsed.meta, {
    profile: 'klein-4b-fp8',
    count: '1',
    negative: 'text, watermark, logo, extra fingers',
  });
  assert.equal(parsed.body, '{{product}} on {{surface}}, soft window light, 35mm film, no text overlays');
});

test('the body knows the file line it starts on, so a finding can name it', () => {
  assert.equal(parseTemplate(TEMPLATE).bodyLine, 6);
  // A blank line between the fence and the sentence belongs to the body, and the line count follows
  // the sentence rather than the fence: `trim()` drops the blanks, so the number has to survive them.
  const spaced = parseTemplate('---\nprofile: klein-4b-fp8\n---\n\n\n\na cup on a desk\n');
  assert.equal(spaced.bodyLine, 7);
  assert.equal(spaced.body, 'a cup on a desk');
});

test('the placeholders are the body\'s columns, once each and in order', () => {
  const parsed = parseTemplate(TEMPLATE.replace('on {{surface}}', 'on {{surface}} for {{product}}'));
  assert.deepEqual(parsed.placeholders, ['product', 'surface']);
});

test('a nested key exits 3 rather than becoming a shape', () => {
  const nested = `${['---', 'profile: klein-4b-fp8', 'meta:', '  steps: 4', '---', 'a cup'].join('\n')}\n`;
  assert.throws(
    () => parseTemplate(nested),
    (error) => error instanceof PlanError && /meta has no value.*nesting/.test(error.message),
  );
  const indented = `${['---', 'profile: klein-4b-fp8', '  steps: 4', '---', 'a cup'].join('\n')}\n`;
  assert.throws(
    () => parseTemplate(indented),
    (error) => error instanceof PlanError && /:3: "steps: 4" is indented/.test(error.message),
  );
});

test('a frontmatter line that is not key: value is refused by line number', () => {
  const loose = `${['---', 'profile: klein-4b-fp8', 'just a sentence', '---', 'a cup'].join('\n')}\n`;
  assert.throws(
    () => parseTemplate(loose),
    (error) => error instanceof PlanError && /:3: "just a sentence" is not a key: value line/.test(error.message),
  );
});

test('the same key twice is a plan error, not the last one winning', () => {
  const twice = `${['---', 'count: 1', 'count: 2', '---', 'a cup'].join('\n')}\n`;
  assert.throws(
    () => parseTemplate(twice),
    (error) => error instanceof PlanError && /:3: count is already set at line 2/.test(error.message),
  );
});

test('a template with no fence, or no closing one, says which', () => {
  assert.throws(
    () => parseTemplate('a cup on a desk\n'),
    (error) => error instanceof PlanError && /the first line has to be ---/.test(error.message),
  );
  assert.throws(
    () => parseTemplate('---\nprofile: klein-4b-fp8\na cup\n'),
    (error) => error instanceof PlanError && /no closing --- for the frontmatter/.test(error.message),
  );
});

test('an unclosed placeholder is refused rather than left in the prompt', () => {
  const open = `${['---', 'count: 1', '---', 'a {{product on oak'].join('\n')}\n`;
  assert.throws(
    () => parseTemplate(open),
    (error) => error instanceof PlanError && /unclosed \{\{ in the body/.test(error.message),
  );
  const empty = `${['---', 'count: 1', '---', 'a {{}} on oak'].join('\n')}\n`;
  assert.throws(() => parseTemplate(empty), (error) => error instanceof PlanError && /is not a placeholder/.test(error.message));
  const spaces = `${['---', 'count: 1', '---', 'a {{product name}} on oak'].join('\n')}\n`;
  assert.throws(
    () => parseTemplate(spaces),
    (error) => error instanceof PlanError && /\{\{product name\}\} is not a placeholder/.test(error.message),
  );
});

test('a CRLF template parses exactly like an LF one', () => {
  assert.deepEqual(parseTemplate(TEMPLATE.replace(/\n/g, '\r\n')), parseTemplate(TEMPLATE));
});

test('filling puts the row in the sentence', () => {
  const parsed = parseTemplate(TEMPLATE);
  assert.equal(
    fillTemplate(parsed, { product: 'a matte black tumbler', surface: 'a weathered oak desk' }),
    'a matte black tumbler on a weathered oak desk, soft window light, 35mm film, no text overlays',
  );
});

test('an unknown placeholder names the row and the column it asked for', () => {
  const parsed = parseTemplate(TEMPLATE);
  assert.throws(
    () => fillTemplate(parsed, { product: 'a mug' }, 'row 2 (a matte black tumbler)'),
    (error) =>
      error instanceof PlanError &&
      /row 2 \(a matte black tumbler\) has no column "surface", and the body asks for \{\{surface\}\}/.test(error.message),
  );
});
