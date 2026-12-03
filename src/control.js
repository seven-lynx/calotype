// A pause is a boundary, not a kill: a signal is recorded as a wish and the loop reads it between
// images, so the image in flight lands with its bytes and its event and the run stops after it. That
// is the whole difference from Ctrl-C with no handler installed - and it is what makes a paused log
// a `resume` rather than a hole.
//
// Two sources, one answer (D3): a SIGINT delivered to this process, and a `runs/<stamp>/.pause` file
// written by something outside it. The file exists because a sibling `calotype pause` cannot reach a
// running render on Windows; a file can.
//
// The second signal in the same run is an abort and not another pause: one Ctrl-C is "stop when you
// can", two is "I mean it", and a shell that swallowed the first is not a reason to ask a third time.
//
// The third source is the clock: `--max-minutes` is a wish the operator made in advance, so it is
// read at the same boundary and answered the same way - the image in flight lands. It is a `BUDGET`
// and not an `ABORT` because the log a budget leaves is one a `resume` finishes; the exit code 4 is
// what tells a script the run stopped rather than ended.
//
// `eject` shares this file and none of that machinery: it stops nothing and writes nothing. It asks
// the engine to unload every model and then measures the memory that came back, because a 200 from
// `/free` is a request the worker may not have acted on yet.

import { existsSync, unlinkSync } from 'node:fs';

import { EnvironmentError } from './errors.js';
import { PAUSE_FILE } from './paths.js';

/** The three answers a loop can get, spelled once so `run` branches on a name and not on a string. */
export const PAUSE = 'pause';
export const ABORT = 'abort';
export const BUDGET = 'budget';

/** The signal count at which a stop becomes an abort. Unix habit, and the one everybody has. */
export const ABORT_AFTER = 2;

/** Whether the file that stops a run from outside is there. A run with no sentinel path has none. */
export function sentinelSeen(file) {
  return typeof file === 'string' && file !== '' && existsSync(file);
}

/**
 * Consume the sentinel, because the verb that answers a stop is the one that clears it: a `.pause`
 * left on disk would stop the `resume` it was asked for at its first boundary. A file that cannot be
 * removed is the machine's problem and not the operator's, so it exits 2 by type rather than turning
 * into a resume that stops for a reason nobody can see.
 */
export function clearSentinel(file, { where = file } = {}) {
  if (!sentinelSeen(file)) return false;
  try {
    unlinkSync(file);
  } catch (error) {
    throw new EnvironmentError(`${where} cannot be removed: ${error.message} - a sentinel left there stops the resume it asked for`);
  }
  return true;
}

/**
 * The listener a run owns for its own length, and nothing longer: a handler installed by a library
 * and never removed is a process that no longer dies on Ctrl-C, which is a worse bug than the pause
 * it was built for. `received` is exposed so a caller can say how many arrived, and `pending()` is
 * pure, so the loop can ask at every boundary without the answer moving.
 *
 * `signals` is any emitter with `on` and `off` - `process` in a real run, an `EventEmitter` in a
 * test - which is the same seam `engine`, `fetch` and `clock` already are.
 */
