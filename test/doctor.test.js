// doctor is a report, so the test is a report too: a handful of engines and projects, and the
// exit code is the assertion that matters. The rule under test is that a check which could not
// decide is never a pass - an offline run says `skip`, it does not say `ok`.

import assert from 'node:assert/strict';
import test from 'node:test';

import { doctor } from '../src/doctor.js';
import { downEngine, fakeEngine } from './fake-engine.js';
import { CONFIG, PROFILE, PROJECT, makeRoot, remove, write } from './tree.js';

const noFetch = async () => {
  throw new TypeError('fetch failed');
};

function project(t, extra = {}) {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { ...PROJECT, ...extra });
  return root;
}

function text(result) {
  return result.lines.join('\n');
}

test('offline, a clean project passes and says which checks it skipped', async (t) => {
  const root = project(t);
  const engine = fakeEngine();
  const result = await doctor({ root, engine, live: false, fetch: noFetch });
  assert.equal(result.code, 0);
  assert.match(text(result), /^skip\s+engine\s+not probed \(pass --live\)$/m);
  assert.equal(engine.calls.stats, 0);
  assert.match(text(result), /summary\s+5 ok, 0 warn, 0 FAIL, 3 skip/);
});

test('live, a healthy engine reports its version and its memory', async (t) => {
  const root = project(t);
  const result = await doctor({ root, engine: fakeEngine(), live: true, fetch: noFetch });
  assert.equal(result.code, 0);
  assert.match(text(result), /^ok\s+engine\s+0\.3\.60 at http:\/\/127\.0\.0\.1:8188$/m);
  assert.match(text(result), /^ok\s+vram\s+8\.0 GiB total, 7\.0 GiB free$/m);
});

test('live, an engine that is not there is an environment error, not a warning', async (t) => {
  const root = project(t);
  const result = await doctor({ root, engine: downEngine(), live: true, fetch: noFetch });
  assert.equal(result.code, 2);
  assert.match(text(result), /^FAIL\s+engine\s+engine unreachable/m);
});

test('a profile that expects more memory than the card has is a warning with a number', async (t) => {
  const root = project(t, {
    'profiles/heavy.json': `${JSON.stringify({ ...PROFILE, name: 'heavy', expect: { vramGb: 9, secPerImage: null } }, null, 2)}\n`,
  });
  const result = await doctor({ root, engine: fakeEngine(), live: true, fetch: noFetch, profile: 'heavy' });
  assert.equal(result.code, 0);
  assert.match(text(result), /^warn\s+vram\s+8\.0 GiB total, 7\.0 GiB free - heavy expects about 9 GiB/m);
});

// The card is one number and the budget is another. A driver turns the sysmem fallback on when the
// free memory runs out and not when the total does, so a profile that fits on the card and not in
// what is left of it streams too - and that is the ten-times slowdown `docs/install.md:68` warns a
// renderer about. Both numbers stay in the line, because the reader checks one against the other.
test('a profile that outgrows what is free warns, though it fits on the card', async (t) => {
  const root = project(t, {
    'profiles/full.json': `${JSON.stringify({ ...PROFILE, name: 'full', expect: { vramGb: 7.5, secPerImage: null } }, null, 2)}\n`,
  });
  const result = await doctor({ root, engine: fakeEngine(), live: true, fetch: noFetch, profile: 'full' });
  assert.equal(result.code, 0);
  assert.match(text(result), /^warn\s+vram\s+8\.0 GiB total, 7\.0 GiB free - full expects about 7\.5 GiB/m);
});

test('a non-commercial profile stops the run before it starts', async (t) => {
  const root = project(t, {
    'profiles/dev.json': `${JSON.stringify({ ...PROFILE, name: 'dev', license: 'non-commercial' }, null, 2)}\n`,
  });
  const result = await doctor({ root, engine: fakeEngine(), live: false, fetch: noFetch, profile: 'dev' });
  assert.equal(result.code, 3);
  assert.match(text(result), /^FAIL\s+license\s+non-commercial/m);
});

test('a conditional licence is a warning that repeats its condition every run', async (t) => {
  const root = project(t, {
    'profiles/klein-3.json': `${JSON.stringify({ ...PROFILE, name: 'klein-3', license: 'kommunity-1.0' }, null, 2)}\n`,
  });
  const result = await doctor({ root, engine: fakeEngine(), live: false, fetch: noFetch, profile: 'klein-3' });
  assert.equal(result.code, 0);
  assert.match(text(result), /^warn\s+license\s+kommunity-1\.0 - .*5M USD/m);
});

test('a profile nobody wrote is a plan error that lists the ones that exist', async (t) => {
  const root = project(t);
  const result = await doctor({ root, engine: fakeEngine(), live: false, fetch: noFetch, profile: 'hoard' });
  assert.equal(result.code, 3);
  assert.match(text(result), /no profile "hoard" \(have: klein-4b-fp8\)/);
});

test('a directory that has not been init-ed says so, and says the plan is missing too', async (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  const result = await doctor({ root, engine: fakeEngine(), live: false, fetch: noFetch });
  assert.equal(result.code, 3);
  assert.match(text(result), /^warn\s+project\s+no calotype\.json - run `calotype init`$/m);
  assert.match(text(result), /^FAIL\s+profile\s+no profile "klein-4b-fp8"/m);
});

test('Ollama absent is a warning: nothing else in the tool needs it', async (t) => {
  const root = project(t);
  const result = await doctor({ root, engine: fakeEngine(), live: true, fetch: noFetch });
  assert.equal(result.code, 0);
  assert.match(text(result), /^warn\s+ollama\s+not reachable at http:\/\/127\.0\.0\.1:11434/m);
});

