// The log is the record: `runs/<stamp>/events.jsonl`, one JSON object per line, appended and never
// edited. `resume`, `status` and a later `run.csv` read the fold of it, so the one thing this
// module must not do is rewrite a line that is already on disk.
//
// A kill lands mid-write, which is why the line is written and flushed before `append` returns:
// the worst a kill can do is tear the last line, and the fold drops that line with a warn. What it
// cannot do is lose an event that `append` already said it wrote.
//
// `seq` is stamped here and is not the caller's to supply. A run that numbered its own events
// would be a second log inside the log, and the fold could not tell an event that was never
// written from one that was written twice.

import { closeSync, existsSync, fsyncSync, openSync, readFileSync, readSync, statSync, writeSync } from 'node:fs';

import { realClock } from './clock.js';
import { EnvironmentError, PlanError } from './errors.js';

/** The `v` every event carries. Bumped only when a line's meaning changes under its old shape. */
export const EVENT_VERSION = 1;

/** The fields this module stamps, so an event that carries one is asking to be recorded twice. */
const STAMPED = ['v', 'ts', 'seq'];

const NEWLINE = 0x0a;

function pad(value, width) {
  return String(value).padStart(width, '0');
}

/**
 * `2026-12-02T14:31:08.123+01:00` - a local ISO with the offset it was read at, because whoever
 * reads the log is at the machine that wrote it. The run's *directory* is UTC (D2) and names the
 * same instant, so the two never disagree about which moment a run is; this one says which wall
 * clock the operator was looking at.
 */
export function localIso(ms) {
  const at = new Date(ms);
  const offset = -at.getTimezoneOffset();
  const sign = offset < 0 ? '-' : '+';
  const absolute = Math.abs(offset);
  return (
    `${pad(at.getFullYear(), 4)}-${pad(at.getMonth() + 1, 2)}-${pad(at.getDate(), 2)}` +
    `T${pad(at.getHours(), 2)}:${pad(at.getMinutes(), 2)}:${pad(at.getSeconds(), 2)}` +
    `.${pad(at.getMilliseconds(), 3)}` +
    `${sign}${pad(Math.floor(absolute / 60), 2)}:${pad(absolute % 60, 2)}`
  );
}

/** Whether the file ends without a newline: the mark a kill leaves behind, and only that. */
function endsUnterminated(file) {
  if (!existsSync(file)) return false;
  const { size } = statSync(file);
  if (size === 0) return false;
  const fd = openSync(file, 'r');
  try {
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    return last[0] !== NEWLINE;
  } finally {
    closeSync(fd);
  }
}

/**
 * A line the reader could not make an event of. The final line is the one a kill can tear, and a
 * torn line is a `warn` rather than a failure: the run before it is still the record of what
 * happened, and refusing to read the log would lose all of it to the last half-written byte.
 *
 * Any other line that is not an event is the log having been edited, or written by something that
 * was not this tool, and it says so - the fold goes on, because the events around it are still true.
 */
function unreadable(where, line, final) {
  return final
    ? {
        kind: 'torn',
        line,
        message: `${where}:${line} is not a whole line - a kill lands mid-write, so it is dropped and the run before it is what the log says`,
      }
    : {
        kind: 'line',
        line,
        message: `${where}:${line} is not an event - the log was edited, or written by something else`,
      };
}

/**
 * The log on disk as events, with what reading it could not make of. `where` is the path a person
 * should be shown: `runs/<stamp>/events.jsonl`, not the absolute one, because the message is read in
 * the project and not in a stack trace.
 *
 * A missing log is a plan error and not an empty report: a run writes its log before its first
 * image, so a run directory without one is a directory nobody may call a run. A log that exists and
 * cannot be read is the machine's problem, and exits 2.
 */
export function readEvents(file, { where = file } = {}) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new PlanError(
        `${where} is missing - a run writes its log before its first image, so a directory without one is not a run`,
      );
    }
    throw new EnvironmentError(`${where} cannot be read: ${error.message}`);
  }

  const lines = text.split('\n');
  // The newline that ends the last line is not a line: every append writes one, so the split always
  // leaves an empty tail and counting it would invent a torn line on a log that is whole.
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();

  const events = [];
  const warnings = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = index + 1;
    const final = index === lines.length - 1;
    let event;
    try {
      event = JSON.parse(lines[index]);
    } catch {
      warnings.push(unreadable(where, line, final));
      continue;
    }
    if (event === null || typeof event !== 'object' || Array.isArray(event)) {
      warnings.push(unreadable(where, line, final));
      continue;
    }
    if (event.v !== EVENT_VERSION) {
      // A version this reader does not know is a line it must not guess at. It is skipped, and it
      // is named: folding half an event is how a count ends up one image short with no explanation.
      warnings.push({
        kind: 'version',
        line,
        message: `${where}:${line} is v ${JSON.stringify(event.v)}, and this reader knows v ${EVENT_VERSION} - skipped`,
      });
      continue;
    }
    events.push(event);
  }

  return { events, warnings };
}

/**
 * The journal is an object and not a module-level handle, so a run owns exactly one and a test owns
 * exactly one: `close` is part of the contract, because the descriptor is the only thing that knows
 * where the next line goes.
 *
 * `seq` starts where the caller says, and that is what makes `resume` possible: a resumed run is
 * handed the fold's `nextSeq` and continues the numbering instead of starting a second log.
 */
export function openJournal({ file, clock = realClock(), seq = 1 } = {}) {
  if (typeof file !== 'string' || file === '') {
    throw new Error('a journal needs a file: openJournal({ file })');
  }
  if (!Number.isSafeInteger(seq) || seq < 1) {
    throw new Error(`a journal starts at a whole seq from 1 up, not ${JSON.stringify(seq)}`);
  }

  const fd = openSync(file, 'a');
  let next = seq;
  let open = true;

  // A kill can leave a fragment with no newline on it. Nothing already on disk is rewritten: the
  // fragment is terminated, so the next event is a line of its own rather than glued onto the
  // wreckage of one that never finished. The fold drops the fragment with a warn; it could not
  // drop a `step.done` that shared its line.
  if (endsUnterminated(file)) {
    writeSync(fd, '\n');
    fsyncSync(fd);
  }

  return {
    file,

    /** The number the next `append` will stamp, so a resumed run can ask where the log ends. */
    get nextSeq() {
      return next;
    },

    get isOpen() {
      return open;
    },

    /**
     * One line, stamped, written and flushed. The record is returned because the caller that logs a
     * step also prints its seq, and a second copy built outside this function is a second answer.
     */
    append(event) {
      if (!open) throw new Error(`the journal at ${file} is closed`);
      if (event === null || typeof event !== 'object') {
        throw new Error('an event is an object with a type: append({ type, ... })');
      }
      const { type } = event;
      if (typeof type !== 'string' || type.trim() === '') {
        throw new Error('an event needs a type: append({ type, ... })');
      }
      for (const name of STAMPED) {
        if (name in event) {
          throw new Error(`an event carries no ${name}: the journal stamps it, and ${type} asked for its own`);
        }
      }

      const record = { v: EVENT_VERSION, ts: localIso(clock.now()), seq: next, type };
      for (const [key, value] of Object.entries(event)) {
        if (key !== 'type') record[key] = value;
      }

      writeSync(fd, `${JSON.stringify(record)}\n`);
      fsyncSync(fd);
      next += 1;
      return record;
    },

    close() {
      if (!open) return;
      closeSync(fd);
      open = false;
    },
  };
}
