// The half of a verb's definition of done a test can hold: the surface says which verbs and flags
// exist, and `docs/cli.md` says what each one does. This file joins the two, so a verb cannot arrive
// undocumented and the page cannot describe a flag nobody reads.
//
// The verbs and their flags are read from `src/args.js` rather than repeated here. A second copy of
// the surface is a list that agrees with the grammar until the first flag is added, and then it is a
// test that passes about a tool nobody ships.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { VERB_FLAGS } from '../src/args.js';

const DOCS = new URL('../docs/', import.meta.url);

/** A page, or '' when it is not there: a missing page is a red test, not a crash. */
function page(name) {
  try {
    return readFileSync(new URL(name, DOCS), 'utf8');
  } catch {
    return '';
  }
}

/** The lines under `## <heading>`, up to the next `## `. '' when the heading is absent. */
function section(markdown, heading) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start === -1) return '';
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

/** The verbs `docs/cli.md` documents, in the order `args.js` declares them, plus the one global flag. */
const VERBS = Object.keys(VERB_FLAGS);
const HEADINGS = [...VERBS, '--version'];

for (const verb of VERBS) {
  test(`docs/cli.md has a calotype ${verb} section`, () => {
    const body = section(page('cli.md'), `## calotype ${verb}`);
    assert.notEqual(body.trim(), '', `docs/cli.md has no \`## calotype ${verb}\` section`);
  });

  test(`the calotype ${verb} section names every flag it reads`, () => {
    const body = section(page('cli.md'), `## calotype ${verb}`);
    const { booleans, values } = VERB_FLAGS[verb];
    for (const name of [...booleans, ...values]) {
      assert.match(body, new RegExp(`--${name}\\b`), `the calotype ${verb} section does not name --${name}`);
    }
  });
}

test('docs/cli.md documents --version beside the verbs', () => {
  const body = section(page('cli.md'), '## calotype --version');
  assert.notEqual(body.trim(), '', 'docs/cli.md has no `## calotype --version` section');
  assert.match(body, /--version/, 'the --version section does not name the flag it is about');
});

test('docs/cli.md documents no verb the grammar has not got', () => {
  const headings = page('cli.md')
    .split(/\r?\n/)
    .map((line) => /^## calotype (.+)$/.exec(line.trim()))
    .filter((match) => match !== null)
    .map((match) => match[1].trim());
  for (const heading of headings) {
    assert.ok(HEADINGS.includes(heading), `docs/cli.md documents \`calotype ${heading}\`, and that is not a verb`);
  }
});
