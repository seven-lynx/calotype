// The bytes, the record beside them, and the order between the two.
//
// ComfyUI keeps a rendered image in its own output directory: `/history/<id>` reports the file it
// wrote as `{ filename, subfolder, type }`, and `/view` hands the bytes back. Two files land in
// `runs/<stamp>/images/` - the PNG, and the sidecar beside it in the shape `docs/plan.md` fixes,
// so an image is never separated from the sentence that made it.
//
// The sidecar is written first, and that order is the whole of the crash story: a kill between the
// two writes leaves a record with no image, which the next run renders again, and never an image
// with no record, which nobody can reproduce. Both writes go through `writeAtomic`, so neither file
// is ever visible half-written, and the `sha256` in the sidecar is the hash of the bytes that were
// renamed into place - the same buffer, not a second read.
//
// Nothing here opens a socket. The request goes through an injected `fetch`, the same seam the
// engine client uses, so the suite writes a real PNG into a real directory with no engine running.

import { createHash } from 'node:crypto';

import { EngineError } from './engine/comfyui.js';
import { writeAtomic } from './fsx.js';
import { isLegal } from './naming.js';
import { imagePath, sidecarPath } from './paths.js';

/** The `version` every sidecar carries (D6). Bumped only when a field's meaning changes. */
export const SIDECAR_VERSION = 1;

/** The fields only the bytes can answer, so a record that carries one is asking to be lied about. */
const FROM_BYTES = ['version', 'bytes', 'sha256'];

/**
 * The first eight bytes of every PNG. A 200 whose body is something else is an auth proxy or a
 * captive portal in front of ComfyUI answering for it, and refusing at the door is better than
 * writing an HTML login page as `0002__a-cup__s42.png` and finding out at open time.
 */
export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The hash a sidecar records and the test recomputes: the identity of one image's bytes. */
export function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * The `/view` URL for one file ComfyUI reported. `type` is `output` unless the history said
 * otherwise - a `temp` preview is not an edition, and the caller passes it only when it means it.
 *
 * A missing filename is a bug in the caller and not a plan error: the filename came from the
 * engine's own history entry, and nothing a person wrote can leave it out.
 */
export function viewUrl(baseUrl, { filename, subfolder = '', type = 'output' } = {}) {
  if (typeof filename !== 'string' || filename === '') {
    throw new Error('a view needs the filename the history reported: viewUrl(base, { filename })');
  }
  const base = String(baseUrl).replace(/\/+$/, '');
  const query = new URLSearchParams({ filename, subfolder: String(subfolder ?? ''), type: String(type ?? 'output') });
  return `${base}/view?${query.toString()}`;
}

/**
 * The bytes of one rendered image. Every way this fails is the engine's or the network's, so it is
 * an `EngineError` - exit 2 - and the message says which: unreachable, too slow, a status, or a
 * body that is not a PNG.
 */
export async function fetchView({ baseUrl, fetch = globalThis.fetch, ref, timeoutMs = 30000 } = {}) {
  const url = viewUrl(baseUrl, ref);
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const code = error?.name === 'TimeoutError' ? 'timeout' : 'unreachable';
    const why = code === 'timeout' ? `no answer within ${timeoutMs} ms` : error.message;
    throw new EngineError(`engine unreachable at ${url}: ${why}`, { code });
  }

  let body;
  try {
    body = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    // A connection that dies mid-body is not a status: the engine answered and then stopped.
    throw new EngineError(`engine stopped mid-answer at ${url}: ${error.message}`, { code: 'body' });
  }

  if (!response.ok) {
    throw new EngineError(`engine answered ${response.status} for ${ref.filename}`, {
      code: 'status',
      status: response.status,
      body: body.subarray(0, 200).toString('utf8'),
    });
  }
  if (body.length < PNG_MAGIC.length || !body.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    throw new EngineError(
      `engine answered ${response.status} for ${ref.filename} with ${body.length} bytes that are not a PNG - an auth proxy in front of ComfyUI is the usual cause`,
      { code: 'body', status: response.status, body: body.subarray(0, 200).toString('utf8') },
    );
  }
  return { bytes: body, url, sha256: sha256(body) };
}

/**
 * The sidecar's record: what the caller decided about the step, the version this module stamps, and
 * the two numbers only the bytes can answer. A record that already carries one of those three is
 * refused rather than quietly overwritten - the same rule `openJournal` holds for `seq`, and for the
 * same reason: a hash supplied by the caller is a hash nothing checked.
 */
export function sidecarOf(record, { bytes, sha256: digest } = {}) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error('a sidecar holds a record: sidecarOf({ step, seed, prompt, ... }, bytes)');
  }
  for (const name of FROM_BYTES) {
    if (name in record) {
      throw new Error(`a sidecar carries no ${name}: the bytes answer it, and this record asked for its own`);
    }
  }
  if (!Number.isSafeInteger(bytes) || bytes < 1) {
    throw new Error(`a sidecar records the bytes written; got ${JSON.stringify(bytes)}`);
  }
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) {
    throw new Error(`a sidecar records a sha256 of the bytes written; got ${JSON.stringify(digest)}`);
  }
  return { version: SIDECAR_VERSION, ...record, bytes, sha256: digest };
}

/**
 * The name has to be one a run would have built. `imageName` in `naming.js` makes it, so a foreign
 * one is a bug in here and exits 1: refusing it as a plan error would blame the operator for a
 * string no operator writes.
 */
function checkName(name) {
  if (typeof name !== 'string' || !isLegal(name)) {
    throw new Error(`a shot needs a name naming.js could have built; got ${JSON.stringify(name)}`);
  }
  return name;
}

/**
 * A body has to be bytes, and there have to be some. A string would be written as UTF-8 under a
 * `.png` name and only fail when someone opened it; an empty body is what a truncated download
 * looks like, and it would hash, rename and leave a file that is a PNG by name only.
 */
function asImage(bytes) {
  if (!ArrayBuffer.isView(bytes)) {
    throw new Error(`a shot needs the bytes of an image; got ${bytes === null ? 'null' : typeof bytes}`);
  }
  if (bytes.byteLength === 0) throw new Error('a shot needs the bytes of an image; got 0');
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * One sidecar, written atomically, under the image's own stem: `0002__a-cup__s42.json` beside
 * `0002__a-cup__s42.png`. `record` is finished - `sidecarOf` is what finishes it - so this function
 * has nothing left to decide.
 */
export function writeSidecar({ root, stamp, name, record } = {}) {
  const file = sidecarPath(root, stamp, checkName(name));
  writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
  return file;
}

/**
 * The PNG, written atomically, and the identity of what landed: the byte count and the hash are
 * taken from the same buffer that was renamed into place.
 */
export function writeImage({ root, stamp, name, bytes } = {}) {
  const data = asImage(bytes);
  const file = imagePath(root, stamp, checkName(name));
  writeAtomic(file, data);
  return { file, bytes: data.length, sha256: sha256(data) };
}

/**
 * One image and its record, sidecar first. The state a kill leaves is the sidecar alone, so a reader
 * that finds an image always finds the sentence that explains it; and an image that cannot land
 * leaves a sidecar the next run overwrites, not a file with no provenance.
 */
export function writeShot({ root, stamp, name, bytes, record } = {}) {
  const data = asImage(bytes);
  const digest = sha256(data);
  const sidecar = writeSidecar({ root, stamp, name, record: sidecarOf(record, { bytes: data.length, sha256: digest }) });
  const image = writeImage({ root, stamp, name, bytes: data });
  return { name, image: image.file, sidecar, bytes: image.bytes, sha256: digest };
}
