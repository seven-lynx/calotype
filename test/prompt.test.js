// The lint is advice, so the tests read it as a report: which rule, which line, and what to fix.
//
// The near-misses carry the weight. A lint that fired on `know`, on `24k` or on a sign that happens
// to read `"NO PARKING"` would be a warning the operator learns to scroll past, and a warning nobody
// reads is worse than none: it costs the plan a line and buys nothing.

import assert from 'node:assert/strict';
import test from 'node:test';

import { lintPrompt } from '../src/prompt.js';

/** What `init` writes to `templates/smoke.md`, body only, on the line it sits on. */
const SMOKE = '{{product}} on {{surface}}, soft window light, 35mm film, no text overlays';

const codes = (findings) => findings.map((finding) => finding.code);

test('a clean sentence is no findings at all, and no pass line either', () => {
  const clean = 'a brushed steel kettle on a slate counter, overcast window light, 50mm, shallow focus';
  assert.deepEqual(lintPrompt(clean), []);
});

test('naming what is not there is one finding, with the phrase and what to do instead', () => {
  const [finding, ...rest] = lintPrompt(SMOKE, { where: 'templates/smoke.md', bodyLine: 6 });
  assert.deepEqual(rest, []);
  assert.equal(finding.code, 'negative');
  assert.equal(finding.level, 'warn');
  assert.equal(finding.where, 'templates/smoke.md');
  assert.equal(finding.line, 6);
  assert.match(finding.message, /^"no text overlays" names what is not there/);
  assert.match(finding.message, /say what fills the frame instead$/);
});

test('every negation FLUX cannot read is one, and a word that contains one is not', () => {
  for (const body of ['a portrait without glasses', 'a plate, avoid the rim', 'a scene exclude the sky']) {
    assert.deepEqual(codes(lintPrompt(body)), ['negative'], body);
  }
  assert.deepEqual(codes(lintPrompt('not blurry, tack sharp')), ['negative']);
  for (const body of ['know the difference', 'north light', 'a notable kettle', 'an otter, playful']) {
    assert.deepEqual(lintPrompt(body), [], body);
  }
});

test('two negations on one line are two edits, not one phrase', () => {
  const findings = lintPrompt('a poster, no text, no logo');
  assert.deepEqual(codes(findings), ['negative', 'negative']);
  assert.match(findings[0].message, /^"no text"/);
  assert.match(findings[1].message, /^"no logo"/);
});

test('a quality tag is named, and the tag that describes the picture is left alone', () => {
  assert.deepEqual(codes(lintPrompt('masterpiece, 8k, a kettle')), ['quality-tag', 'quality-tag']);
  assert.deepEqual(lintPrompt('a photorealistic kettle'), []);
  assert.deepEqual(lintPrompt('an 18k gold ring'), []);
});

test('an adjective no camera can act on is one finding', () => {
  const [finding] = lintPrompt('a beautiful kettle');
  assert.equal(finding.code, 'vague');
  assert.match(finding.message, /^"beautiful" is an adjective no camera can act on/);
});

test('an artist where a style belongs is named, and the style it names is not', () => {
  assert.deepEqual(codes(lintPrompt('a kettle in the style of Monet')), ['filler']);
  assert.deepEqual(lintPrompt('loose impressionist brushwork, Monet palette'), []);
});

test('the length rule reads the edition, and says nothing when no grid was handed in', () => {
  const short = lintPrompt('a kettle', { words: { min: 2, max: 2 } });
  assert.deepEqual(codes(short), ['length']);
  assert.match(short[0].message, /run 2 words, under the 10 a short prompt needs/);

  const medium = lintPrompt('a kettle', { words: { min: 15, max: 18 } });
  assert.deepEqual(medium, []);

  const long = lintPrompt('a kettle', { words: { min: 85, max: 90 } });
  assert.match(long[0].message, /run 85-90 words, past the 80 a long prompt needs/);

  // No grid in hand is not a pass on length: it is a rule with nothing to read, so it says nothing.
  assert.deepEqual(lintPrompt('a kettle'), []);
});

test('text to render is left alone when it arrives early, and named when it arrives late', () => {
  assert.deepEqual(lintPrompt('"OPEN" in red neon above the door'), []);
  const late = `a kettle, a counter, a window, ${'warm light, '.repeat(11)}"OPEN"`;
  const [finding] = lintPrompt(late);
  assert.equal(finding.code, 'text-order');
  assert.match(finding.message, /starts at word \d+ - FLUX renders it best when the words come early/);
});

test('text meant for the image is not an instruction to the model', () => {
  // The sign says NO PARKING; the prompt is not asking for an empty street.
  assert.deepEqual(lintPrompt('a roadside sign reading "NO PARKING", empty asphalt'), []);
});

test('a finding names the line inside a body, not just the line the body starts on', () => {
  const body = 'a kettle on a counter\n\nno clouds above the ridge';
  const [finding] = lintPrompt(body, { where: 'templates/x.md', bodyLine: 6 });
  assert.equal(finding.line, 8);
});

test('findings arrive in line order, so a report reads down the file', () => {
  const body = 'a kettle\nbeautiful and sunlit\nno clouds';
  assert.deepEqual(codes(lintPrompt(body)), ['vague', 'negative']);
  assert.deepEqual(
    lintPrompt(body).map((finding) => finding.line),
    [2, 3],
  );
});
