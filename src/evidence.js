// `run.csv` is the fold in a spreadsheet: a header and one row per step, written beside the log it was
// read from and derived from nothing else. The images directory is never listed, so a PNG nobody
// rendered cannot become a row and an edition whose `images/` was emptied still exports its report -
// the log is the record, and a report that consulted the directory would be a second one.
//
// The words are the fold's own: `status` is the state `calotype status` prints, because a spreadsheet
// and a report have to agree about what happened to step 4, and two vocabularies would disagree the
// first time one of them learned a word.
//
// A row is named from the file the log records - `0001__slug__sSEED.png` - and not from `images/`, for
// the reason above. A step the log never gave an image has no name, because the events carry the file
// rather than the row's title: the blank cell is the log saying nothing, and filling it in from the
// directory would be a claim the record cannot support.
//
// The file is rewritten whole on every invocation, which is what makes it derived: the same log writes
// the same bytes twice, so a stale export is fixed by rerunning the verb and not by editing a report.
// `export` refuses a target that already holds files for the opposite reason - it copies the artefacts
// of an edition, and a half-merged copy of those is nobody's edition.

import { writeAtomic } from './fsx.js';
import { readEvents } from './journal.js';
import { NAME_PATTERN } from './naming.js';
import { EVENTS_FILE, RUNS_DIR, RUN_CSV, eventsPath, runCsvPath } from './paths.js';
import { emptyState, fold, stepList } from './state.js';
import { chooseStamp } from './status.js';

/** The column every fact sits in, the width `status` and `plan` use for the same reason. */
const LABEL_WIDTH = 8;

/** Four digits, because that is what `naming.js` puts in front of a row: the two agree on an ordinal. */
const STEP_WIDTH = 4;

/** The columns, in the order a person reads a run: which step, which row, at what seed, what happened. */
export const CSV_COLUMNS = ['step', 'name', 'seed', 'status', 'image', 'sidecar'];

/**
 * One cell, quoted the way RFC 4180 says when it holds a comma, a quote or a line break. Nothing here
 * quotes today - a slug is letters and hyphens - which is exactly why the rule is written once instead
 * of being assumed by the next column someone adds.
 */
function cell(value) {
  const text = value === undefined || value === null ? '' : String(value);
  return /["\r\n,]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The whole file, header first, one line per row, and the newline a text file ends on. */
function csvOf(rows) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const row of rows) lines.push(CSV_COLUMNS.map((name) => cell(row[name])).join(','));
  return `${lines.join('\n')}\n`;
}

/**
 * The stem of the file the log says this step's image is, judged by the shape `naming.js` built. A log
 * that names a file this tool would not have written has no stem: the row still exists and the `image`
 * cell still says what the log said, but no name is invented out of a string nobody checked.
 */
function stemOf(image) {
  if (typeof image !== 'string' || !image.endsWith('.png')) return '';
  const stem = image.slice(0, -'.png'.length);
  return NAME_PATTERN.test(stem) ? stem : '';
}

/** One row per step the fold knows, the planned ones included: the edition, not the steps that happened. */
function rowsOf(state) {
  return stepList(state).map((step) => {
    const stem = stemOf(step.image);
    const parts = stem === '' ? [] : stem.split('__');
    return {
      step: String(step.step).padStart(STEP_WIDTH, '0'),
      name: parts.length === 3 ? parts[1] : '',
      seed: Number.isSafeInteger(step.seed) ? step.seed : '',
      status: step.status,
      image: typeof step.image === 'string' ? step.image : '',
      sidecar: stem === '' ? '' : `${stem}.json`,
    };
  });
}

/**
 * `{ code, lines, rows }`, shaped like `status` and `plan`, so `main` prints it and returns the code
 * without knowing which verb it ran. Every code is 0: a damaged log is a `warn` line and the report is
 * still made, for the reason `status` gives - refusing would hide an edition behind the damage to its
 * record. The run is chosen by `status`'s own function, down to the refusal a project with no runs
 * ends on: two ways of answering "which run" would be two answers.
 */
export function runCsv(options = {}) {
  const { root = process.cwd(), run = '' } = options;
  const stamp = chooseStamp(root, run, 'there is nothing to export yet');
  const read = readEvents(eventsPath(root, stamp), { where: `${RUNS_DIR}/${stamp}/${EVENTS_FILE}` });
  const state = fold(read.events, emptyState(read.warnings));
  const rows = rowsOf(state);
  const where = `${RUNS_DIR}/${stamp}/${RUN_CSV}`;

  writeAtomic(runCsvPath(root, stamp), csvOf(rows));

  const lines = [];
  for (const warning of state.warnings) lines.push(`warn  ${warning.message}`);
  lines.push(`${'wrote'.padEnd(LABEL_WIDTH)}${where} - ${rows.length} ${rows.length === 1 ? 'step' : 'steps'}`);
  return { code: 0, lines, rows };
}
