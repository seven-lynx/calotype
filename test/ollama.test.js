// The sidecar client is the second and last place calotype speaks HTTP, so this is the second
// suite that asserts on a request body. Every answer below is a `Response` this file builds: no
// port, no server, no Ollama, and nothing that takes longer than a millisecond.

import assert from 'node:assert/strict';
import test from 'node:test';

import { EnvironmentError } from '../src/errors.js';
import { createOllama, OllamaError } from '../src/ollama.js';

const BASE = 'http://127.0.0.1:11434';
const MESSAGES = [{ role: 'user', content: 'a fox in the snow' }];

function responder(routes) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), method: init.method ?? 'GET', body });
    const pathname = new URL(String(url)).pathname;
    const route = routes[pathname];
    if (route === undefined) return new Response('no route', { status: 404 });
    return route instanceof Response
      ? route
      : new Response(JSON.stringify(route), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetch, calls };
}

/** `AbortSignal.timeout` surfaces as a `DOMException` named `TimeoutError`, and so does this. */
function timedOut(message = 'The operation was aborted due to timeout') {
  return async () => {
    throw Object.assign(new Error(message), { name: 'TimeoutError' });
  };
}

test('version reads /api/version on the default url, which is where the desktop app listens', async () => {
  const { fetch, calls } = responder({ '/api/version': { version: '0.40.13' } });
  const ollama = createOllama({ fetch });
  assert.equal(ollama.baseUrl, BASE);
  assert.equal(await ollama.version(), '0.40.13');
  assert.equal(calls[0].url, `${BASE}/api/version`);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].body, undefined);
});

test('a base url with a trailing slash is trimmed once, not doubled at the join', async () => {
  const { fetch, calls } = responder({ '/api/version': { version: '0.40.13' } });
  const ollama = createOllama({ fetch, baseUrl: 'http://127.0.0.1:11434//' });
  assert.equal(ollama.baseUrl, BASE);
  await ollama.version();
  assert.equal(calls[0].url, `${BASE}/api/version`);
});

test('a sidecar that answers without a version is still present, and says so', async () => {
  const { fetch } = responder({ '/api/version': {} });
  assert.equal(await createOllama({ fetch }).version(), 'unknown version');
});

test('chat posts one turn in the fields Ollama names, and returns the sentence', async () => {
  const { fetch, calls } = responder({ '/api/chat': { message: { role: 'assistant', content: 'A red fox.' } } });
  const text = await createOllama({ fetch }).chat({ model: 'qwen3:8b', messages: MESSAGES });
  assert.equal(text, 'A red fox.');
  assert.equal(calls[0].url, `${BASE}/api/chat`);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, { model: 'qwen3:8b', messages: MESSAGES, stream: false });
});

test('format and options are sent only when the caller set them', async () => {
  const { fetch, calls } = responder({ '/api/chat': { message: { content: 'ok' } } });
  const ollama = createOllama({ fetch });
  await ollama.chat({ model: 'qwen3:8b', messages: MESSAGES });
  assert.deepEqual(Object.keys(calls[0].body).sort(), ['messages', 'model', 'stream']);
  await ollama.chat({ model: 'qwen3:8b', messages: MESSAGES, format: 'json', options: { temperature: 0 } });
  assert.equal(calls[1].body.format, 'json');
  assert.deepEqual(calls[1].body.options, { temperature: 0 });
});

test('a sidecar that answers 500 is an environment error, so a verb that needs it exits 2', async () => {
  const answer = new Response('{"error":"model \\"qwen3:8b\\" not found"}', { status: 500 });
  const { fetch } = responder({ '/api/chat': answer });
  await assert.rejects(
    createOllama({ fetch }).chat({ model: 'qwen3:8b', messages: MESSAGES }),
    (error) =>
      error instanceof EnvironmentError &&
      error instanceof OllamaError &&
      error.code === 'status' &&
      error.status === 500 &&
      /^ollama answered 500 at \/api\/chat$/.test(error.message) &&
      // The sidecar's own sentence is kept, because "model not found" is what an operator can act on.
      /model .* not found/.test(error.body),
  );
});

test('a closed port is unreachable rather than a crash, and names the url it tried', async () => {
  const fetch = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(createOllama({ fetch }).version(), (error) => {
    return (
      error instanceof OllamaError &&
      error instanceof EnvironmentError &&
      error.code === 'unreachable' &&
      error.message === `ollama unreachable at ${BASE}/api/version: fetch failed`
    );
  });
});

test('a deadline that passes is a timeout, and the line carries the deadline', async () => {
  await assert.rejects(createOllama({ fetch: timedOut(), timeoutMs: 250 }).version(), (error) => {
    return error.code === 'timeout' && error.message === `ollama unreachable at ${BASE}/api/version: no answer within 250 ms`;
  });
});

test('an empty answer is refused at the client, not rendered as an empty prompt', async () => {
  const { fetch } = responder({ '/api/chat': { message: { role: 'assistant', content: '' } } });
  await assert.rejects(createOllama({ fetch }).chat({ model: 'qwen3:8b', messages: MESSAGES }), (error) => {
    return error instanceof OllamaError && error.code === 'body' && /no message content/.test(error.message);
  });
});

test('a proxy page instead of JSON is a body failure, and the tail is kept', async () => {
  const { fetch } = responder({ '/api/version': new Response('<html>login</html>', { status: 200 }) });
  await assert.rejects(createOllama({ fetch }).version(), (error) => {
    return error.code === 'body' && /is not JSON/.test(error.message) && /<html>login/.test(error.body);
  });
});
