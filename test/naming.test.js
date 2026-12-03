// A name is decided once and then has to survive the filesystem it lands on, so the rules are pinned
// here instead of being discovered by a render that cannot open what it just wrote. The budget is
// the case worth testing twice: a prompt is allowed to be long, and the name it produces is not.
//
// The seed used below is `seed.test.js`'s golden vector - the first row of the grid `init` writes -
// so this file and that one describe the same image.

import assert from 'node:assert/strict';
import test from 'node:test';

import { PlanError } from '../src/errors.js';
import { MAX_NAME, NAME_PATTERN, RESERVED, imageName, isLegal, slugOf } from '../src/naming.js';

/** The first row of `vars/example.csv`, the name `parseVars` gives it. */
const ROW = { name: 'a matte black coffee tumbler' };

/** The golden seed for that row: fifteen digits, and the longest a name usually has to carry. */
const SEED = 665593907688707;

/** One call with every part given, so each test can change exactly one of them. */
const at = (over = {}) => imageName({ step: 1, row: ROW, seed: SEED, ...over });

test('a name is the ordinal, the slug and the seed', () => {
  assert.equal(at(), '0001__a-matte-black-coffee-tumbler__s665593907688707');
});

test('the ordinal is four digits, so a directory lists in render order', () => {
  assert.equal(at({ step: 7 }), '0007__a-matte-black-coffee-tumbler__s665593907688707');
  assert.match(at({ step: 12 }), /^0012__/);
  // Past 9999 the ordinal widens rather than wrapping: an edition that size still names its files.
  assert.match(at({ step: 10000 }), /^10000__/);
});

test('a reserved name is made legal by the ordinal in front of it', () => {
  assert.equal(imageName({ step: 1, row: { name: 'CON' }, seed: 42 }), '0001__con__s42');
  assert.ok(RESERVED.has('con'));
  assert.ok(isLegal('0001__con__s42'), 'the whole stem is what Windows refuses, and it is not CON');
  for (const name of ['aux', 'nul', 'COM1', 'lpt9']) {
    assert.ok(isLegal(imageName({ step: 1, row: { name }, seed: 42 })), name);
  }
});

test('a prompt too long for the budget is cut, not refused', () => {
  const long = 'a matte black coffee tumbler standing on a weathered oak desk in soft window light, 35mm';
  assert.ok(long.length > MAX_NAME);
  const name = at({ row: { name: long } });
  assert.equal(name.length, MAX_NAME);
  assert.match(name, NAME_PATTERN);
  assert.ok(name.startsWith('0001__a-matte-black-coffee'));
  assert.ok(name.endsWith(`__s${SEED}`));
  // The cut never leaves a separator with nothing after it.
  assert.ok(!name.includes('--'));
});

test('a slash, a trailing dot and a row of dots all give a legal name', () => {
  assert.equal(slugOf('a/b'), 'a-b');
  assert.equal(slugOf('a cup.'), 'a-cup');
  assert.equal(slugOf('..'), 'image');
  assert.equal(at({ row: { name: 'a/b' } }), '0001__a-b__s665593907688707');
  assert.equal(imageName({ step: 1, row: { name: '..' }, seed: 42 }), '0001__image__s42');
});

test('the characters Windows refuses never reach a name', () => {
  const nasty = 'a<>:"|?*\u0007cup';
  assert.equal(slugOf(nasty), 'a-cup');
  for (const name of ['a\\b', 'a:b', 'a\u0000b', 'a\nb', 'a\tb']) {
    assert.ok(!/[<>:"/\\|?*\u0000-\u001f]/.test(slugOf(name)), JSON.stringify(name));
  }
});

test('an accent folds to ASCII and an emoji is dropped', () => {
  assert.equal(slugOf('café'), 'cafe');
  assert.equal(slugOf('  A  Matte   BLACK  cup '), 'a-matte-black-cup');
  assert.equal(slugOf('🎈 balloon'), 'balloon');
  assert.equal(slugOf('🎈'), 'image');
});

test('the same three parts give the same name twice, and another seed another name', () => {
  assert.equal(at(), at());
  assert.notEqual(at({ seed: SEED + 1 }), at());
  assert.notEqual(at({ step: 2 }), at());
});

test('two rows that share a prefix are still two files', () => {
  const lid = { name: 'a matte black coffee tumbler with a lid' };
  assert.equal(at({ step: 2, row: lid }), '0002__a-matte-black-coffee-tumbler-with-a__s665593907688707');
  assert.notEqual(at({ step: 2, row: lid }), at());
});

test('a step that is not a whole number from one up is refused', () => {
  for (const step of [0, -1, 1.5, Number.NaN, '2', null, undefined]) {
    assert.throws(
      () => at({ step }),
      (error) => error instanceof PlanError && /step of 1 or more/.test(error.message),
      `step ${String(step)}`,
    );
  }
});

test('a seed that is not a whole number from zero up is refused', () => {
  for (const seed of [-1, 1.5, Number.NaN, '42', null, undefined]) {
    assert.throws(
      () => at({ seed }),
      (error) => error instanceof PlanError && /seed of 0 or more/.test(error.message),
      `seed ${String(seed)}`,
    );
  }
});

test('every name is inside the budget, of the right shape and legal', () => {
  const rows = [ROW, { name: 'CON' }, { name: 'a/b' }, { name: '..' }, { name: '🎈' }, { name: 'x'.repeat(200) }];
  for (const step of [1, 42, 9999, 10000]) {
    for (const row of rows) {
      for (const seed of [0, 42, SEED, 2 ** 52 - 1]) {
        const name = imageName({ step, row, seed });
        const where = `${step} / ${JSON.stringify(row.name)} / ${seed}`;
        assert.ok(name.length <= MAX_NAME, `${where}: ${name.length} characters`);
        assert.match(name, NAME_PATTERN, where);
        assert.ok(isLegal(name), where);
      }
    }
  }
});

test('a name that arrives from somewhere else is judged, not trusted', () => {
  assert.ok(isLegal('0007__cup__s42'));
  assert.ok(isLegal('com0'), 'only com1 to com9 are reserved');
  assert.ok(isLegal('a cup'), 'a space inside a name is legal, though nothing here builds one');
  for (const name of ['con', 'CON.txt', 'con ', 'lpt9', 'nul.json', 'a.', 'a ', '', '.', '..', 'a/b', 'a\\b', 'x'.repeat(MAX_NAME + 1)]) {
    assert.equal(isLegal(name), false, JSON.stringify(name));
  }
});
