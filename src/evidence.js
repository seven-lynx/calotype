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
//
// `export` is the same fold read as a list of files: the images and the sidecars of the steps the log
// calls done, and nothing else. It never asks `images/` what to copy, for the reason above - a PNG
// nobody rendered cannot leave the tree any more than it can become a row - and it judges every source
// before it writes the first byte, because a copy that stopped halfway would leave a directory that
// looks like an edition and is one file short of the one the record describes. The sidecar lands
// before its image, the order `shots.js` writes them in, so a kill mid-copy leaves a record with no
// image and never an image nobody can explain.
//
// `verify` is that same fold read as a claim about the bytes: every step the log calls done is re-hashed
// and compared with the two records that describe it - the sidecar beside the image and the `sha256` the
// log itself recorded - so an edition edited after the fact cannot pass by staying internally consistent.
// It writes nothing and appends no event, which is also why a mismatch is exit 1 and not a repair: the
// file the record describes is on disk, and which of the two is wrong is the operator's call. A file the
// log calls done and the disk does not hold is a hole and not a skip; a comparison the log cannot make,
// because the step.done recorded no digest, is a skip and not a pass.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { EnvironmentError, PlanError } from './errors.js';
import { writeAtomic } from './fsx.js';
import { readEvents } from './journal.js';
import { NAME_PATTERN } from './naming.js';
import { EVENTS_FILE, IMAGES_DIR, RUNS_DIR, RUN_CSV, eventsPath, imagePath, runCsvPath, sidecarPath } from './paths.js';
import { sha256 } from './shots.js';
import { emptyState, fold, stepList } from './state.js';
import { chooseStamp } from './status.js';

/** The column every fact sits in, the width `status` and `plan` use for the same reason. */
const LABEL_WIDTH = 8;

/** Four digits, because that is what `naming.js` puts in front of a row: the two agree on an ordinal. */
const STEP_WIDTH = 4;

/** `ok`, `skip` and `FAIL` in one column, the width `doctor` gives the level it prints the same words in. */
const LEVEL_WIDTH = 5;

/** The hash a person compares by eye, and the prefix `run`'s own log prints: twelve hex characters. */
const DIGEST_WIDTH = 12;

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

/**
 * The target an edition lands in, refused unless it is empty or not there yet. Two exports merged into
 * one directory is neither edition, and an export that found a stale one would look finished; a path
 * that is a file is the same refusal with a shorter story. Both are the operator's `--out`, so both are
 * plan errors - only a directory the machine will not let us read is the machine's.
 */
function emptyTarget(dir, where) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    if (error?.code === 'ENOTDIR') throw new PlanError(`${where} is a file, and export copies into a directory`);
    throw new EnvironmentError(`${where} cannot be read: ${error.message}`);
  }
  if (entries.length > 0) {
    const files = `${entries.length} ${entries.length === 1 ? 'file' : 'files'}`;
    throw new PlanError(`${where} already holds ${files} - an edition is never merged into half of one`);
  }
}

/**
 * One done step's two files, as `naming.js` and the log spell them, and a refusal when either is not
 * there: the log calls the step done and the edition is missing its record of it, so this is a hole to
 * report and not a file to skip. `statSync` answers before anything is copied, which is what makes the
 * refusal leave the target untouched rather than half full.
 */
function sourcesOf(root, stamp, step) {
  const ordinal = String(step.step).padStart(STEP_WIDTH, '0');
  const stem = stemOf(step.image);
  if (stem === '') {
    throw new PlanError(
      `step ${ordinal} is done and the log names ${JSON.stringify(step.image ?? null)}, which is not a file a run would build`,
    );
  }
  const sidecar = sidecarPath(root, stamp, stem);
  const image = imagePath(root, stamp, stem);
  for (const file of [sidecar, image]) {
    let there = false;
    try {
      there = statSync(file).isFile();
    } catch {
      there = false;
    }
    if (!there) {
      const missing = `${RUNS_DIR}/${stamp}/${IMAGES_DIR}/${path.basename(file)}`;
      throw new PlanError(
        `${missing} is missing, and the log calls step ${ordinal} done - export copies a whole edition or none of it`,
      );
    }
  }
  return { sidecar, image };
}

