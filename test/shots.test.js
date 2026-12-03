// An image and its sidecar are two files that have to agree, and a run can be killed between them.
// So the three things proved here are the three a render depends on: the bytes that land are the
// bytes the engine answered and the hash beside them is that same buffer, the sidecar is on disk
// before the image ever is, and a write that cannot land leaves neither a half file nor a temp one.
//
// No engine, no port, no GPU: `/view` is a fake `fetch` answering bytes this file built, and the
// directory is the throwaway tree the rest of the suite uses.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import test from 'node:test';

import { EngineError } from '../src/engine/comfyui.js';
import { EnvironmentError, PlanError } from '../src/errors.js';
import { imageName } from '../src/naming.js';
import { imagePath, imagesDir, sidecarPath } from '../src/paths.js';
import { PNG_MAGIC, SIDECAR_VERSION, fetchView, sha256, sidecarOf, viewUrl, writeShot, writeSidecar } from '../src/shots.js';
import { makeRoot, remove } from './tree.js';

const STAMP = '2026-12-02T14-31-08-123Z';
const SEED = 665593907688707;
const NAME = imageName({ step: 2, row: { name: 'a matte black tumbler' }, seed: SEED });
const REF = { filename: 'calotype_00002_.png', subfolder: '', type: 'output' };

/** A body that starts like a PNG and then says what test it came from, so two shots differ. */
function png(tail = 'tumbler') {
  return Buffer.concat([PNG_MAGIC, Buffer.from(tail, 'utf8')]);
}

/** The record a run would hand over, with the fields `docs/plan.md` lists and nothing stamped. */
function record(overrides = {}) {
  return {
    name: 'a matte black tumbler',
    step: 2,
    seed: SEED,
    prompt: 'a matte black tumbler on a weathered oak desk, soft window light',
    negative: '',
    template: { file: 'templates/tumbler.md', sha256: 'a'.repeat(64) },
    vars: { surface: 'oak' },
    profile: 'klein-4b-fp8',
    profileHash: 'b'.repeat(64),
    graph: 'flux2',
    width: 1024,
    height: 1024,
    ...overrides,
  };
}

/** An empty project in the temp directory, removed after the test even if the test threw. */
function aRoot(t) {
  const root = makeRoot();
  t.after(() => remove(root));
  return root;
}

/** The names in the run's `images/`, sorted, so a test can say exactly what is there. */
function names(root) {
  return readdirSync(imagesDir(root, STAMP)).sort();
}

/** A `fetch` that answers one body, remembering the url it was asked for. */
function answering(body, { status = 200 } = {}) {
  const calls = [];
  return {
    calls,
    fetch: async (url, options) => {
      calls.push({ url, options });
      return new Response(body, { status });
    },
  };
}

test('the view url names the file the history reported, encoded once', () => {
  assert.equal(
    viewUrl('http://127.0.0.1:8188/', { filename: 'calotype_00002_.png', subfolder: 'a b', type: 'output' }),
    'http://127.0.0.1:8188/view?filename=calotype_00002_.png&subfolder=a+b&type=output',
  );
  // The default is the output directory: a temp preview is not an edition.
  assert.match(viewUrl('http://box:8188', { filename: 'x.png' }), /type=output$/);
});

test('the bytes /view answers are the bytes, and the hash is of them', async () => {
  const body = png();
  const { fetch, calls } = answering(body);
  const view = await fetchView({ baseUrl: 'http://127.0.0.1:8188', fetch, ref: REF });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, viewUrl('http://127.0.0.1:8188', REF));
  assert.deepEqual(view.bytes, body);
  assert.equal(view.sha256, createHash('sha256').update(body).digest('hex'));
});

test('a 500 is a status, not an empty image', async () => {
  const { fetch } = answering('engine is down', { status: 500 });
  await assert.rejects(fetchView({ baseUrl: 'http://box:8188', fetch, ref: REF }), (error) => {
    assert.ok(error instanceof EngineError);
    assert.ok(error instanceof EnvironmentError, 'an engine failure is the machine, so it exits 2');
    assert.equal(error.code, 'status');
    assert.equal(error.status, 500);
    assert.match(error.body, /engine is down/);
    return true;
  });
});

test('a 200 that is not a PNG is refused rather than written under a .png name', async () => {
  const { fetch } = answering('<html><body>sign in</body></html>', { status: 200 });
  await assert.rejects(fetchView({ baseUrl: 'http://box:8188', fetch, ref: REF }), (error) => {
    assert.equal(error.code, 'body');
    assert.match(error.message, /not a PNG/);
    return true;
  });
});

