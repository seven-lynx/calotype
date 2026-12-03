// The profile hash is the seed's input, so a hash that moved when nothing moved would make every
// resume decide the work was different and re-render the whole edition. The properties that
// matter are order-invariance, prose-inertness and change-sensitivity, and none of them is worth
// asserting with three examples.
//
// The generator draws the two halves apart on purpose. A bag of arbitrary keys would prove
// nothing here: the hash drops every key outside `RENDER_KEYS`, so a property about prose is only
// a property if the profile carries prose and a render beside it.

import assert from 'node:assert/strict';
import fc from 'fast-check';
import test from 'node:test';

import { RENDER_KEYS, canonical, hashProfile } from '../src/profiles.js';

const scalar = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null));

/** The half a seed may follow: some of the render keys, each with one value. */
const renderish = fc
  .tuple(
    fc.uniqueArray(fc.constantFrom(...RENDER_KEYS), { minLength: 1, maxLength: RENDER_KEYS.length }),
    fc.array(scalar, { minLength: RENDER_KEYS.length, maxLength: RENDER_KEYS.length }),
  )
  .map(([keys, values]) => Object.fromEntries(keys.map((key, index) => [key, values[index]])));

/** The half a seed must ignore: prose, bookkeeping, a name, a licence, a nested object. */
const PROSE = ['note', 'description', 'expect', 'files', 'name', 'license', 'comments'];
const proseish = fc.dictionary(
  fc.constantFrom(...PROSE),
  fc.oneof(scalar, fc.dictionary(fc.string({ minLength: 1, maxLength: 4 }), scalar), fc.array(scalar)),
  { minKeys: 1, maxKeys: 4 },
);

test('a profile hashes the same whatever order its keys were written in', () => {
  fc.assert(
    fc.property(renderish, (object) => {
      const reversed = Object.fromEntries(Object.entries(object).reverse());
      assert.equal(canonical(object), canonical(reversed));
      assert.equal(hashProfile(object), hashProfile(reversed));
    }),
  );
});

test('200 edits to prose move no hash, which is what a resume rests on', () => {
  let mutations = 0;
  fc.assert(
    fc.property(renderish, proseish, proseish, (render, before, after) => {
      const bare = hashProfile(render);
      assert.equal(hashProfile({ ...render, ...before }), bare);
      assert.equal(hashProfile({ ...render, ...after }), bare);
      assert.equal(hashProfile({ ...render, ...before, ...after }), bare);
      mutations += 1;
    }),
    { numRuns: 200 },
  );
  assert.equal(mutations, 200);
});

test('one changed number is a different hash', () => {
  fc.assert(
    fc.property(renderish, fc.integer(), fc.integer(), (object, a, b) => {
      fc.pre(a !== b);
      assert.notEqual(hashProfile({ ...object, steps: a }), hashProfile({ ...object, steps: b }));
    }),
  );
});

test('a hash is always 64 hex characters, whatever it hashed', () => {
  fc.assert(
    fc.property(renderish, (object) => {
      assert.match(hashProfile(object), /^[0-9a-f]{64}$/);
    }),
  );
});
