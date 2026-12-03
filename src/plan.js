// `plan` prices an edition before an image exists: every step, the seed it will be rendered at and
// the file it will be written to, then the totals a person plans around - images, minutes, disk.
//
// It opens no socket and writes nothing, which is the whole point of the verb: an edition that costs
// an hour of a card is worth reading as text first, and a `plan` that probed the engine or reserved a
// run directory would be a run with the images left out. What it decides, it decides from the three
// files a render reads - a template, a grid, and the profile the template points at - and every
// refusal names the file and the line the person has to go and edit.
//
// The seed and the file name come from `seed.js` and `naming.js` rather than from a second
// implementation in here. A plan that computed its own seed would agree with a run until the first
// time one of them changed, and from then on it would be a report about an edition nobody rendered.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { readConfig } from './config.js';
import { PlanError } from './errors.js';
import { imageName } from './naming.js';
import { TEMPLATES_DIR, VARS_DIR, templatesDir, varsDir } from './paths.js';
import { loadProfile } from './profiles.js';
import { lintPrompt, warningLines } from './prompt.js';
import { seed } from './seed.js';
import { fillTemplate, parseTemplate } from './template.js';
import { parseVars } from './vars.js';

/** The column every total sits in: one space past the longest label, which is `minutes`. */
const LABEL_WIDTH = 8;

/** A seed is at most 52 bits, so 16 digits. The column is as wide as the widest, not as wide as one. */
const SEED_WIDTH = 16;

/** Four digits, because that is what `naming.js` gives a step; the column widens with the edition. */
const STEP_WIDTH = 4;

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

/**
 * An 8-bit RGBA pixel: what a PNG of this size holds before it compresses. The disk line says so in
 * as many words, because a number arrived at by rounding is not the same thing as a measurement.
 */
const BYTES_PER_PIXEL = 4;

/** What `--template` and `--vars` name: a stem, and the extension the directory decides. */
const EXTENSIONS = { template: '.md', vars: '.csv' };

function listNames(dir, ext) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((entry) => entry.toLowerCase().endsWith(ext))
    .map((entry) => entry.slice(0, -ext.length))
    .sort();
}

/**
 * A flag names a file by its stem, so `--template smoke` and `--template smoke.md` are one request.
 * A path is refused: the directory a template lives in is the project's business, and `..` in a flag
 * is how a verb reads a file nobody in this project wrote.
 */
function stemOf(given, kind) {
  const name = String(given ?? '').trim();
  if (name === '') return '';
  if (/[\\/]/.test(name) || name === '.' || name === '..') {
    throw new PlanError(`--${kind} takes a name, not a path: ${JSON.stringify(name)}`);
  }
  const ext = EXTENSIONS[kind];
  return name.toLowerCase().endsWith(ext) ? name.slice(0, -ext.length) : name;
}

/**
 * The one file of a kind the flags ask for. With no flag the project has to be unambiguous: a
 * directory holding two templates is not a default, it is a question, and the refusal names both
 * candidates and the flag that answers it. With a flag, a name nobody wrote lists what exists -
 * `have: none in templates/` is a place a person can go, and `ENOENT` is not.
 *
 * `expand` resolves its two names through this same function, so a path in `--template` and two
 * templates with no flag are refused in one sentence for both verbs. A second chooser here would
 * agree with this one until the first time either was edited.
 */
export function choose({ dir, kind, name }) {
  const ext = EXTENSIONS[kind];
  const relative = kind === 'template' ? TEMPLATES_DIR : VARS_DIR;
  const known = listNames(dir, ext);
  const stem = stemOf(name, kind);
  if (stem === '') {
    if (known.length === 0) {
      throw new PlanError(`no ${kind} in ${relative}/ - write one, or run \`calotype init\``);
    }
    if (known.length > 1) {
      throw new PlanError(`${relative}/ holds ${known.join(', ')} - name one with --${kind} NAME`);
    }
    return {
      name: known[0],
      file: path.join(dir, `${known[0]}${ext}`),
      where: `${relative}/${known[0]}${ext}`,
    };
  }
  const file = path.join(dir, `${stem}${ext}`);
  if (!existsSync(file)) {
    const hint = known.length === 0 ? `none in ${relative}/` : known.join(', ');
    throw new PlanError(`no ${kind} ${JSON.stringify(name)} (have: ${hint})`);
  }
  return { name: stem, file, where: `${relative}/${stem}${ext}` };
}

