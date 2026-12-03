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

/** A body the engine refused with, so the test writes the JSON and not an escaped string. */
function refused(body, status = 400) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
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

// A 400 is a validation report, not a failed render: the fix is in the graph, and the sentence
// has to name the node it blames, or the operator is back to reading JSON by eye.
test('a refused graph names the class and the node id the engine blamed', async () => {
  const { fetch } = responder({
    '/prompt': refused({
      error: {
        type: 'prompt_outputs_failed_validation',
        message: 'Prompt outputs failed validation',
        details: '',
        extra_info: {},
      },
      node_errors: {
        6: {
          errors: [
            {
              type: 'required_input_missing',
              message: 'Required input is missing',
              details: 'guidance',
              extra_info: { input_name: 'guidance' },
            },
          ],
          dependent_outputs: ['9'],
          class_type: 'FluxGuidance',
        },
      },
    }),
  });
  await assert.rejects(() => createComfy({ fetch }).submit({}), (error) => {
    assert.equal(error.code, 'status');
    assert.equal(error.status, 400);
    assert.match(error.message, /FluxGuidance \(node 6\) - Required input is missing: guidance/);
    assert.deepEqual(error.reason, {
      type: 'prompt_outputs_failed_validation',
      message: 'Prompt outputs failed validation',
      details: '',
    });
    assert.deepEqual(error.nodeErrors, [
      {
        nodeId: '6',
        nodeType: 'FluxGuidance',
        errors: [{ type: 'required_input_missing', message: 'Required input is missing', details: 'guidance' }],
      },
    ]);
    return true;
  });
});

test('every node the engine refused is kept, not just the one in the sentence', async () => {
  const { fetch } = responder({
    '/prompt': refused({
      error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation' },
      node_errors: {
        3: {
          errors: [
            { type: 'value_not_in_list', message: 'Value not in list', details: 'ckpt_name: flux.sft not in []' },
            { type: 'required_input_missing', message: 'Required input is missing', details: 'model' },
          ],
          class_type: 'CheckpointLoaderSimple',
        },
        7: { errors: [{ type: 'invalid_prompt', message: 'FluxGuidance is not registered' }] },
      },
    }),
  });
  await assert.rejects(() => createComfy({ fetch }).submit({}), (error) => {
    assert.equal(error.nodeErrors.length, 2);
    assert.equal(error.nodeErrors[0].errors.length, 2);
    assert.equal(error.nodeErrors[1].nodeId, '7');
    assert.equal(error.nodeErrors[1].nodeType, '');
    assert.match(error.message, /CheckpointLoaderSimple \(node 3\) - Value not in list: ckpt_name/);
    assert.match(error.message, /, and 1 more node$/);
    return true;
  });
});

test('a refusal that blames no node still says what the engine said', async () => {
  const { fetch } = responder({
    '/prompt': refused({
      error: {
        type: 'prompt_outputs_failed_validation',
        message: 'Prompt outputs failed validation',
        details: 'no output nodes',
      },
      node_errors: {},
    }),
  });
  await assert.rejects(() => createComfy({ fetch }).submit({}), (error) => {
    assert.deepEqual(error.nodeErrors, []);
    assert.match(error.message, /engine answered 400 at \/prompt: Prompt outputs failed validation: no output nodes$/);
    return true;
  });
});

test('an error that is a bare string is the sentence, because it is all the engine said', async () => {
  const { fetch } = responder({ '/prompt': refused({ error: 'bad node' }) });
  await assert.rejects(() => createComfy({ fetch }).submit({}), (error) => {
    assert.match(error.message, /engine answered 400 at \/prompt: bad node$/);
    assert.deepEqual(error.reason, { type: '', message: 'bad node', details: '' });
    return true;
  });
});

test('a 400 that is not that shape keeps the body tail and invents no cause', async () => {
  const { fetch } = responder({ '/prompt': refused('<html>502 Bad Gateway</html>') });
  await assert.rejects(() => createComfy({ fetch }).submit({}), (error) => {
    assert.equal(error.message, 'engine answered 400 at /prompt');
    assert.match(error.body, /502/);
    assert.equal(error.reason, null);
    assert.deepEqual(error.nodeErrors, []);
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

test('a finished prompt is done, with the outputs it produced', async () => {
  const { fetch } = responder({
    '/history/abc': {
      abc: {
        outputs: { 9: { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } },
        status: { status_str: 'success', completed: true, messages: [] },
      },
    },
  });
  const entry = await createComfy({ fetch }).history('abc');
  assert.equal(entry.state, 'done');
  assert.deepEqual(entry.outputs, { 9: { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } });
  assert.equal(entry.error, null);
});

test('an errored prompt is failed with its exception message, not done with no images', async () => {
  const { fetch } = responder({
    '/history/abc': {
      abc: {
        outputs: {},
        status: {
          status_str: 'error',
          completed: false,
          messages: [
            ['execution_start', { prompt_id: 'abc' }],
            [
              'execution_error',
              {
                prompt_id: 'abc',
                node_id: '6',
                node_type: 'FluxGuidance',
                exception_type: 'torch.OutOfMemoryError',
                exception_message: 'CUDA out of memory',
              },
            ],
          ],
        },
      },
    },
  });
  const entry = await createComfy({ fetch }).history('abc');
  assert.equal(entry.state, 'failed');
  assert.equal(entry.error.type, 'torch.OutOfMemoryError');
  assert.equal(entry.error.message, 'CUDA out of memory');
  assert.equal(entry.error.nodeId, '6');
  assert.equal(entry.error.nodeType, 'FluxGuidance');
});

test('an interrupted prompt is cancelled, because a pause is not a failed render', async () => {
  const { fetch } = responder({
    '/history/abc': {
      abc: {
        outputs: {},
        status: {
          status_str: 'error',
          completed: false,
          messages: [['execution_interrupted', { prompt_id: 'abc', node_id: '3', node_type: 'KSampler', executed: [] }]],
        },
      },
    },
  });
  const entry = await createComfy({ fetch }).history('abc');
  assert.equal(entry.state, 'cancelled');
  assert.equal(entry.error, null);
});

test('an entry with no outputs and no error is pending', async () => {
  const { fetch } = responder({
    '/history/abc': { abc: { outputs: {}, status: { status_str: 'success', completed: false, messages: [] } } },
  });
  const entry = await createComfy({ fetch }).history('abc');
  assert.deepEqual({ state: entry.state, outputs: entry.outputs, error: entry.error }, { state: 'pending', outputs: {}, error: null });
});

test('a failed status with no message still says failed, and says why it cannot say more', async () => {
  const { fetch } = responder({
    '/history/abc': { abc: { outputs: {}, status: { status_str: 'error', completed: false, messages: [] } } },
  });
  const entry = await createComfy({ fetch }).history('abc');
  assert.equal(entry.state, 'failed');
  assert.match(entry.error.message, /without a message/);
});

test('history keeps the raw entry beside the state it was folded to', async () => {
  const raw = {
    prompt: [3, 'abc', {}, {}, ['9']],
    outputs: { 9: {} },
    status: { status_str: 'success', completed: true, messages: [] },
    meta: { 3: {} },
  };
  const { fetch } = responder({ '/history/abc': { abc: raw } });
  const entry = await createComfy({ fetch }).history('abc');
  assert.deepEqual(Object.keys(entry).sort(), ['error', 'outputs', 'raw', 'state']);
  assert.deepEqual(entry.raw, raw);
});

test('history answers null while the engine has no entry for the prompt', async () => {
  const { fetch } = responder({ '/history/later': {} });
  assert.equal(await createComfy({ fetch }).history('later'), null);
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
