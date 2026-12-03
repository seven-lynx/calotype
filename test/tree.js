// A throwaway project in the OS temp directory. No test reads the real one, opens a port or
// spawns a process: every test that needs a tree builds this one and removes it in `t.after`.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function makeRoot() {
  return mkdtempSync(path.join(tmpdir(), 'calotype-'));
}

/** Write `{'relative/path': text}` under `root`, creating directories as needed. */
export function write(root, files) {
  for (const [relative, text] of Object.entries(files)) {
    const full = path.join(root, ...relative.split('/'));
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text, 'utf8');
  }
  return root;
}

export function read(root, relative) {
  return readFileSync(path.join(root, ...relative.split('/')), 'utf8');
}

export function remove(root) {
  rmSync(root, { recursive: true, force: true });
}

/** A clock whose time moves when something waits, so a two minute deadline costs nothing. */
export function fastClock(stepMs = 0) {
  let at = 0;
  return {
    now: () => at,
    sleep: async (ms) => {
      at += Math.max(0, ms) + stepMs;
    },
    advance: (ms) => {
      at += Math.max(0, ms);
      return at;
    },
  };
}

/** The profile `init` writes, as an object, so a test can vary one key. */
export const PROFILE = {
  name: 'klein-4b-fp8',
  model: 'flux2-klein-4b-fp8.safetensors',
  width: 1024,
  height: 1024,
  steps: 4,
  cfg: 1,
  license: 'apache-2.0',
  expect: { vramGb: 5, secPerImage: null },
  files: [],
};

export const CONFIG = {
  engine: { url: 'http://127.0.0.1:8188', home: '' },
  ollama: { url: 'http://127.0.0.1:11434' },
  defaultProfile: 'klein-4b-fp8',
};

/** A project `doctor` reports clean with no `--live`, apart from what it skipped. */
export const PROJECT = {
  'calotype.json': `${JSON.stringify(CONFIG, null, 2)}\n`,
  'profiles/klein-4b-fp8.json': `${JSON.stringify(PROFILE, null, 2)}\n`,
  'templates/smoke.md': '---\nprofile: klein-4b-fp8\n---\na cup on a desk\n',
  'vars/example.csv': 'surface\noak\n',
};