/**
 * `count:` says how many images each row renders. It arrives as a string, because frontmatter is
 * strings, and it is read here as a whole number rather than trusted: a `count: 0` is an edition of
 * no images that exits 0, which is the empty pass this project keeps refusing to print.
 */
function countOf(template, where) {
  const raw = template.meta.count;
  if (raw === undefined) return 1;
  const text = String(raw).trim();
  const count = /^\d+$/.test(text) ? Number(text) : 0;
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new PlanError(
      `${where}: count is ${JSON.stringify(raw)}, and a count says how many images each row renders - a whole number from 1 up`,
    );
  }
  return count;
}

/**
 * Every placeholder has to answer to a column before an image exists. This is the project-wide
 * version of the refusal `fillTemplate` makes per row, and it is worth making once: the fix is a
 * column in the grid, and one line naming both files is a better place to read it than the same
 * sentence once per row.
 */
function checkColumns(template, grid, templateWhere, varsWhere) {
  const missing = template.placeholders.filter((name) => !grid.columns.includes(name));
  if (missing.length === 0) return;
  const asks = missing.map((name) => `{{${name}}}`).join(', ');
  throw new PlanError(
    `${templateWhere} asks for ${asks}, and ${varsWhere} names: ${grid.columns.join(', ')} - a placeholder is a column, so the grid needs one by that name`,
  );
}

function each(items) {
  return items === 1 ? 'image' : 'images';
}

/**
 * The words the edition's prompts run to: the narrowest row and the widest. A template is one body
 * filled by every row of the grid, so the range is what the template *renders*, and reporting it once
 * is what stops a nine-row grid from printing the same warning nine times. `fillTemplate` does the
 * filling for the same reason a run does - a second substitution here would be a second reader of
 * `{{var}}`.
 */
function wordRangeOf(parsed, grid, where) {
  const counts = grid.rows.map((row) => {
    const prompt = fillTemplate(parsed, row.values, `${where}:${row.line} (${row.name})`);
    return prompt.split(/\s+/).filter((word) => word !== '').length;
  });
  return { min: Math.min(...counts), max: Math.max(...counts) };
}

/**
 * Minutes from the profile's own `expect.secPerImage`. A profile that does not say gets `unknown`
 * and the reason, never a zero: a total that read `0.0 minutes` would be a plan that decided nothing
 * and printed it as a fact.
 */
function minutesOf(profile, images) {
  const per = profile.expect?.secPerImage;
  const seconds = typeof per === 'number' && Number.isFinite(per) && per > 0 ? per : null;
  if (seconds === null) {
    return { minutes: null, text: 'unknown - the profile does not say expect.secPerImage' };
  }
  const minutes = (images * seconds) / 60;
  return {
    minutes,
    text: `${minutes.toFixed(1)} - ${images} ${each(images)} at ${seconds}s each, from expect.secPerImage`,
  };
}

/**
 * The disk an edition spends, as arithmetic anyone can redo: the profile's pixels, four bytes each,
 * times the images. It is the raw size and the line says so, because a PNG compresses and a line of
 * filter bytes per row makes it a little bigger, and a plan that called this a measurement would be
 * claiming something it did not do.
 */
function diskOf(profile, images) {
  const bytes = images * profile.width * profile.height * BYTES_PER_PIXEL;
  const size = bytes >= GIB ? `${(bytes / GIB).toFixed(1)} GiB` : `${(bytes / MIB).toFixed(1)} MiB`;
  return {
    bytes,
    text:
      `${size} - ${images} ${each(images)} at ${BYTES_PER_PIXEL} bytes per pixel of ` +
      `${profile.width}x${profile.height}: the raw size, not a measurement`,
  };
}

/**
 * `{ code, lines, steps, ... }`, shaped like `init` and `doctor` so `main` prints it and returns the
 * code without knowing which verb it ran. `steps` carries the prompt and the row for the verb that
 * renders next; the lines carry only what a person reads. A plan printed twice prints the same
 * bytes, so nothing here depends on the clock, the machine, or where the project sits on disk.
 */
