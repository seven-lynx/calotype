// A grid is the table a template is expanded over: a header of column names, then one row per
// edition entry. The first column is the row's name, which is what a refusal in a run can point at.
//
// The CSV is a documented subset for the same reason the frontmatter is: a header row, a quote
// character, one record per line, no embedded newline. Every row fills every column, and the
// refusal names the line - the one thing a person needs in front of them to fix it. A parser that
// guesses at a short row is a parser that renders an edition missing a surface and says nothing.

import { PlanError } from './errors.js';

const SEPARATOR = ',';
const QUOTE = '"';

/** A column answers `{{name}}` in a template, so it has to be a name a placeholder can carry. */
const COLUMN = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * One line's fields. A field is either bare or wrapped whole in quotes, `""` inside a quoted field
 * is one quote, and nothing may follow a closing quote but the separator or the end of the line.
 * `where` is already `file:line`, so every refusal here is a place a person can go.
 */
function splitFields(line, where) {
  const fields = [];
  let at = 0;
  for (;;) {
    if (at >= line.length) {
      fields.push('');
      break;
    }
    if (line[at] === QUOTE) {
      const open = at + 1;
      let value = '';
      at += 1;
      for (;;) {
        if (at >= line.length) {
          throw new PlanError(`${where}: the quote at character ${open} never closes on this line - a quoted field ends with a quote`);
        }
        if (line[at] === QUOTE) {
          if (line[at + 1] === QUOTE) {
            value += QUOTE;
            at += 2;
            continue;
          }
          at += 1;
          break;
        }
        value += line[at];
        at += 1;
      }
      if (at < line.length && line[at] !== SEPARATOR) {
        throw new PlanError(
          `${where}: ${JSON.stringify(line.slice(at))} follows a closing quote - a quote wraps the whole field, so a comma or the end of the line is what comes next`,
        );
      }
      fields.push(value);
    } else {
      const start = at;
      while (at < line.length && line[at] !== SEPARATOR) {
        if (line[at] === QUOTE) {
          throw new PlanError(
            `${where}: a quote inside ${JSON.stringify(line.slice(start))} - a quote wraps the whole field, so it goes first`,
          );
        }
        at += 1;
      }
      // Verbatim, untrimmed: a space in a prompt is a space the prompt wanted, and quoting is the
      // way to ask for one at the edge of a field.
      fields.push(line.slice(start, at));
    }
    if (at >= line.length) break;
    at += 1;
  }
  return fields;
}

/**
 * `{ columns, rows }`, where each row is `{ line, name, values }`: `line` is the file line the row
 * sits on, `name` is the first column's value, and `values` is keyed by column in header order, so
 * `fillTemplate` can take it as it is. A grid with a header and nothing under it is refused rather
 * than returned empty: it would be an edition of no images, and a check that decided nothing is
 * never a pass.
 */
export function parseVars(text, { file = 'vars' } = {}) {
  // A spreadsheet that saved this file put a byte order mark in front of the header; it is not part
  // of the first column's name.
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const lines = source.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();

  const header = lines[0] ?? '';
  if (header.trim() === '') {
    throw new PlanError(`${file}:1: the first line has to be the header row, naming the columns this grid fills`);
  }
  const columns = splitFields(header, `${file}:1`);
  for (const [index, column] of columns.entries()) {
    if (!COLUMN.test(column)) {
      throw new PlanError(
        `${file}:1: ${JSON.stringify(column)} is not a column name - a column fills {{name}} in a template, so it is letters, digits and _, with no space around it`,
      );
    }
    if (columns.indexOf(column) !== index) {
      throw new PlanError(`${file}:1: ${column} is already a column, and two columns of one name are one column with two answers`);
    }
  }

  const rows = [];
  for (const [index, line] of lines.slice(1).entries()) {
    const number = index + 2;
    const where = `${file}:${number}`;
    if (line.trim() === '') {
      throw new PlanError(`${where}: a blank line - a grid is one row per line, and an empty row renders nothing`);
    }
    const fields = splitFields(line, where);
    if (fields.length !== columns.length) {
      const found = fields.length === 1 ? '1 field' : `${fields.length} fields`;
      throw new PlanError(
        `${where}: ${found} where the header names ${columns.length} (${columns.join(', ')}) - every row fills every column`,
      );
    }
    const values = {};
    for (const [at, column] of columns.entries()) values[column] = fields[at];
    rows.push({ line: number, name: fields[0], values });
  }

  if (rows.length === 0) {
    throw new PlanError(`${file}: a header and no rows - a grid with nothing under it edits nothing`);
  }

  return { columns, rows };
}
