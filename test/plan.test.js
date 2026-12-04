// `plan` is a report about an edition that does not exist yet, so the tests read the report: the seed
// a row will be rendered at, the file it will be written to, and the totals a person plans around.
//
// The tests drive `main`, because the verb's contract is its exit code and its bytes on the stream.
// The one that matters most is that a plan opens no socket: an edition is priced from three files
// before a card is asked for, and a verb that probed the engine would be a run that stopped early.

import assert from 'node:assert/strict';
import test from 'node:test';

import { main } from '../src/cli.js';
import { fakeEngine } from './fake-engine.js';
import { PROJECT, PROFILE, makeRoot, remove, write } from './tree.js';

const noFetch = async () => {
  throw new TypeError('fetch failed');
};

function capture() {
  const out = [];
  const err = [];
  return {
    streams: { out: (line = '') => out.push(line), err: (line = '') => err.push(line) },
    out,
    err,
  };
}

function project(t, extra = {}) {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { ...PROJECT, ...extra });
  return root;
}

/** The step table, as rows of the three columns: the spacing is the report's, not the assertion's. */
function table(out) {
  return out
    .filter((line) => /^\d{4,} {2}/.test(line))
    .map((line) => line.split(/ {2,}/));
}

/** The template `init` writes, with its `count:` line changed: a bigger edition from one project. */
function templateWith(count) {
  return (
    '---\n' +
    'profile: klein-4b-fp8\n' +
    `count: ${count}\n` +
    'negative: text, watermark, logo, extra fingers\n' +
    '---\n' +
    '{{product}} on {{surface}}, soft window light, 35mm film, no text overlays\n'
  );
}

const TWO_ROWS = 'product,surface\na matte black coffee tumbler,a weathered oak desk\na cream knit sweater,raw linen\n';

test('plan prices what init writes, at the seed and the file a run would use', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  assert.equal(await main(['init'], capture().streams, root), 0);

  const { streams, out } = capture();
  assert.equal(await main(['plan'], streams, root, { engine: fakeEngine(), fetch: noFetch }), 0);
  // The template `init` writes ends on `no text overlays`, so the lint opens the report with the one
  // thing a person can fix in an edit: a negation on line 6, which is the body and not the fence.
  assert.deepEqual(out, [
    'warn  templates/smoke.md:6: "no text overlays" names what is not there, and FLUX.2 has no negative prompt - say what fills the frame instead',
    '',
    'plan    templates/smoke.md x vars/example.csv at klein-4b-fp8 - 1024x1024, 4 steps, 2 rows',
    '',
    'step  seed              file',
    '0001  752788257012442   0001__a-matte-black-coffee-tumbler__s752788257012442.png',
    '0002  2303586621784840  0002__a-cream-knit-sweater__s2303586621784840.png',
    '',
    'images  2',
    'minutes unknown - the profile does not say expect.secPerImage',
    'disk    8.0 MiB - 2 images at 4 bytes per pixel of 1024x1024: the raw size, not a measurement',
  ]);
});

test('a template with nothing to warn about opens on its header', async (t) => {
  const clean =
    '---\nprofile: klein-4b-fp8\n---\n' +
    'a brushed steel kettle on a slate counter, overcast window light, 50mm, shallow focus\n';
  const root = project(t, { 'templates/smoke.md': clean, 'vars/example.csv': TWO_ROWS });
  const { streams, out, err } = capture();
  assert.equal(await main(['plan'], streams, root), 0);
  // No `warn` line, and no `ok` line either: the absence of a finding is not a finding, and a plan
  // that printed `ok` would be the empty pass this project keeps refusing to print.
  assert.deepEqual(
    out.filter((line) => line.startsWith('warn')),
    [],
  );
  assert.equal(out[0].startsWith('plan    templates/smoke.md'), true);
  assert.deepEqual(err, []);
});

test('plan twice on one project prints the same bytes', async (t) => {
  const root = project(t, { 'templates/smoke.md': templateWith(1), 'vars/example.csv': TWO_ROWS });
  const first = capture();
  const second = capture();
  assert.equal(await main(['plan'], first.streams, root), 0);
  assert.equal(await main(['plan'], second.streams, root), 0);
  assert.deepEqual(second.out, first.out);
  assert.deepEqual(second.err, []);
});