test('Ollama present is reported with its version', async (t) => {
  const root = project(t);
  const fetch = async () => new Response(JSON.stringify({ version: '0.40.13' }), { status: 200 });
  const result = await doctor({ root, engine: fakeEngine(), live: true, fetch });
  assert.equal(result.code, 0);
  assert.match(text(result), /^ok\s+ollama\s+0\.40\.13 at http:\/\/127\.0\.0\.1:11434$/m);
});

/** A sidecar that answers both routes the way the real one does, so the models line can be read. */
function sidecar(models, { version = '0.40.13' } = {}) {
  return async (url) => {
    const body = String(url).endsWith('/api/version')
      ? { version }
      : { models: models.map((name) => ({ name, size: 1 })) };
    return new Response(JSON.stringify(body), { status: 200 });
  };
}

// The version proves the sidecar answers and says nothing about the two models `expand` and `critic`
// name, so a machine holding neither reported `ok ollama` and then refused the next command at exit 2.
test('the models expand and critic name are checked against what the sidecar holds', async (t) => {
  const root = project(t);
  const result = await doctor({
    root, engine: fakeEngine(), live: true, fetch: sidecar(['qwen3:8b', 'qwen3-vl:8b']),
  });
  assert.equal(result.code, 0);
  assert.match(text(result), /^ok\s+ollama\.models\s+qwen3:8b, qwen3-vl:8b$/m);
});

test('a model that is not pulled is named, and the code does not move for an optional sidecar', async (t) => {
  const root = project(t);
  const result = await doctor({ root, engine: fakeEngine(), live: true, fetch: sidecar(['qwen3:8b']) });
  assert.equal(result.code, 0);
  assert.match(text(result), /^warn\s+ollama\.models\s+not pulled: qwen3-vl:8b - ollama pull qwen3-vl:8b$/m);
});

test('a held latest tag satisfies the same base name, because it is one set of weights', async (t) => {
  const root = project(t);
  const result = await doctor({ root, engine: fakeEngine(), live: true, fetch: sidecar(['qwen3:latest', 'qwen3-vl:8b']) });
  assert.equal(result.code, 0);
  assert.match(text(result), /^ok\s+ollama\.models\s+qwen3:8b, qwen3-vl:8b$/m);
});

test('Ollama answering 500 is still a warning here: the verb that needs it is the one that exits 2', async (t) => {
  const root = project(t);
  const fetch = async () => new Response(JSON.stringify({ message: 'model not found' }), { status: 500 });
  const result = await doctor({ root, engine: fakeEngine(), live: true, fetch });
  assert.equal(result.code, 0);
  assert.match(text(result), /^warn\s+ollama\s+not reachable at http:\/\/127\.0\.0\.1:11434/m);
});

test('a LAN url warns, because the render then leaves the machine', async (t) => {
  const root = project(t, {
    'calotype.json': `${JSON.stringify({ ...CONFIG, engine: { url: 'http://192.168.1.9:8188', home: '' } }, null, 2)}\n`,
  });
  const result = await doctor({ root, engine: fakeEngine(), live: false, fetch: noFetch });
  assert.equal(result.code, 0);
  assert.match(text(result), /^warn\s+engine\.url\s+http:\/\/192\.168\.1\.9:8188 - not loopback/m);
});

test('a url with no scheme is a plan error, and nothing is sent to it', async (t) => {
  const root = project(t, {
    'calotype.json': `${JSON.stringify({ ...CONFIG, engine: { url: '192.168.1.9:8188', home: '' } }, null, 2)}\n`,
  });
  const engine = fakeEngine();
  const result = await doctor({ root, engine, live: true, fetch: noFetch });
  assert.equal(result.code, 3);
  assert.match(text(result), /^FAIL\s+engine\.url\s+192\.168\.1\.9:8188 is not a url/m);
  assert.match(text(result), /^skip\s+engine\s+not probed: the url above/m);
  assert.equal(engine.calls.stats, 0);
});

test('a url that is not http is refused too, because the client speaks http', async (t) => {
  const root = project(t, {
    'calotype.json': `${JSON.stringify({ ...CONFIG, engine: { url: 'ws://127.0.0.1:8188', home: '' } }, null, 2)}\n`,
  });
  const result = await doctor({ root, engine: fakeEngine(), live: false, fetch: noFetch });
  assert.equal(result.code, 3);
  assert.match(text(result), /^FAIL\s+engine\.url\s+ws:\/\/127\.0\.0\.1:8188 is ws: - engine\.url has to be http or https$/m);
});

test('weights are only checked when the profile lists them and the home is known', async (t) => {
  const bare = project(t);
  const skipped = await doctor({ root: bare, engine: fakeEngine(), live: false, fetch: noFetch });
  assert.match(text(skipped), /^skip\s+weights\s+the profile lists no files/m);

  const listed = project(t, {
    'calotype.json': `${JSON.stringify({ engine: { url: 'http://127.0.0.1:8188', home: '/nowhere' }, defaultProfile: 'klein-4b-fp8' }, null, 2)}\n`,
    'profiles/klein-4b-fp8.json': `${JSON.stringify({ ...PROFILE, files: ['models/diffusion_models/x.safetensors'] }, null, 2)}\n`,
  });
  const missing = await doctor({ root: listed, engine: fakeEngine(), live: false, fetch: noFetch });
  assert.equal(missing.code, 3);
  assert.match(text(missing), /^FAIL\s+weights\s+missing: models\/diffusion_models\/x\.safetensors$/m);
});
