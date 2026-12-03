// A run is a directory, and its name is a timestamp that has to sort, stay unique within a
// second, and survive Windows: a colon in a path there is not a legal character, and that is
// the one mistake this file exists to make impossible.

import assert from 'node:assert/strict';
import test from 'node:test';

import { imagePath, runStamp, sidecarPath } from '../src/paths.js';

test('a stamp is sortable, millisecond-precise and legal on Windows', () => {
  assert.equal(runStamp(new Date('2026-12-02T14:31:08.123Z')), '2026-12-02T14-31-08-123Z');
  assert.equal(/[:*?"<>|]/.test(runStamp(new Date())), false);
});

test('two runs in the same second land in different directories', () => {
  const a = runStamp(new Date('2026-12-02T14:31:08.100Z'));
  const b = runStamp(new Date('2026-12-02T14:31:08.101Z'));
  assert.notEqual(a, b);
  assert.deepEqual([a, b].sort(), [a, b]);
});

test('an image and its sidecar sit beside each other under the run', () => {
  const root = 'C:\\work';
  assert.equal(imagePath(root, 'stamp', '0007__cup__s42'), 'C:\\work\\runs\\stamp\\images\\0007__cup__s42.png');
  assert.equal(sidecarPath(root, 'stamp', '0007__cup__s42'), 'C:\\work\\runs\\stamp\\images\\0007__cup__s42.json');
});