test('plan opens no socket and calls no engine', async (t) => {
  const root = project(t);
  const engine = fakeEngine();
  const { streams } = capture();
  // `noFetch` throws if it is ever called, and every counter on the engine has to stay at zero.
  assert.equal(await main(['plan'], streams, root, { engine, fetch: noFetch }), 0);
  assert.deepEqual(engine.calls, { stats: 0, free: 0, submit: 0, history: 0, objectInfo: 0 });
});

test('a count of three multiplies the steps and leaves the first image where it was', async (t) => {
  const root = project(t, { 'templates/smoke.md': templateWith(1), 'vars/example.csv': TWO_ROWS });
  const one = capture();
  assert.equal(await main(['plan'], one.streams, root), 0);

  write(root, { 'templates/smoke.md': templateWith(3) });
  const three = capture();
  assert.equal(await main(['plan'], three.streams, root), 0);

  const small = table(one.out);
  const large = table(three.out);
  assert.equal(small.length, 2);
  assert.equal(large.length, 6);
  // `seed.js` promises that raising a count re-renders the images it added and none of the one the
  // row already had, so every row's first image keeps its seed. The ordinal is the edition's, so the
  // second row's file moves to `0004` - the seed is what a resume keys on, and it did not move.
  assert.deepEqual(
    large.map(([, value]) => value).filter((_, at) => at % 3 === 0),
    small.map(([, value]) => value),
  );
  assert.equal(large[0][2], small[0][2]);
  assert.match(large[3][2], /^0004__a-cream-knit-sweater__/);
  assert.match(three.out.join('\n'), /^images  6$/m);
});

test('a count that is not a whole number from one up stops at exit 3', async (t) => {
  for (const count of ['0', 'many', '2.5']) {
    const root = project(t, { 'templates/smoke.md': templateWith(count), 'vars/example.csv': TWO_ROWS });
    const { streams, err } = capture();
    assert.equal(await main(['plan'], streams, root), 3);
    assert.match(err.join('\n'), /templates\/smoke\.md: count is "[^"]*", and a count says how many images/);
  }
});

test('a placeholder no column fills stops at the column, naming both files', async (t) => {
  const root = project(t, {
    'templates/smoke.md': '---\nprofile: klein-4b-fp8\n---\n{{product}} on {{surface}}\n',
    'vars/example.csv': 'surface\noak\n',
  });
  const { streams, err } = capture();
  assert.equal(await main(['plan'], streams, root), 3);
  assert.match(
    err.join('\n'),
    /templates\/smoke\.md asks for \{\{product\}\}, and vars\/example\.csv names: surface - a placeholder is a column/,
  );
});

test('a column the template never asks for is not a refusal', async (t) => {
  // `PROJECT` is exactly this shape: a body with no placeholders over a grid with one column.
  const root = project(t);
  const { streams, out } = capture();
  assert.equal(await main(['plan'], streams, root), 0);
  assert.equal(table(out).length, 1);
  assert.match(out.join('\n'), /^disk    4\.0 MiB - 1 image at 4 bytes per pixel of 1024x1024/m);
});

test('two templates are a question, and --template answers it', async (t) => {
  const root = project(t, { 'templates/other.md': '---\nprofile: klein-4b-fp8\n---\na cup on a desk\n' });

  const asked = capture();
  assert.equal(await main(['plan'], asked.streams, root), 3);
  assert.match(asked.err.join('\n'), /templates\/ holds other, smoke - name one with --template NAME/);

  const named = capture();
  assert.equal(await main(['plan', '--template', 'other'], named.streams, root), 0);
  assert.match(named.out.join('\n'), /^plan    templates\/other\.md x vars\/example\.csv/m);

  const suffixed = capture();
  assert.equal(await main(['plan', '--template=other.md'], suffixed.streams, root), 0);
  assert.deepEqual(suffixed.out, named.out);
});

