// `expand` is the one verb whose output a model writes, so this is the third suite that asserts on a
// request body and the first whose answer becomes a file a person edits. Every answer below is a
// `Response` built here: no port, no model, no GPU. Two shapes are worth pinning - the page, which is
// a heading per grid row with the longer sentence under it, and the boundary, because `expand` opens
// no run: a `runs/` directory that appears after one is a defect and not an artefact.

import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { main } from '../src/cli.js';
import { makeRoot, read, remove, write } from './tree.js';

const TEMPLATE = ['---', 'profile: klein-4b-fp8', '---', '{{product}} on {{surface}}', ''].join('\n');
const GRID = 'product,surface\na matte black tumbler,an oak desk\na steel kettle,a slate counter\n';
const SECOND = 'product,surface\nbrass tap,a marble sink\n';

/** One template and one grid, and no `calotype.json`: the defaults are what the verb is asked for. */
function project(files = {}) {
  return write(makeRoot(), { 'templates/smoke.md': TEMPLATE, 'vars/grid.csv': GRID, ...files });
}

function capture() {
  const out = [];
  const err = [];
  return {
    streams: { out: (line = '') => out.push(line), err: (line = '') => err.push(line) },
    out,
    err,
  };
}

/**
 * A sidecar that answers every chat call with a longer sentence built from the prompt it was given.
 * `calls` is what the request bodies were, which is how a test reads the model and the sentence
 * without a server: the body is the only place either is visible.
 */
