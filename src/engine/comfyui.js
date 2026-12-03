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
 *
 * A refused graph carries the engine's own account of it beside the sentence: `reason` is the
 * top-level `error` (`type`, `message`, `details`) and `nodeErrors` is one entry per node that
 * failed validation, in the order the engine listed them. Both are empty when the body was not
 * that shape, which is what makes `body` the answer in that case rather than a guess.
 */
export class EngineError extends EnvironmentError {
  constructor(message, { code = 'error', status = 0, body = '', reason = null, nodeErrors = [] } = {}) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    this.status = status;
    this.body = body;
    this.reason = reason;
    this.nodeErrors = nodeErrors;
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

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The top-level `error` of a refused prompt. A bare string is the sentence and nothing more, which
 * is what some other service in front of ComfyUI answers; an object without a `type` or a
 * `message` is not a reason at all, so the caller falls back to the body tail.
 */
function reasonOf(raw) {
  if (typeof raw === 'string') return raw === '' ? null : { type: '', message: raw, details: '' };
  if (!isObject(raw)) return null;
  const type = String(raw.type ?? '');
  const message = String(raw.message ?? '');
  if (type === '' && message === '') return null;
  return { type, message, details: String(raw.details ?? '') };
}

/**
 * `node_errors` into one entry per node, in the order the engine wrote them, because that order is
 * the order the operator should fix them in. `node_errors` can be an empty map for a failure that
 * belongs to the wrapper rather than to a node, so empty is a real answer and not a parse failure.
 */
function nodeErrorsOf(raw) {
  if (!isObject(raw)) return [];
  return Object.entries(raw).map(([nodeId, entry]) => ({
    nodeId: String(nodeId),
    nodeType: String(entry?.class_type ?? ''),
    errors: (Array.isArray(entry?.errors) ? entry.errors : []).filter(isObject).map((error) => ({
      type: String(error.type ?? ''),
      message: String(error.message ?? ''),
      details: String(error.details ?? ''),
    })),
  }));
}

/**
 * A 400 from `/prompt` says which node it refused and why, in `error` and `node_errors`. That is
 * the one sentence the operator needs, and the status alone never carried it. A body that is not
 * this shape - a proxy's HTML page, an empty body - answers `null`, so the caller keeps the tail
 * rather than inventing a cause.
 */
function refusalOf(text) {
  let answer;
  try {
    answer = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(answer)) return null;
  const reason = reasonOf(answer.error);
  const nodeErrors = nodeErrorsOf(answer.node_errors);
  if (reason === null && nodeErrors.length === 0) return null;
  return { reason, nodeErrors };
}

/**
 * One line: the class and node id of the first refusal, with the count of the ones behind it. The
 * top-level reason is the wrapper's sentence ("Prompt outputs failed validation") and says nothing
 * an operator can act on, so it is only used when the engine named no node.
 */
function refusalSentence({ reason, nodeErrors }) {
  const [first, ...others] = nodeErrors;
  if (first === undefined) {
    const said = reason.message === '' ? reason.type : reason.message;
    return reason.details === '' || reason.details === said ? said : `${said}: ${reason.details}`;
  }
  const where = first.nodeType === '' ? `node ${first.nodeId}` : `${first.nodeType} (node ${first.nodeId})`;
  const cause = first.errors[0];
  const said = cause === undefined || (cause.message === '' && cause.type === '') ? 'failed validation' : cause.message || cause.type;
  const detail = cause === undefined || cause.details === '' || cause.details === said ? '' : `: ${cause.details}`;
  const more = others.length === 0 ? '' : `, and ${others.length} more node${others.length === 1 ? '' : 's'}`;
  return `${where} - ${said}${detail}${more}`;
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
      const refusal = refusalOf(text);
      const why = refusal === null ? '' : `: ${refusalSentence(refusal)}`;
      throw new EngineError(`engine answered ${response.status} at ${pathname}${why}`, {
        code: 'status',
        status: response.status,
        body: text.slice(0, 200),
        reason: refusal?.reason ?? null,
        nodeErrors: refusal?.nodeErrors ?? [],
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

    /**
     * Every node type this installation has, which is how a graph's `class_type` gets checked
     * against what is installed. Nothing calls it yet: `doctor` names a missing weight file, not a
     * missing node, and the check that needs this arrives with the graph builder.
     */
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
