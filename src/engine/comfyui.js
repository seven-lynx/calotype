// The engine is an object, not a module-level singleton, so every verb can be driven by a
// fake that answers instantly and fails on demand. Nothing here starts a process, opens a
// port or touches a GPU: each method is one HTTP request on an injected `fetch`.
//
// The endpoints are the ones ComfyUI has documented since 2023 and still ships: `GET
// /system_stats` for VRAM and version, `POST /prompt` for a graph, `GET /history/<id>` for its
// result, and `POST /free` to eject the model from VRAM. `/ws` progress lands in S3, with the
// same injected seam.

import { realClock } from '../clock.js';
import { EnvironmentError } from '../errors.js';

/**
 * A failure with enough shape for a caller to decide: `code` is the reason, not a message. It is
 * an environment error, so an engine that is down reaches the shell as exit 2 without `main`
 * having to know the engine's name.
 */
export class EngineError extends EnvironmentError {
  constructor(message, { code = 'error', status = 0, body = '' } = {}) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    this.status = status;
    this.body = body;
  }
}

function bytes(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * `/system_stats` into the four numbers this tool asks about. The first device is the card a
 * render uses: on a two-GPU box ComfyUI schedules on the one it lists first, so the first is
 * the one a VRAM warning has to be about.
 */
export function normalizeStats(raw) {
  const devices = Array.isArray(raw?.devices) ? raw.devices : [];
  const first = devices[0] ?? {};
  return {
    version: String(raw?.system?.comfyui_version ?? ''),
    devices: devices.map((device) => ({
      name: String(device.name ?? ''),
      type: String(device.type ?? ''),
      vramTotal: bytes(device.vram_total),
      vramFree: bytes(device.vram_free),
    })),
    vramTotal: bytes(first.vram_total),
    vramFree: bytes(first.vram_free),
  };
}

/**
 * The reason a prompt did not render, or null when there is nothing to report. ComfyUI puts the
 * cause in an `execution_error` message; the status alone says only that something went wrong, so
 * the fallback names the status rather than inventing a cause.
 */
function historyError(status, message) {
  if (message !== null && message !== undefined) {
    return {
      type: String(message.exception_type ?? 'error'),
      message: String(message.exception_message ?? 'no exception message'),
      nodeId: String(message.node_id ?? ''),
      nodeType: String(message.node_type ?? ''),
    };
  }
  if (status.status_str === 'error') {
    return { type: 'error', message: 'the engine reported an error without a message', nodeId: '', nodeType: '' };
  }
  return null;
}

/**
 * `/history/<id>` into the one word a caller branches on. `status.completed` is the only thing
 * the engine sets when a render finished, so everything else has to be read: a prompt that threw
 * carries `status_str: error` and an `execution_interrupted` message, and a paused render reports
 * the same `status_str`, which is why the message list decides and not the string.
 *
 * An entry that exists but has produced nothing and failed at nothing is `pending`: the idle
 * case between the prompt being queued and the first node finishing. `null` is reserved for the
 * engine having no entry at all, which `history()` reports.
 */
export function normalizeHistory(entry) {
  if (entry === null || entry === undefined) return null;
  const status = entry.status ?? {};
  const messages = Array.isArray(status.messages) ? status.messages : [];
  const detail = (type) => messages.find((pair) => Array.isArray(pair) && pair[0] === type)?.[1] ?? null;
  const outputs = entry.outputs ?? {};

  if (status.completed === true) return { state: 'done', outputs, error: null, raw: entry };
  if (detail('execution_interrupted') !== null) return { state: 'cancelled', outputs, error: null, raw: entry };
  const error = historyError(status, detail('execution_error'));
  if (error !== null) return { state: 'failed', outputs, error, raw: entry };
  if (Object.keys(outputs).length > 0) return { state: 'done', outputs, error: null, raw: entry };
  return { state: 'pending', outputs, error: null, raw: entry };
}

export function createComfy({
  baseUrl = 'http://127.0.0.1:8188',
  fetch = globalThis.fetch,
  clock = realClock(),
  timeoutMs = 8000,
} = {}) {
  const base = String(baseUrl).replace(/\/+$/, '');

  async function call(pathname, { method = 'GET', body } = {}) {
    const url = `${base}${pathname}`;
    const hasBody = body !== undefined;
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: hasBody ? { 'content-type': 'application/json' } : undefined,
        body: hasBody ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const code = error?.name === 'TimeoutError' ? 'timeout' : 'unreachable';
      const why = code === 'timeout' ? `no answer within ${timeoutMs} ms` : error.message;
      throw new EngineError(`engine unreachable at ${url}: ${why}`, { code });
    }
    const text = await response.text();
    if (!response.ok) {
      throw new EngineError(`engine answered ${response.status} at ${pathname}`, {
        code: 'status',
        status: response.status,
        body: text.slice(0, 200),
      });
    }
    if (text === '') return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new EngineError(`engine answered ${pathname} with something that is not JSON`, {
        code: 'body',
        body: text.slice(0, 200),
      });
    }
  }

  return {
    baseUrl: base,

    async stats() {
      return normalizeStats(await call('/system_stats'));
    },

    /** Every node type this installation has. `doctor` uses it to name a missing custom node. */
    async objectInfo() {
      return call('/object_info');
    },

    /** Submit a graph in API format. Returns the id the history is keyed by. */
    async submit(prompt, clientId = '') {
      const answer = await call('/prompt', { method: 'POST', body: { prompt, client_id: clientId } });
      const promptId = answer?.prompt_id ?? '';
      if (promptId === '') {
        throw new EngineError('engine accepted the graph but returned no prompt_id', {
          code: 'graph',
          body: JSON.stringify(answer ?? null).slice(0, 200),
        });
      }
      return { promptId, number: Number(answer?.number ?? 0) };
    },

    /**
     * One prompt's history entry, folded to `{ state, outputs, error, raw }`, or null while the
     * engine has no entry for it at all: a queued prompt is not in `/history` yet, so `null` is
     * "ask again" and `state: pending` is "it exists, nothing has happened".
     */
    async history(promptId) {
      const answer = await call(`/history/${encodeURIComponent(promptId)}`);
      if (answer === null) return null;
      const entry = answer[promptId] ?? (answer.outputs !== undefined || answer.status !== undefined ? answer : undefined);
      return entry === undefined ? null : normalizeHistory(entry);
    },

    /**
     * Eject: unload every model and drop the cached outputs of the last graph. Both flags are
     * sent because `unload_models` alone leaves the cached latents holding VRAM. The route
     * sets a flag for the worker to act on, so a 200 is a request rather than proof: the
     * caller re-reads `/system_stats` to show that the memory actually came back.
     */
    async free() {
      await call('/free', { method: 'POST', body: { unload_models: true, free_memory: true } });
      return true;
    },

    /**
     * Poll until the engine answers, or the deadline passes. A cold ComfyUI on a portable
     * install has taken minutes to bind its port, so the deadline is the caller's to set and
     * the wait is reported rather than hidden.
     */
    async waitForReady({ deadlineMs = 120000, intervalMs = 500 } = {}) {
      const started = clock.now();
      let last = null;
      for (;;) {
        try {
          const stats = await this.stats();
          return { ok: true, waitedMs: clock.now() - started, stats, error: null };
        } catch (error) {
          last = error;
        }
        const waited = clock.now() - started;
        if (waited >= deadlineMs) return { ok: false, waitedMs: waited, stats: null, error: last };
        await clock.sleep(Math.min(intervalMs, deadlineMs - waited));
      }
    },
  };
}
