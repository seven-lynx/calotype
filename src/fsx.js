// A file that appears whole, or does not appear.
//
// Two things go wrong with a write that is not atomic: a kill leaves half a file under the name a
// later read trusts, and a reader that looks while the bytes are still arriving sees a truncated
// image and calls it corrupt. Both are answered the same way - write beside the file, flush, then
// rename - because within one directory a rename is the one step the file system makes appear to
// happen at once.
//
// The temp name is random rather than a counter: a temp left behind by a killed run is a case this
// tool does, and a name nobody can guess is a name that cannot be written over. `wx` is the other
// half of that, so the file is created fresh or the write stops.
//
// The data is flushed before the rename; the directory entry is not, because flushing a directory is
// not portable. A rename lost to a power cut costs one image, which the next run renders again, and
// not the edition.

import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import path from 'node:path';

import { EnvironmentError } from './errors.js';

/**
 * A string is written as UTF-8 and anything else has to be bytes already. A number, an object or a
 * `null` reaching this function is a bug in the caller, so it is an `Error` and exits 1, not an
 * `EnvironmentError` that would blame the machine.
 */
function asBytes(data) {
  if (typeof data === 'string') return Buffer.from(data, 'utf8');
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  throw new Error(`a write takes a string or bytes; got ${data === null ? 'null' : typeof data}`);
}

/**
 * `data` in `file`, with the parent directories created, and nothing left behind if it fails: the
 * temp file is unlinked whatever the error, so a run that stops on a full disk does not fill the
 * images directory with fragments a later `ls` has to explain.
 *
 * Every failure is the machine's - a permission, a full disk, a path too long - and exits 2. The
 * project cannot cause one: the paths are spelled in `paths.js` and the names are judged before a
 * render starts.
 */
export function writeAtomic(file, data) {
  const bytes = asBytes(data);
  const dir = path.dirname(file);
  const temp = path.join(dir, `.${path.basename(file)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`);
  let fd = -1;
  try {
    mkdirSync(dir, { recursive: true });
    fd = openSync(temp, 'wx');
    writeSync(fd, bytes);
    fsyncSync(fd);
    closeSync(fd);
    fd = -1;
    renameSync(temp, file);
    return file;
  } catch (error) {
    if (fd !== -1) {
      try {
        closeSync(fd);
      } catch {
        // The descriptor is being abandoned with the temp file; failing to close it changes nothing.
      }
    }
    try {
      unlinkSync(temp);
    } catch {
      // It may never have been created: `openSync` is inside the same `try` as `mkdirSync`.
    }
    throw new EnvironmentError(`${file} cannot be written: ${error.message}`);
  }
}