export function plan(options = {}) {
  const { root = process.cwd(), config = null, template = '', vars = '' } = options;
  const settings = config ?? readConfig(root);

  const source = choose({ dir: templatesDir(root), kind: 'template', name: template });
  const parsed = parseTemplate(readFileSync(source.file, 'utf8'), { file: source.where });

  const profileName = parsed.meta.profile || settings.defaultProfile || '';
  if (profileName === '') {
    throw new PlanError(
      `${source.where} names no profile, and calotype.json sets no defaultProfile - one of them has to say which profile this edition is rendered at`,
    );
  }
  const loaded = loadProfile(root, profileName);

  const gridFile = choose({ dir: varsDir(root), kind: 'vars', name: vars });
  const grid = parseVars(readFileSync(gridFile.file, 'utf8'), { file: gridFile.where });

  checkColumns(parsed, grid, source.where, gridFile.where);
  const count = countOf(parsed, source.where);

  // What the sentence says, read before it is priced. Warnings and not refusals: the rules are
  // BFL's guidance about pictures, and `plan` is a price rather than a review (docs/prompts.md).
  const words = wordRangeOf(parsed, grid, gridFile.where);
  const warnings = lintPrompt(parsed.body, {
    where: source.where,
    bodyLine: parsed.bodyLine,
    words,
  });

  const steps = [];
  for (const row of grid.rows) {
    const prompt = fillTemplate(parsed, row.values, `${gridFile.where}:${row.line} (${row.name})`);
    for (let index = 0; index < count; index += 1) {
      // The ordinal is the edition's, not the row's: a run renders this list in order, and the file
      // names sort in that order, so `images/` reads as the run that made it.
      const step = steps.length + 1;
      const value = seed({ template: parsed, row, profile: loaded, index });
      const name = imageName({ step, row, seed: value });
      // `rowName` and `vars` are carried for the verb that renders next: the sidecar has to name the
      // row and repeat the values it was filled with, and a run that re-parsed the grid to find them
      // would be a second reader of the same CSV.
      steps.push({
        step,
        row: row.line,
        rowName: row.name,
        vars: row.values,
        index,
        seed: value,
        name,
        file: `${name}.png`,
        prompt,
      });

    }
  }

  const stepWidth = Math.max(STEP_WIDTH, String(steps.length).length);
  const minutes = minutesOf(loaded, steps.length);
  const disk = diskOf(loaded, steps.length);
  const rows = grid.rows.length === 1 ? 'row' : 'rows';

  const lines = [];
  // Warnings first, then a blank line, then the report - the order `run` prints them in, so a person
  // reads the two verbs the same way. A plan with nothing to warn about opens on its header, which is
  // not a pass: it is the absence of a finding, and `warnings` in the return says so structurally.
  lines.push(...warningLines(warnings));
  if (warnings.length > 0) lines.push('');
  lines.push(
    `${'plan'.padEnd(LABEL_WIDTH)}${source.where} x ${gridFile.where} at ${loaded.name} - ` +
      `${loaded.width}x${loaded.height}, ${loaded.steps} steps, ${grid.rows.length} ${rows}`,
  );
  lines.push('');
  lines.push(['step'.padEnd(stepWidth), 'seed'.padEnd(SEED_WIDTH), 'file'].join('  '));
  for (const step of steps) {
    const ordinal = String(step.step).padStart(STEP_WIDTH, '0').padEnd(stepWidth);
    lines.push([ordinal, String(step.seed).padEnd(SEED_WIDTH), step.file].join('  '));
  }
  lines.push('');
  lines.push(`${'images'.padEnd(LABEL_WIDTH)}${steps.length}`);
  lines.push(`${'minutes'.padEnd(LABEL_WIDTH)}${minutes.text}`);
  lines.push(`${'disk'.padEnd(LABEL_WIDTH)}${disk.text}`);

  return {
    code: 0,
    lines,
    steps,
    warnings,
    images: steps.length,
    bytes: disk.bytes,
    minutes: minutes.minutes,
    profile: loaded,
    template: {
      name: source.name,
      file: source.file,
      where: source.where,
      meta: parsed.meta,
      placeholders: parsed.placeholders,
    },
    grid: {
      name: gridFile.name,
      file: gridFile.file,
      where: gridFile.where,
      columns: grid.columns,
      rows: grid.rows.length,
    },
  };
}