function sidecar(answer = (body) => `A longer sentence about ${body.messages.at(-1).content}.`) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), body });
    return new Response(JSON.stringify({ message: { role: 'assistant', content: answer(body) } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch, calls };
}

test('expand writes one page, a heading per grid row and the longer sentence under it', async (t) => {
  const root = project();
  t.after(() => remove(root));
  const { streams, out } = capture();
  assert.equal(await main(['expand'], streams, root, { fetch: sidecar().fetch }), 0);

  const page = read(root, 'prompts/smoke--grid.md');
  assert.match(page, /^# templates\/smoke\.md x vars\/grid\.csv$/m);
  assert.match(page, /^## a matte black tumbler$/m);
  assert.match(page, /^## a steel kettle$/m);
  assert.ok(
    page.indexOf('## a matte black tumbler') < page.indexOf('## a steel kettle'),
    'the headings are not in grid order',
  );
  assert.match(page, /## a matte black tumbler\n\nA longer sentence about a matte black tumbler on an oak desk\./);

  const text = out.join('\n');
  assert.match(text, /expand\s+templates\/smoke\.md x vars\/grid\.csv at qwen3:8b - 2 rows/);
  assert.match(text, /row\s+words\s+name/);
  assert.match(text, /1\s+12\s+a matte black tumbler/);
  assert.match(text, /wrote\s+prompts\/smoke--grid\.md/);
});

test('every row is one chat call, with the model and the sentence the grid made', async (t) => {
  const root = project();
  t.after(() => remove(root));
  const fake = sidecar();
  assert.equal(await main(['expand'], capture().streams, root, { fetch: fake.fetch }), 0);

  assert.equal(fake.calls.length, 2, 'one call per row is the whole verb');
  assert.equal(fake.calls[0].url, 'http://127.0.0.1:11434/api/chat');
  assert.equal(fake.calls[0].body.model, 'qwen3:8b');
  assert.equal(fake.calls[0].body.stream, false);
  assert.equal(fake.calls[0].body.messages.at(-1).content, 'a matte black tumbler on an oak desk');
  assert.equal(fake.calls[1].body.messages.at(-1).content, 'a steel kettle on a slate counter');
  assert.match(fake.calls[0].body.messages[0].content, /never write "no"/, 'the instruction is not the system message');

test('a second grid writes a second page and leaves the first one alone', async (t) => {
  const root = project({ 'vars/second.csv': SECOND });
  t.after(() => remove(root));
  const fake = sidecar();
  assert.equal(await main(['expand', '--vars', 'grid'], capture().streams, root, { fetch: fake.fetch }), 0);
  const first = read(root, 'prompts/smoke--grid.md');
  assert.equal(await main(['expand', '--vars', 'second'], capture().streams, root, { fetch: fake.fetch }), 0);

  assert.deepEqual(readdirSync(path.join(root, 'prompts')).sort(), ['smoke--grid.md', 'smoke--second.md']);
  assert.equal(read(root, 'prompts/smoke--grid.md'), first, 'the second grid wrote over the first page');
});

test('--out moves the page, and the default name is not written', async (t) => {
  const root = project();
  t.after(() => remove(root));
  const { streams, out } = capture();
  assert.equal(await main(['expand', '--out', 'drafts/long.md'], streams, root, { fetch: sidecar().fetch }), 0);

  assert.match(read(root, 'drafts/long.md'), /\n## a matte black tumbler\n\n/);
  assert.equal(existsSync(path.join(root, 'prompts')), false, 'the default page was written as well');
  assert.match(out.join('\n'), /wrote\s+drafts\/long\.md/);
});

test('expand opens no run and appends no event', async (t) => {
  const root = project();
  t.after(() => remove(root));
  assert.equal(await main(['expand'], capture().streams, root, { fetch: sidecar().fetch }), 0);
  // The page is not a record of anything that happened: it is a draft, and a run is the log that says
  // what did.
  assert.equal(existsSync(path.join(root, 'runs')), false, 'expand created a runs/ directory');
});

test('a second expand of the same pair rewrites the page and leaves no temp file', async (t) => {
  const root = project();
  t.after(() => remove(root));
  let answers = 0;
  const fetch = sidecar(() => `Sentence number ${(answers += 1)}.`).fetch;
  assert.equal(await main(['expand'], capture().streams, root, { fetch }), 0);
  assert.equal(await main(['expand'], capture().streams, root, { fetch }), 0);

  assert.deepEqual(readdirSync(path.join(root, 'prompts')), ['smoke--grid.md'], 'a write left a temp file behind');
  assert.match(read(root, 'prompts/smoke--grid.md'), /Sentence number 3\./, 'the page was not rewritten');
});

});

test('a sidecar that is not there exits 2 and writes no page', async (t) => {
  const root = project();
  t.after(() => remove(root));
  const { streams, err } = capture();
  const fetch = async () => {
    throw new TypeError('fetch failed');
  };
  assert.equal(await main(['expand'], streams, root, { fetch }), 2);
  assert.match(err.join('\n'), /FAIL {2}ollama unreachable at http:\/\/127\.0\.0\.1:11434\/api\/chat: fetch failed/);
  assert.equal(existsSync(path.join(root, 'prompts')), false, 'a refused expand wrote half a page');
});

test('a sidecar that answers 500, or no sentence, exits 2 and writes no page', async (t) => {
  const root = project();
  t.after(() => remove(root));

  const failing = async () => new Response('{"error":"model not found"}', { status: 500 });
  const bad = capture();
  assert.equal(await main(['expand'], bad.streams, root, { fetch: failing }), 2);
  assert.match(bad.err.join('\n'), /ollama answered 500 at \/api\/chat/);

  const first = capture();
  assert.equal(await main(['expand'], first.streams, root, { fetch: sidecar(() => '').fetch }), 2);
  assert.match(first.err.join('\n'), /no message content/);

  const second = capture();
  assert.equal(await main(['expand'], second.streams, root, { fetch: sidecar(() => '   ').fetch }), 2);
  assert.match(second.err.join('\n'), /empty sentence/);

  assert.equal(existsSync(path.join(root, 'prompts')), false, 'a failed expand wrote a page');
});

test('a path in --template is refused by the sentence plan gives it', async (t) => {
  const root = project();
  t.after(() => remove(root));
  const { streams, err } = capture();
  assert.equal(await main(['expand', '--template', '../smoke'], streams, root, { fetch: sidecar().fetch }), 3);
  assert.match(err.join('\n'), /--template takes a name, not a path/);
});

test('--out takes a file: a directory is refused, so is a trailing separator', async (t) => {
  const root = project({ 'drafts/keep.txt': 'x\n' });
  t.after(() => remove(root));

  const named = capture();
  assert.equal(await main(['expand', '--out', 'drafts'], named.streams, root, { fetch: sidecar().fetch }), 3);
  assert.match(named.err.join('\n'), /--out takes a file, not a directory: drafts/);

  const slash = capture();
  assert.equal(await main(['expand', '--out', 'drafts/'], slash.streams, root, { fetch: sidecar().fetch }), 3);
  assert.match(slash.err.join('\n'), /--out takes a file, not a directory: drafts\//);
});

test('calotype.json names the model, and the url default survives beside it', async (t) => {
  const root = project({ 'calotype.json': `${JSON.stringify({ ollama: { textModel: 'qwen2.5:3b' } }, null, 2)}\n` });
  t.after(() => remove(root));
  const fake = sidecar();
  assert.equal(await main(['expand'], capture().streams, root, { fetch: fake.fetch }), 0);

  assert.equal(fake.calls[0].body.model, 'qwen2.5:3b');
  assert.equal(fake.calls[0].url, 'http://127.0.0.1:11434/api/chat', 'the config merge dropped ollama.url');
});

test('a project with no template, or a grid missing the column, is a plan error', async (t) => {
  const bare = write(makeRoot(), { 'vars/grid.csv': GRID });
  t.after(() => remove(bare));
  const none = capture();
  assert.equal(await main(['expand'], none.streams, bare, { fetch: sidecar().fetch }), 3);
  assert.match(none.err.join('\n'), /no template in templates\//);

  const narrow = write(makeRoot(), { 'templates/smoke.md': TEMPLATE, 'vars/narrow.csv': 'product\na cup\n' });
  t.after(() => remove(narrow));
  const hole = capture();
  assert.equal(await main(['expand'], hole.streams, narrow, { fetch: sidecar().fetch }), 3);
  assert.match(hole.err.join('\n'), /vars\/narrow\.csv:2 \(a cup\) has no column "surface"/);
});

