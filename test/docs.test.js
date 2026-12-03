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

// The sentences an operator actually meets, with the section each one belongs in. Not every string
// `src/` can throw - a test that pinned all of them would fail on every rewording - but one per
// failure a person is likely to search for, which is what makes the page load-bearing.
const FAILURES = [
  ['## exit 3 - the plan is wrong', '--live=yes is not a boolean'],
  ['## exit 3 - the plan is wrong', 'no profile "heavy"'],
  ['## exit 3 - the plan is wrong', 'asks for {{surface}}'],
  ['## exit 3 - the plan is wrong', 'there is nothing to resume'],
  ['## exit 3 - the plan is wrong', 'no runs in runs/'],
  ['## exit 2 - the machine', 'engine unreachable at http://127.0.0.1:8188/system_stats: fetch failed'],
  ['## exit 2 - the machine', 'engine answered 400 at /prompt'],
  ['## exit 2 - the machine', 'not a verb: runn'],
  ['## exit 1 - a check found something', 'is not a whole line'],
  ['## exit 1 - a check found something', 'is not an event'],
  ['## exit 1 - a check found something', 'comes after seq'],
  ['## exit 4 - a stop you asked for', 'paused on SIGINT'],
  ['## exit 4 - a stop you asked for', 'budget ran out'],
  ['## exit 4 - a stop you asked for', 'aborted on SIGINT'],
];

test('docs/troubleshooting.md answers each failure under its own exit code', () => {
  const doc = page('troubleshooting.md');
  for (const [heading, says] of FAILURES) {
    assert.ok(doc.includes(says), `docs/troubleshooting.md never mentions \`${says}\``);
    assert.ok(
      section(doc, heading).includes(says),
      `\`${says}\` is not under \`${heading}\`, so a reader looks in the wrong place`,
    );
  }
});

test('docs/troubleshooting.md keeps the four exit codes apart', () => {
  const doc = page('troubleshooting.md');
  for (const heading of [...new Set(FAILURES.map(([name]) => name))]) {
    assert.notEqual(section(doc, heading).trim(), '', `docs/troubleshooting.md has no \`${heading}\` section`);
  }
  // The five codes are the contract: a sixth section would be a code no verb returns.
  const headings = doc
    .split(/\r?\n/)
    .filter((line) => /^## exit \d/.test(line))
    .map((line) => line.trim());
  for (const heading of headings) {
    assert.match(heading, /^## exit [1-4] /, `\`${heading}\` names an exit code no verb returns`);
  }
});

});