/**
 * `{ code, lines, files }`, shaped like `runCsv`. Every code is 0: the refusals are thrown as plan
 * errors, because each one is something about the project the operator can fix - an `--out` that holds
 * a directory of someone else's files, or a log whose done step is not on disk. The run is chosen by
 * the same function `status` uses, so the edition a person exports is the run they were just told about.
 */
export function exportEdition(options = {}) {
  const { root = process.cwd(), run = '', out = '' } = options;
  const given = String(out ?? '').trim();
  if (given === '') throw new PlanError('export needs --out DIR: the directory an edition is copied into');

  const stamp = chooseStamp(root, run, 'there is nothing to export yet');
  const read = readEvents(eventsPath(root, stamp), { where: `${RUNS_DIR}/${stamp}/${EVENTS_FILE}` });
  const state = fold(read.events, emptyState(read.warnings));
  const done = stepList(state).filter((step) => step.status === 'done');
  if (done.length === 0) {
    throw new PlanError(`no step in ${RUNS_DIR}/${stamp}/ is done, and there is nothing to export yet`);
  }

  const target = path.resolve(root, given);
  emptyTarget(target, given);
  const files = done.map((step) => sourcesOf(root, stamp, step));

  for (const { sidecar, image } of files) {
    for (const source of [sidecar, image]) {
      writeAtomic(path.join(target, path.basename(source)), readFileSync(source));
    }
  }

  const lines = [];
  for (const warning of state.warnings) lines.push(`warn  ${warning.message}`);
  const copied = files.length * 2;
  const steps = `${done.length} of ${state.counts.planned} ${state.counts.planned === 1 ? 'step' : 'steps'}`;
  lines.push(`${'wrote'.padEnd(LABEL_WIDTH)}${given} - ${copied} ${copied === 1 ? 'file' : 'files'} from ${steps}`);
  return { code: 0, lines, files: copied };
}

/**
 * The `sha256` the log itself recorded, per step: the digest on the `step.done` that made the step done.
 * `state.js` keeps `seed`, `ms` and `image` for its readers and drops the hash, and the fold's rule is
 * that the last `step.*` event for a step wins - so this walks the events in that same order rather than
 * asking the fold for a field it does not carry, and a step that was restarted after it finished is
 * dropped here exactly as the fold drops it.
 */
function digestsOf(events) {
  const digests = new Map();
  for (const event of events) {
    if (typeof event?.type !== 'string' || !event.type.startsWith('step.')) continue;
    if (!Number.isSafeInteger(event.step)) continue;
    if (event.type === 'step.done' && typeof event.sha256 === 'string') digests.set(event.step, event.sha256);
    else digests.delete(event.step);
  }
  return digests;
}

/** The worst level among one image's checks, so the summary counts images and its numbers add up to them. */
function worstOf(checks) {
  if (checks.some((check) => check.level === 'FAIL')) return 'FAIL';
  return checks.some((check) => check.level === 'skip') ? 'skip' : 'ok';
}

