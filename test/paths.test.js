// A run is a directory, and its name is a timestamp that has to sort, stay unique within a
// second, and survive Windows: a colon in a path there is not a legal character, and that is
// the one mistake this file exists to make impossible.

import assert from 'node:assert/strict';
import path from 'node:path';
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

// The layout, spelled as segments rather than as one literal: `path.join` under a `C:\work` root is
// mixed separators on POSIX, so a test that pins the backslashes only passes where it was written.
test('an image and its sidecar sit beside each other under the run', () => {
  const root = path.join('work');
  const image = imagePath(root, 'stamp', '0007__cup__s42');
  const sidecar = sidecarPath(root, 'stamp', '0007__cup__s42');
  const layout = (file) => file.split(/[\\/]/);
  assert.deepEqual(layout(image), ['work', 'runs', 'stamp', 'images', '0007__cup__s42.png']);
  assert.deepEqual(layout(sidecar), ['work', 'runs', 'stamp', 'images', '0007__cup__s42.json']);
  assert.equal(path.dirname(image), path.dirname(sidecar), 'the sidecar does not sit beside its image');
});
