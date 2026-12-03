// The engine client is the only place calotype speaks HTTP, so this is the only suite that
// asserts on a request body. Every answer below is a `Response` this file builds: no port, no
// server, no ComfyUI, and nothing that takes longer than a millisecond.

import assert from 'node:assert/strict';
import test from 'node:test';

import { createComfy, EngineError, normalizeStats } from '../src/engine/comfyui.js';
import { fastClock } from './tree.js';

const OK_STATS = {
  system: { comfyui_version: '0.3.60' },
  devices: [{ name: 'cuda:0', type: 'cuda', vram_total: 8589934592, vram_free: 7516192768 }],
};

function responder(routes) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), method: init.method ?? 'GET', body });
    const pathname = new URL(String(url)).pathname;
    const route = routes[pathname];
    if (route === undefined) return new Response('no route', { status: 404 });
    const answer = route;
    return answer instanceof Response
      ? answer
      : new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, calls };
}

test('stats keeps the first device, because that is the card a render schedules on', async () => {
  const { fetch } = responder({ '/system_stats': OK_STATS });
  const stats = await createComfy({ fetch }).stats();
  assert.equal(stats.version, '0.3.60');
  assert.equal(stats.vramTotal, 8589934592);
  assert.equal(stats.devices.length, 1);
  assert.equal(stats.devices[0].name, 'cuda:0');
});

test('normalizeStats answers zero rather than NaN when ComfyUI omits a device', () => {
  assert.deepEqual(normalizeStats({ system: {} }), { version: '', devices: [], vramTotal: 0, vramFree: 0 });
  assert.deepEqual(normalizeStats(null), { version: '', devices: [], vramTotal: 0, vramFree: 0 });
});

test('submit posts the graph in API format and returns the id history is keyed by', async () => {
  const { fetch, calls } = responder({ '/prompt': { prompt_id: 'abc', number: 3 } });
  const graph = { 3: { class_type: 'KSampler', inputs: {} } };
  const answer = await createComfy({ fetch }).submit(graph, 'client-1');
  assert.deepEqual(answer, { promptId: 'abc', number: 3 });
  assert.equal(calls[0].url, 'http://127.0.0.1:8188/prompt');
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { prompt: graph, client_id: 'client-1' });
});

test('a graph the engine rejects carries its status and the tail of its body', async () => {
  const { fetch } = responder({ '/prompt': new Response('{"error":"bad node"}', { status: 400 }) });
  await assert.rejects(() => createComfy({ fetch }).submit({}), (error) => {
    assert.ok(error instanceof EngineError);
    assert.equal(error.code, 'status');
    assert.equal(error.status, 400);
    assert.match(error.body, /bad node/);
    return true;
  });
});

test('a 200 with no prompt_id is not a queued job', async () => {
  const { fetch } = responder({ '/prompt': { number: 1 } });
  await assert.rejects(() => createComfy({ fetch }).submit({}), /returned no prompt_id/);
});

test('an engine that was never started names the url it could not reach', async () => {
  const engine = createComfy({
    fetch: async () => {
      throw new TypeError('fetch failed');
    },
  });
  await assert.rejects(() => engine.stats(), (error) => {
    assert.equal(error.code, 'unreachable');
    assert.match(error.message, /engine unreachable at http:\/\/127\.0\.0\.1:8188\/system_stats/);
    return true;
  });
});

test('free asks for both flags, because one of them leaves the latents holding VRAM', async () => {
  const { fetch, calls } = responder({ '/free': {} });
  await createComfy({ fetch }).free();
  assert.deepEqual(calls[0].body, { unload_models: true, free_memory: true });
});

test('history answers with the entry, and with null while the job is still running', async () => {
  const { fetch } = responder({
    '/history/abc': { abc: { outputs: { 9: {} }, status: { completed: true } } },
    '/history/later': {},
  });
  const engine = createComfy({ fetch });
  assert.deepEqual(await engine.history('abc'), { outputs: { 9: {} }, status: { completed: true } });
  assert.equal(await engine.history('later'), null);
});

test('waitForReady polls until the engine answers, and reports what it waited', async () => {
  let attempts = 0;
  const fetch = async () => {
    attempts += 1;
    if (attempts < 3) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(OK_STATS), { status: 200 });
  };
  const answer = await createComfy({ fetch, clock: fastClock() }).waitForReady({ deadlineMs: 5000, intervalMs: 500 });
  assert.equal(answer.ok, true);
  assert.equal(answer.stats.version, '0.3.60');
  assert.equal(answer.waitedMs, 1000);
  assert.equal(attempts, 3);
});

test('waitForReady gives up at its deadline and hands back the last failure', async () => {
  const fetch = async () => {
    throw new TypeError('fetch failed');
  };
  const answer = await createComfy({ fetch, clock: fastClock() }).waitForReady({ deadlineMs: 2000, intervalMs: 500 });
  assert.equal(answer.ok, false);
  assert.equal(answer.waitedMs, 2000);
  assert.equal(answer.error.code, 'unreachable');
});