/** One file, read by a verb that only reads: a file that is not there answers `undefined`, not a throw. */
function bytesAt(file, where) {
  try {
    return readFileSync(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw new EnvironmentError(`${where} cannot be read: ${error.message}`);
  }
}

/**
 * The checks for one done step: the bytes on disk against the sidecar's `sha256` and `bytes`, and against
 * the digest the log recorded. Every record that disagrees gets its own line, because a sidecar that
 * moved and a log that disagrees are two different faults and a person has to know which one agrees.
 * `naming.js` judges the name the way it does in `sourcesOf`: a log that names a file this tool would not
 * have written is a hole in the record and not a file to go looking for.
 */
function checkStep(root, stamp, step, digests) {
  const ordinal = String(step.step).padStart(STEP_WIDTH, '0');
  const stem = stemOf(step.image);
  if (stem === '') {
    return [
      {
        level: 'FAIL',
        where: `step ${ordinal}`,
        message: `is done and the log names ${JSON.stringify(step.image ?? null)}, which is not a file a run would build`,
      },
    ];
  }

  const where = `${RUNS_DIR}/${stamp}/${IMAGES_DIR}/${stem}.png`;
  const sidecarWhere = `${RUNS_DIR}/${stamp}/${IMAGES_DIR}/${stem}.json`;
  const data = bytesAt(imagePath(root, stamp, stem), where);
  if (data === undefined) {
    return [{ level: 'FAIL', where, message: `is missing, and the log calls step ${ordinal} done` }];
  }

  const digest = sha256(data);
  const found = digest.slice(0, DIGEST_WIDTH);
  const checks = [];

  let record;
  const raw = bytesAt(sidecarPath(root, stamp, stem), sidecarWhere);
  if (raw === undefined) {
    checks.push({
      level: 'FAIL',
      where: sidecarWhere,
      message: 'is missing, and an image without its record is one nothing can be checked against',
    });
  } else {
    try {
      record = JSON.parse(raw.toString('utf8'));
    } catch {
      record = undefined;
    }
    if (record === null || typeof record !== 'object' || Array.isArray(record)) {
      checks.push({
        level: 'FAIL',
        where: sidecarWhere,
        message: 'is not the record a run wrote, so the pixels beside it have nothing to be compared with',
      });
      record = undefined;
    }
  }

  if (record !== undefined) {
    if (typeof record.sha256 !== 'string') {
      checks.push({
        level: 'FAIL',
        where: sidecarWhere,
        message: 'records no sha256, so there is nothing to compare the pixels with',
      });
    } else if (record.sha256 !== digest) {
      checks.push({
        level: 'FAIL',
        where,
        message: `sha256 ${found} is not the ${record.sha256.slice(0, DIGEST_WIDTH)} its sidecar records`,
      });
    }
    if (!Number.isSafeInteger(record.bytes)) {
      checks.push({
        level: 'FAIL',
        where: sidecarWhere,
        message: 'records no bytes, so there is nothing to compare the length with',
      });
    } else if (record.bytes !== data.length) {
      const message = `${data.length} bytes on disk, and its sidecar records ${record.bytes}`;
      checks.push({ level: 'FAIL', where, message });
    }
  }

  const logged = digests.get(step.step);
  if (logged === undefined) {
    checks.push({
      level: 'skip',
      where,
      message: `the log recorded no sha256 for step ${ordinal}, so only the sidecar was compared`,
    });
  } else if (logged !== digest) {
    checks.push({
      level: 'FAIL',
      where,
      message: `sha256 ${found} is not the ${logged.slice(0, DIGEST_WIDTH)} the log recorded`,
    });
  }

  if (checks.length === 0) checks.push({ level: 'ok', where, message: `${data.length} bytes, sha256 ${found}` });
  return checks;
}

/**
 * `{ code, lines, counts }`, shaped like `runCsv`. The two codes are 0 and 1: 1 is a check that failed,
 * and the two ways a check cannot be made at all - a project with no run and a `--run` that names none -
 * are `chooseStamp`'s plan errors at exit 3, so the run this verb verifies is the one `status`, `run.csv`
 * and `export` were already talking about.
 */
export function verifyEdition(options = {}) {
  const { root = process.cwd(), run = '' } = options;
  const stamp = chooseStamp(root, run, 'there is nothing to verify yet');
  const read = readEvents(eventsPath(root, stamp), { where: `${RUNS_DIR}/${stamp}/${EVENTS_FILE}` });
  const state = fold(read.events, emptyState(read.warnings));
  const done = stepList(state).filter((step) => step.status === 'done');
  const digests = digestsOf(read.events);

  const lines = [];
  for (const warning of state.warnings) lines.push(`warn  ${warning.message}`);

  const counts = { ok: 0, FAIL: 0, skip: 0 };
  if (done.length === 0) {
    // A skip and not a pass, for the reason `doctor` gives: there is no pixel to check, and exit 1 would
    // say a check failed when none was made.
    const where = `${RUNS_DIR}/${stamp}/`;
    lines.push(`${'skip'.padEnd(LEVEL_WIDTH)}${where}  no step is done, so there is no pixel to check`);
    counts.skip += 1;
  }
  for (const step of done) {
    const checks = checkStep(root, stamp, step, digests);
    for (const check of checks) lines.push(`${check.level.padEnd(LEVEL_WIDTH)}${check.where}  ${check.message}`);
    counts[worstOf(checks)] += 1;
  }

  const images = `${done.length} ${done.length === 1 ? 'image' : 'images'}`;
  lines.push(`${'summary'.padEnd(LABEL_WIDTH)}${images}, ${counts.ok} ok, ${counts.FAIL} FAIL, ${counts.skip} skip`);
  return { code: counts.FAIL === 0 ? 0 : 1, lines, counts };
}