export function createControl({ signals = process, sentinel = '', budget = null } = {}) {
  if (signals === null || typeof signals !== 'object' || typeof signals.on !== 'function') {
    throw new Error('control needs something with on and off: createControl({ signals })');
  }
  // A budget that cannot answer `now - startedAt >= limitMs` would time nothing out, so a malformed
  // one is a bug in the caller and not a run that quietly spends the whole card.
  if (budget !== null && (typeof budget !== 'object' || !Number.isFinite(budget.limitMs) || !Number.isFinite(budget.startedAt))) {
    throw new Error('a budget needs limitMs and startedAt: createControl({ budget })');
  }

  let received = 0;
  let watching = true;
  const handler = () => {
    received += 1;
  };
  signals.on('SIGINT', handler);

  const dispose = () => {
    if (!watching) return;
    watching = false;
    if (typeof signals.off === 'function') signals.off('SIGINT', handler);
    else signals.removeListener('SIGINT', handler);
  };

  return {
    /** How many SIGINTs this run has been handed. */
    get received() {
      return received;
    },

    get isWatching() {
      return watching;
    },

    /**
     * The stop to act on at this boundary, or null to render the next image. A signal outranks the
     * sentinel because it is the one the person at the terminal just sent; the sentinel is answered
     * when no signal has arrived; the clock is answered last, because the operator's own hand is
     * newer than the budget they set before the run began.
     *
     * `now` is the caller's clock reading: a budget is a comparison and not a timer, so this stays
     * pure - asking twice about one boundary does not spend a second of the budget.
     */
    pending(now = null) {
      if (received >= ABORT_AFTER) return { stop: ABORT, reason: 'signal', count: received };
      if (received === 1) return { stop: PAUSE, reason: 'signal', count: received };
      if (sentinelSeen(sentinel)) return { stop: PAUSE, reason: 'sentinel', count: 0 };
      if (budget !== null && Number.isFinite(now) && now - budget.startedAt >= budget.limitMs) {
        return { stop: BUDGET, reason: 'budget', count: 0, minutes: budget.minutes };
      }
      return null;
    },

    dispose,
  };
}

/**
 * The one line a stopped run prints. A stop the operator cannot see is a run that looks like it
 * crashed, so the reason and the number of images are both in the sentence, and so is the verb that
 * finishes the edition.
 */
export function stopLine({ stop, after, reason, minutes }, rendered) {
  if (stop === BUDGET) {
    const size = typeof minutes === 'number' ? `${minutes}-minute ` : '';
    return `stop  the ${size}budget ran out after ${after} of ${rendered} images - \`calotype resume\` renders the rest`;
  }
  const why = reason === 'sentinel' ? `the ${PAUSE_FILE} file in the run's directory` : 'SIGINT';
  if (stop === ABORT) {
    return `stop  aborted on ${why} after ${after} of ${rendered} images - the log is whole, and \`calotype resume\` finishes the edition`;
  }
  return `stop  paused on ${why} after ${after} of ${rendered} images - \`calotype resume\` renders the rest`;
}

/** A GiB for a sentence a person reads, which is the only kind of number `eject` prints. */
const GIB = 1024 ** 3;

/** The free VRAM of the first device, or 0 for an engine that answered without a number. */
function freeBytes(stats) {
  const bytes = Number(stats?.vramFree ?? 0);
  return Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
}

/**
 * `eject`: ask the engine to let go of every model, then measure what actually came back.
 *
 * Two readings and one request, in that order, because `/free` sets a flag for the worker to act on
 * - a 200 is the engine accepting the request and not proof that anything left the card. So the
 * line is a difference between two `/system_stats`, never a number this tool asked for, and a `0.0`
 * is a real answer: the model is still resident and the operator should know before the next run
 * budgets VRAM it does not have.
 *
 * The models the loaded graph names are among the ones dropped, since `unload_models` is not
 * per-model, which is why this verb opens no profile and no `graphs/` file: a memory verb that
 * exited 3 because a template was broken would be the wrong verb for the moment it is reached for.
 *
 * Nothing is written and no run is opened. An engine that refuses, or is not there, is an
 * `EngineError` and reaches the shell as exit 2 through `main`'s mapping - it is the machine.
 */
export async function eject({ engine } = {}) {
  const before = await engine.stats();
  await engine.free();
  const after = await engine.stats();

  const freed = Math.max(0, freeBytes(after) - freeBytes(before));
  const size = (freed / GIB).toFixed(1);
  const said =
    Number(size) > 0
      ? `${size} GiB reclaimed`
      : `${size} GiB reclaimed - the engine took the request and unloaded nothing`;
  return { code: 0, lines: [`eject   ${said}`] };
}