test('a template nobody wrote lists the ones there are, and a missing directory says what to do', async (t) => {
  const root = project(t);
  const named = capture();
  assert.equal(await main(['plan', '--template', 'nope'], named.streams, root), 3);
  assert.match(named.err.join('\n'), /no template "nope" \(have: smoke\)/);

  const bare = makeRoot();
  t.after(() => remove(bare));
  const nothing = capture();
  assert.equal(await main(['plan'], nothing.streams, bare), 3);
  assert.match(nothing.err.join('\n'), /no template in templates\/ - write one, or run `calotype init`/);
});

test('a template that names a profile nobody wrote is a plan error listing what exists', async (t) => {
  const root = project(t, { 'templates/smoke.md': '---\nprofile: nope\n---\na cup on a desk\n' });
  const { streams, err } = capture();
  assert.equal(await main(['plan'], streams, root), 3);
  assert.match(err.join('\n'), /no profile "nope" \(have: klein-4b-fp8\)/);
});

test('minutes come from the profile, and a profile that does not say reads unknown', async (t) => {
  const unsaid = project(t, { 'templates/smoke.md': templateWith(1), 'vars/example.csv': TWO_ROWS });
  const quiet = capture();
  assert.equal(await main(['plan'], quiet.streams, unsaid), 0);
  assert.match(quiet.out.join('\n'), /^minutes unknown - the profile does not say expect\.secPerImage$/m);

  // `expect.secPerImage` is outside `RENDER_KEYS`, so saying it prices the run and moves no seed.
  const said = project(t, {
    'templates/smoke.md': templateWith(1),
    'vars/example.csv': TWO_ROWS,
    'profiles/klein-4b-fp8.json': `${JSON.stringify({ ...PROFILE, expect: { vramGb: 5, secPerImage: 9 } }, null, 2)}\n`,
  });
  const priced = capture();
  assert.equal(await main(['plan'], priced.streams, said), 0);
  assert.match(priced.out.join('\n'), /^minutes 0\.3 - 2 images at 9s each, from expect\.secPerImage$/m);
  assert.deepEqual(
    table(priced.out).map(([, value]) => value),
    table(quiet.out).map(([, value]) => value),
  );
});

test('the disk line is the raw arithmetic of the profile pixels, and says so', async (t) => {
  const root = project(t, { 'templates/smoke.md': templateWith(1), 'vars/example.csv': TWO_ROWS });
  const { streams, out } = capture();
  assert.equal(await main(['plan'], streams, root), 0);
  // Two images at 1024x1024, four bytes a pixel: 8 MiB exactly, which is a number anyone can redo.
  assert.match(
    out.join('\n'),
    /^disk    8\.0 MiB - 2 images at 4 bytes per pixel of 1024x1024: the raw size, not a measurement$/m,
  );
});

test('two grids are a question too, and --vars answers it', async (t) => {
  const root = project(t, { 'vars/second.csv': 'surface\nbrass\n' });

  const asked = capture();
  assert.equal(await main(['plan'], asked.streams, root), 3);
  assert.match(asked.err.join('\n'), /vars\/ holds example, second - name one with --vars NAME/);

  const named = capture();
  assert.equal(await main(['plan', '--vars', 'second'], named.streams, root), 0);
  assert.match(named.out.join('\n'), /^plan    templates\/smoke\.md x vars\/second\.csv/m);
});

test('plan refuses a flag it does not read instead of ignoring it', async (t) => {
  const root = project(t);
  const { streams, err } = capture();
  assert.equal(await main(['plan', '--nope'], streams, root), 3);
  assert.match(err.join('\n'), /--nope is not a flag of plan \(it reads --template, --vars\)/);
});

test('help lists plan, with the flags it reads', async (t) => {
  const { streams, out } = capture();
  assert.equal(await main(['help'], streams), 0);
  const text = out.join('\n');
  assert.match(text, /^  calotype plan \[--template NAME\]     what the edition would be/m);
  assert.match(text, /^ {8}\[--vars NAME\] {17}\(default: the only template and grid in the project\)$/m);
});
