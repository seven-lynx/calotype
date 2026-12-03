// The profile hash is the seed's input, so a hash that moved when nothing moved would make every
// resume decide the work was different and re-render the whole edition. The properties that
// matter are order-invariance and change-sensitivity, and neither is worth asserting with three
// examples.

import assert from 'node:assert/strict';
import fc from 'fast-check';
import test from 'node:test';

import { canonical, hashProfile } from '../src/profiles.js';

const scalar = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(null));
const profileish = fc.dictionary(fc.string({ minLength: 1, maxLength: 6 }), scalar);

test('a profile hashes the same whatever order its keys were written in', () => {
  fc.assert(
    fc.property(profileish, (object) => {
      const reversed = Object.fromEntries(Object.entries(object).reverse());
      assert.equal(canonical(object), canonical(reversed));
      assert.equal(hashProfile(object), hashProfile(reversed));
    }),
  );
});

test('one changed number is a different hash', () => {
  fc.assert(
    fc.property(profileish, fc.integer(), fc.integer(), (object, a, b) => {
      fc.pre(a !== b);
      assert.notEqual(hashProfile({ ...object, steps: a }), hashProfile({ ...object, steps: b }));
    }),
  );
});

test('a hash is always 64 hex characters, whatever it hashed', () => {
  fc.assert(
    fc.property(profileish, (object) => {
      assert.match(hashProfile(object), /^[0-9a-f]{64}$/);
    }),
  );
});