test('a fetch that never answers is a timeout, and one that cannot connect is unreachable', async () => {
  const slow = async () => {
    throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  };
  await assert.rejects(fetchView({ baseUrl: 'http://box:8188', fetch: slow, ref: REF, timeoutMs: 5 }), (error) => {
    assert.equal(error.code, 'timeout');
    assert.match(error.message, /no answer within 5 ms/);
    return true;
  });

  const refused = async () => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:8188');
  };
  await assert.rejects(fetchView({ baseUrl: 'http://box:8188', fetch: refused, ref: REF }), (error) => {
    assert.equal(error.code, 'unreachable');
    assert.match(error.message, /ECONNREFUSED/);
    return true;
  });
});

test('one shot is two files, and the sha256 in the sidecar is the image on disk', (t) => {
  const root = aRoot(t);
  const bytes = png();
  const shot = writeShot({ root, stamp: STAMP, name: NAME, bytes, record: record() });

  // Exactly the image and its record: a temp file that survived would be a third name here.
  assert.deepEqual(names(root), [`${NAME}.json`, `${NAME}.png`]);
  assert.equal(shot.image, imagePath(root, STAMP, NAME));
  assert.equal(shot.sidecar, sidecarPath(root, STAMP, NAME));

  const onDisk = readFileSync(imagePath(root, STAMP, NAME));
  assert.deepEqual(onDisk, bytes, 'the bytes that landed are the bytes that were fetched');

  const sidecar = JSON.parse(readFileSync(sidecarPath(root, STAMP, NAME), 'utf8'));
  assert.equal(sidecar.version, SIDECAR_VERSION);
  assert.equal(sidecar.sha256, createHash('sha256').update(onDisk).digest('hex'));
  assert.equal(sidecar.sha256, shot.sha256);
  assert.equal(sidecar.bytes, statSync(imagePath(root, STAMP, NAME)).size);
  assert.equal(sidecar.prompt, record().prompt);
  assert.equal(sidecar.seed, SEED);
  assert.equal(sidecar.name, 'a matte black tumbler');
});

test('the sidecar lands first, so the state a kill leaves is a record and no image', (t) => {
  const root = aRoot(t);
  const bytes = png();
  // This is exactly what a kill between the two writes leaves on disk - no signal needed.
  writeSidecar({ root, stamp: STAMP, name: NAME, record: sidecarOf(record(), { bytes: bytes.length, sha256: sha256(bytes) }) });

  assert.deepEqual(names(root), [`${NAME}.json`]);
  assert.equal(existsSync(imagePath(root, STAMP, NAME)), false, 'a reader never finds an image without its record');
});

test('an image that cannot land leaves no image, no temp, and blames the machine', (t) => {
  const root = aRoot(t);
  // A directory where the PNG goes: the rename cannot replace it, whatever the file system calls that.
  mkdirSync(imagePath(root, STAMP, NAME), { recursive: true });

  assert.throws(
    () => writeShot({ root, stamp: STAMP, name: NAME, bytes: png(), record: record() }),
    (error) => {
      assert.ok(error instanceof EnvironmentError);
      assert.equal(error instanceof PlanError, false, 'a disk that refuses a write is not the project');
      assert.match(error.message, /cannot be written/);
      return true;
    },
  );

  assert.deepEqual(names(root), [`${NAME}.json`, `${NAME}.png`], 'the record, and the directory that stopped the rename');
  assert.ok(statSync(imagePath(root, STAMP, NAME)).isDirectory(), 'nothing was written over it');
  assert.ok(names(root).every((entry) => !entry.includes('.tmp-')), 'the temp file was cleaned up');
});

test('an empty body is refused rather than renamed into a 0-byte png', (t) => {
  const root = aRoot(t);
  assert.throws(
    () => writeShot({ root, stamp: STAMP, name: NAME, bytes: Buffer.alloc(0), record: record() }),
    /needs the bytes of an image/,
  );
  // A string is not bytes: written as UTF-8 under a `.png` name it would only fail at open time.
  assert.throws(
    () => writeShot({ root, stamp: STAMP, name: NAME, bytes: 'not a png', record: record() }),
    /needs the bytes of an image/,
  );
  assert.equal(existsSync(imagesDir(root, STAMP)), false, 'nothing was created for a shot that never happened');
});

test('a sidecar carries no version, length or hash of its own', () => {
  const bytes = png();
  for (const field of ['version', 'bytes', 'sha256']) {
    assert.throws(
      () => sidecarOf(record({ [field]: 1 }), { bytes: bytes.length, sha256: sha256(bytes) }),
      /carries no/,
      `${field} is the bytes' answer, not the caller's`,
    );
  }
  assert.equal(sidecarOf(record(), { bytes: bytes.length, sha256: sha256(bytes) }).version, SIDECAR_VERSION);
});

test('a name no run would have built is a bug in the tool, not a plan error', (t) => {
  const root = aRoot(t);
  assert.throws(
    () => writeShot({ root, stamp: STAMP, name: '../escape', bytes: png(), record: record() }),
    (error) => {
      assert.equal(error instanceof PlanError, false);
      assert.match(error.message, /naming\.js could have built/);
      return true;
    },
  );
  assert.equal(existsSync(imagesDir(root, STAMP)), false);
});
