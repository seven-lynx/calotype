// `status` prints the fold of a run's log: what the run is, what it counted, and the steps that
// failed or never started. It renders nothing and asks the engine nothing - the log already knows,
// and a verb that opened a socket to report on a finished run would be a second run.
//
// A resumed run is one line under the same head, not a second report: `run.resume` is a line in the
// log like any other, so the shape of the output never depends on how many times a run was picked
// up. Nothing here reads the clock, the machine or where the project sits on disk, so the same log
// prints the same bytes, and `--json` is a document a script can hold rather than a table to scrape.

import { readdirSync } from 'node:fs';

import { EnvironmentError, PlanError } from './errors.js';
import { EVENTS_FILE, RUNS_DIR, eventsPath, runsDir } from './paths.js';
import { readEvents } from './journal.js';
import { emptyState, fold, runStatus, stepList } from './state.js';

/** The column every fact sits in, the width `plan` uses for the same reason: one space past `status`. */
const LABEL_WIDTH = 8;

/** Four digits, because that is what `naming.js` gives a step; the column widens with the edition. */
const STEP_WIDTH = 4;

/** As wide as the longest word a step can be: `submitted`. */
const STATUS_WIDTH = 9;

/** The document `--json` carries its own version, because a script reads it and a script cannot ask. */
const REPORT_VERSION = 1;

/** The run directories, oldest first: a stamp is UTC ISO, so its name sorts by when it started. */
function stamps(root) {
  const dir = runsDir(root);
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw new EnvironmentError(`${RUNS_DIR}/ cannot be read: ${error.message}`);
  }
}

/**
 * Which run is being reported. With no flag it is the newest, because that is the one a person is
 * standing in front of; a project with two runs and no flag is answered rather than refused, since
 * unlike a template there is a most recent one and it is unambiguous.
 *
 * A flag names a stamp by its whole name: a path is refused, because `..` is how a verb reads a
 * directory nobody in this project wrote.
 *
 * `resume` picks its run with this function too, and passes the clause a project with no runs ends
 * on: two ways of answering "which run" would be two answers, and the second one would be the kind
 * of difference nobody notices until a resume finished the wrong edition.
 */
export function chooseStamp(root, given, nothing = 'there is nothing to report yet') {
  const known = stamps(root);
  const name = String(given ?? '').trim();

  if (name === '') {
    if (known.length === 0) {
      throw new PlanError(`no runs in ${RUNS_DIR}/ - a run writes one under its stamp, and ${nothing}`);
    }
    return known[known.length - 1];
  }
  if (/[\\/]/.test(name) || name === '.' || name === '..') {
    throw new PlanError(`--run takes a stamp, not a path: ${JSON.stringify(name)}`);
  }
  if (!known.includes(name)) {
    const hint = known.length === 0 ? `none in ${RUNS_DIR}/` : known.join(', ');
    throw new PlanError(`no run ${JSON.stringify(name)} (have: ${hint})`);
  }
  return name;
}

function countLine(counts) {
  const parts = [
    `${counts.planned} planned`,
    `${counts.done} done`,
    `${counts.failed} failed`,
    `${counts.skipped} skipped`,
  ];
  // A step the engine has been told about and has not answered is neither done nor waiting, and a
  // report that folded it into either would be a number a person could not act on.
  if (counts.underway > 0) parts.push(`${counts.underway} in flight`);
  parts.push(`${counts.pending} remaining`);
  return parts.join(', ');
}

/**
 * `{ code, lines, state }`, shaped like `init`, `doctor` and `plan`, so `main` prints it and returns
 * the code without knowing which verb it ran. Every code is 0: a torn line and an edited log are
 * `warn` lines, because the report was made - refusing to make it would hide the run behind the
 * damage to its log.
 */
export function status(options = {}) {
  const { root = process.cwd(), run = '', json = false } = options;
  const stamp = chooseStamp(root, run);
  const where = `${RUNS_DIR}/${stamp}/${EVENTS_FILE}`;

  const read = readEvents(eventsPath(root, stamp), { where });
  const state = fold(read.events, emptyState(read.warnings));
  const label = runStatus(state);
  const steps = stepList(state);
  // The log's own stamp when it says one: the directory is where the run was written, and the event
  // is what the run called itself. They agree unless someone moved a directory, and then the log wins.
  const name = state.run.stamp || stamp;

  if (json) {
    const document = {
      version: REPORT_VERSION,
      run: name,
      status: label,
      counts: state.counts,
      nextSeq: state.nextSeq,
      steps,
      warnings: state.warnings,
    };
    return { code: 0, lines: JSON.stringify(document, null, 2).split('\n'), state };
  }

  const stepWidth = Math.max(STEP_WIDTH, String(state.counts.planned).length);
  const lines = [];
  lines.push(`${'run'.padEnd(LABEL_WIDTH)}${name}`);
  lines.push(`${'status'.padEnd(LABEL_WIDTH)}${label}`);
  lines.push(`${'counts'.padEnd(LABEL_WIDTH)}${countLine(state.counts)}`);
  lines.push('');
  lines.push(['step'.padEnd(stepWidth), 'status'.padEnd(STATUS_WIDTH), 'file'].join('  '));
  for (const step of steps) {
    const ordinal = String(step.step).padStart(STEP_WIDTH, '0').padEnd(stepWidth);
    const file = step.status === 'done' && typeof step.image === 'string' ? step.image : '';
    lines.push([ordinal, step.status.padEnd(STATUS_WIDTH), file].join('  ').trimEnd());
  }

  const failed = steps.filter((step) => step.status === 'failed');
  if (failed.length > 0) {
    lines.push('');
    for (const step of failed) {
      lines.push(
        `FAIL  ${String(step.step).padStart(STEP_WIDTH, '0')}  ${step.error || 'no reason was recorded'}`,
      );
    }
  }
  if (state.warnings.length > 0) {
    lines.push('');
    for (const warning of state.warnings) lines.push(`warn  ${warning.message}`);
  }

  return { code: 0, lines, state };
}
