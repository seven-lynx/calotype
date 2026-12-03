// The sidecar is the second and last place this tool speaks HTTP, so the base-url trim, the
// deadline and the refusal live here once instead of in `doctor` and again in the first verb that
// needs a chat call. Nothing here starts a process or opens a port: each method is one request on
// the injected `fetch`, which is what lets the suite answer a model that is not installed.
//
// `version` is the probe `doctor` already made, and `chat` is the call prompt expansion and review
// will make. Two endpoints, both documented since 2023: `GET /api/version` and `POST /api/chat`
// with `stream: false`, because a streamed answer is a progress bar this tool has no verb for yet.

import { EnvironmentError } from './errors.js';

/**
 * A failure with enough shape for a caller to decide: `code` is the reason, not a message
 * (`unreachable`, `timeout`, `status`, `body`). It is an environment error, so a sidecar that is
 * down reaches the shell as exit 2 without `main` having to know the sidecar's name - and a model
 * that answered 500 is the machine's answer, not the operator's project.
 */
export class OllamaError extends EnvironmentError {
  constructor(message, { code = 'error', status = 0, body = '' } = {}) {
    super(message);
    this.name = 'OllamaError';
    this.code = code;
    this.status = status;
    this.body = body;
  }
}

/**
 * The deadline is the caller's to set, because the two calls are not the same size: `doctor` wants
 * a probe that cannot stall a check, and a generation on this card takes as long as it takes. The
 * default is the slow one, since a client built for a prompt and left at a probe's timeout would
 * fail every honest answer after 1.5 s.
 */
export function createOllama({
  baseUrl = 'http://127.0.0.1:11434',
  fetch = globalThis.fetch,
  timeoutMs = 120000,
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
      throw new OllamaError(`ollama unreachable at ${url}: ${why}`, { code });
    }
    const text = await response.text();
    if (!response.ok) {
      // The body is kept because Ollama's refusal is a one-line JSON message ("model not found"),
      // and that sentence is the only thing an operator can act on.
      throw new OllamaError(`ollama answered ${response.status} at ${pathname}`, {
        code: 'status',
        status: response.status,
        body: text.slice(0, 200),
      });
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new OllamaError(`ollama answered ${pathname} with something that is not JSON`, {
        code: 'body',
        body: text.slice(0, 200),
      });
    }
  }

  return {
    baseUrl: base,

    /**
     * The version, or the sentence `doctor` printed before this module existed. `unknown version`
     * is a real answer rather than a refusal: a sidecar that answered something has to be shown as
     * present, and the old probe said the same thing.
     */
    async version() {
      const answer = await call('/api/version');
      return String(answer?.version ?? 'unknown version');
    },

    /**
     * One turn, in Ollama's own field names, because a translation layer here would be a second
     * vocabulary for `messages`, `format` and `options` that 02 and 03 then have to learn.
     * `format` and `options` are only sent when the caller set them: a temperature nobody asked
     * for is a decision the model's author already made.
     */
    async chat({ model, messages, format = '', options = {} } = {}) {
      const body = { model, messages, stream: false };
      if (format !== '') body.format = format;
      if (isSet(options)) body.options = options;
      const answer = await call('/api/chat', { method: 'POST', body });
      const text = String(answer?.message?.content ?? '');
      if (text === '') {
        // An empty sentence would render as an empty prompt grid row, so it is refused here where
        // the sidecar is still on screen rather than three verbs later.
        throw new OllamaError('ollama answered /api/chat with no message content', {
          code: 'body',
          body: JSON.stringify(answer ?? null).slice(0, 200),
        });
      }
      return text;
    },
  };
}

function isSet(value) {
  return value !== null && typeof value === 'object' && Object.keys(value).length > 0;
}
