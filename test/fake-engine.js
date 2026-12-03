// An engine that answers from a script instead of a GPU, so no suite depends on what happens
// to be installed on the machine. `failCount` is how many calls fail before the engine starts
// answering: `Infinity` is a machine where ComfyUI was never started.

import { EngineError } from '../src/engine/comfyui.js';

export const STATS = {
  version: '0.3.60',
  devices: [{ name: 'cuda:0', type: 'cuda', vramTotal: 8589934592, vramFree: 7516192768 }],
  vramTotal: 8589934592,
  vramFree: 7516192768,
};

export function fakeEngine({ stats = STATS, fail = null, failCount = 0, baseUrl = 'http://127.0.0.1:8188' } = {}) {
  const calls = { stats: 0, free: 0, submit: 0, history: 0, objectInfo: 0 };
  let left = failCount;
  return {
    baseUrl,
    calls,
    async stats() {
      calls.stats += 1;
      if (fail !== null && left > 0) {
        left -= 1;
        throw fail;
      }
      return stats;
    },
    async free() {
      calls.free += 1;
      return true;
    },
    async submit(prompt, clientId = '') {
      calls.submit += 1;
      return { promptId: `prompt-${calls.submit}`, number: calls.submit };
    },
    async history() {
      calls.history += 1;
      return null;
    },
    async objectInfo() {
      calls.objectInfo += 1;
      return {};
    },
  };
}

/** The engine that is not there: what `doctor --live` meets on a machine with no ComfyUI. */
export function downEngine(baseUrl = 'http://127.0.0.1:8188') {
  return fakeEngine({
    baseUrl,
    fail: new EngineError(`engine unreachable at ${baseUrl}/system_stats: fetch failed`, { code: 'unreachable' }),
    failCount: Infinity,
  });
}
