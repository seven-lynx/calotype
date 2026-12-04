// The half of a verb's definition of done a test can hold: the surface says which verbs and flags
// exist, and `docs/cli.md` says what each one does. This file joins the two, so a verb cannot arrive
// undocumented and the page cannot describe a flag nobody reads.
//
// The verbs and their flags are read from `src/args.js` rather than repeated here. A second copy of
// the surface is a list that agrees with the grammar until the first flag is added, and then it is a
// test that passes about a tool nobody ships.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

import { VERB_FLAGS } from '../src/args.js';
import { main } from '../src/cli.js';

const DOCS = new URL('../docs/', import.meta.url);
const ROOT = new URL('../', import.meta.url);

/** A page under `docs/`, or '' when it is not there: a missing page is a red test, not a crash. */
function page(name) {
  try {
    return readFileSync(new URL(name, DOCS), 'utf8');
  } catch {
    return '';
  }
}

/** A file at the repository root - the README is checked the same way the pages are. */
function file(name) {
  try {
    return readFileSync(new URL(name, ROOT), 'utf8');
  } catch {
    return '';
  }
}

/** The two streams `main` writes to, and the lines it put there. */
function capture() {
  const out = [];
  const err = [];
  return {
    streams: { out: (line = '') => out.push(line), err: (line = '') => err.push(line) },
    out,
    err,
  };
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

// The same claim in prose, which the heading check cannot see: `docs/install.md` wrote
// `calotype off` from the day it was written and `docs/cli.md` wrote a `calotype pause`, and neither
// verb exists - a reader who typed either got exit 2. A backticked `calotype <word>` is the shape a
// page claims a command with, so every page that ships is read. `docs/plan.md` is the one exclusion,
// because it is not in git: a claim there cannot reach a reader.
test('no page names a verb the grammar has not got', () => {
  const pages = [
    ['README.md', file('README.md')],
    // The changelog is a page that ships and names verbs, so it is read by the same rule: a bullet
    // claiming `calotype pause` would be a command a reader tries and the tree answers with exit 2.
    ['CHANGELOG.md', file('CHANGELOG.md')],
    ...readdirSync(DOCS)
      .filter((name) => name.endsWith('.md') && name !== 'plan.md')
      .map((name) => [`docs/${name}`, page(name)]),
  ];
  for (const [name, body] of pages) {
    for (const [, verb] of body.matchAll(/`calotype (-{0,2}[A-Za-z][\w.-]*)/g)) {
      assert.ok(
        HEADINGS.includes(verb),
        `${name} writes \`calotype ${verb}\`, and that is not a verb: ${HEADINGS.join(', ')}`,
      );
    }
  }
});

// The sentences an operator actually meets, with the section each one belongs in. Not every string
// `src/` can throw - a test that pinned all of them would fail on every rewording - but one per
// failure a person is likely to search for, which is what makes the page load-bearing.
const FAILURES = [
  ['## exit 3 - the plan is wrong', '--live=yes is not a boolean'],
  ['## exit 3 - the plan is wrong', 'no profile "heavy"'],
  ['## exit 3 - the plan is wrong', 'asks for {{surface}}'],
  ['## exit 3 - the plan is wrong', 'there is nothing to resume'],
  ['## exit 3 - the plan is wrong', 'no runs in runs/'],
  ['## exit 3 - the plan is wrong', '--out takes a file, not a directory'],
  ['## exit 3 - the plan is wrong', 'names no ollama.textModel'],
  ['## exit 3 - the plan is wrong', '--run takes a stamp, not a path'],
  ['## exit 3 - the plan is wrong', 'export needs --out DIR'],
  ['## exit 3 - the plan is wrong', 'is never merged into half of one'],
  ['## exit 3 - the plan is wrong', 'is a file, and export copies into a directory'],
  ['## exit 3 - the plan is wrong', 'export copies a whole edition or none of it'],
  ['## exit 3 - the plan is wrong', 'there is nothing to export yet'],
  ['## exit 3 - the plan is wrong', 'names no ollama.visionModel'],
  ['## exit 3 - the plan is wrong', 'there is nothing to review yet'],
  ['## exit 3 - the plan is wrong', 'critic reviews the edition the record describes, or none of it'],
  ['## exit 3 - the plan is wrong', 'records no prompt, so there is nothing to read the image against'],
  ['## exit 2 - the machine', 'engine unreachable at http://127.0.0.1:8188/system_stats: fetch failed'],
  ['## exit 2 - the machine', 'engine answered 400 at /prompt'],
  ['## exit 2 - the machine', 'not a verb: runn'],
  ['## exit 2 - the machine', 'ollama unreachable at http://127.0.0.1:11434/api/chat: fetch failed'],
  ['## exit 2 - the machine', 'ollama answered 500 at /api/chat'],
  ['## exit 2 - the machine', 'with an empty review'],
  ['## exit 2 - the machine', 'cannot be read:'],
  ['## exit 1 - a check found something', 'is not a whole line'],
  ['## exit 1 - a check found something', 'is not an event'],
  ['## exit 1 - a check found something', 'comes after seq'],
  ['## exit 1 - a check found something', 'its sidecar records'],
  ['## exit 1 - a check found something', 'the log recorded'],
  ['## exit 1 - a check found something', 'records no sha256'],
  ['## exit 1 - a check found something', 'is missing, and the log calls step'],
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


// The README is the public claim: a verb it calls unwritten is a verb a reader will not look for, and
// a page it does not link is a page nobody opens. `docs/plan.md` is the exception in both directions -
// it is excluded from git, so a link to it would be dead in every clone.
const STATUS = '## Status';

test('the README Status has a row per verb, and calls none of them unwritten', () => {
  const status = section(file('README.md'), STATUS);
  assert.notEqual(status.trim(), '', 'README.md has no `## Status` section');
  for (const verb of VERBS) {
    assert.match(
      status,
      new RegExp(`^\\|\\s*\`${verb}\``, 'm'),
      `the README Status has no row for \`${verb}\`, so a reader has to guess whether it works`,
    );
  }
  assert.doesNotMatch(
    status,
    /not written|unwritten|coming soon/i,
    'the README Status still calls something unwritten, and every verb it lists works',
  );
});

test('the README docs table links every page in docs/', () => {
  const readme = file('README.md');
  const pages = readdirSync(DOCS)
    .filter((name) => name.endsWith('.md') && name !== 'plan.md')
    .sort();
  assert.ok(pages.includes('cli.md'), 'docs/cli.md is missing, and the README table is checked against it');
  for (const name of pages) {
    assert.ok(readme.includes(`(docs/${name})`), `the README docs table has no row for docs/${name}`);
  }
  assert.ok(!readme.includes('(docs/plan.md)'), 'the README links docs/plan.md, which is excluded from git');
});


// The Install block is the first command a reader runs, so it has to be one this tree can answer.
// The registry has no `calotype` package - `npm view calotype version` exits 1 with E404 - while
// `package.json` names `src/cli.js` as the `calotype` bin, so `npm install --global .` installs the
// command from a clone and `npm install --global calotype` sends the reader to a name nobody owns.
const INSTALL = '## Install';

test('the README Install block names a command this tree can run', () => {
  const body = section(file('README.md'), INSTALL);
  assert.notEqual(body.trim(), '', 'README.md has no `## Install` section');
  assert.match(
    body,
    /npm install --global \./,
    'the README Install block does not name `npm install --global .`, which is the only install a clone can do today',
  );
  assert.doesNotMatch(
    body,
    /npm install --global calotype/,
    'the README Install block sends a reader to `npm install --global calotype`, and the registry has no such package',
  );
});


// The run section is where a reader looks for what a run leaves behind, and the spreadsheet is not
// one of them: `calotype run.csv` folds the log after the fact. A page that lists the directory and
// stops at `images/` leaves the fifth file to be discovered by `help`.
test('the calotype run section names the spreadsheet its log folds into', () => {
  const body = section(page('cli.md'), '## calotype run');
  assert.match(
    body,
    /run\.csv/,
    'the calotype run section never names run.csv, which `calotype run.csv` writes from that log',
  );
});


// `calotype help` is the surface a person meets first, and `args.js` is the grammar. When the two
// disagree the page is wrong, because the grammar is what runs: `--live=true` reading as text was a
// help line nobody had written, not a bug in the parser.
test('calotype help names every flag the grammar reads', async () => {
  const { streams, out } = capture();
  assert.equal(await main(['help'], streams), 0);
  const text = out.join('\n');
  for (const [verb, { booleans, values }] of Object.entries(VERB_FLAGS)) {
    for (const name of [...booleans, ...values]) {
      assert.ok(text.includes(`--${name}`), `calotype help never names --${name}, which ${verb} reads`);
    }
  }
  assert.match(text, /-h\b/, 'calotype help does not name -h');
  assert.match(text, /-v\b/, 'calotype help does not name -v');
  assert.match(text, /true\|false\|1\|0/, 'calotype help does not say what a boolean flag accepts');
  // The layout line is the one a reader trusts before looking in `runs/`: it names the manifest the
  // code writes (`run.json`), not the `run.log` it never did.
  assert.match(text, /run\.json, events\.jsonl/, 'calotype help lists the run directory without its manifest');
});

// The other half of the same join: a verb that arrived in `args.js` and not on the screen is a verb
// nobody finds. The flags test would pass for a verb whose name was never printed, so this one asks
// for the name itself - `calotype run.csv` and `calotype export` were exactly that shape.
test('calotype help names every verb the grammar has', async () => {
  const { streams, out } = capture();
  assert.equal(await main(['help'], streams), 0);
  const text = out.join('\n');
  for (const verb of VERBS) {
    assert.ok(
      text.includes(`calotype ${verb}`),
      `calotype help never names \`calotype ${verb}\`, so a verb that works is missing from the screen`,
    );
  }
});
