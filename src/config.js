// `calotype.json` is the project file: where the engine answers, where ComfyUI is installed,
// where Ollama answers, which of its models writes the longer sentence and which one reads a rendered
// image back, and which profile a bare `run` uses. It is committed, so a teammate on the same box gets the same result, and the defaults
// live here rather than in a verb, so `doctor` and a later `run` read one object instead of two sets
// of fallbacks.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { PlanError } from './errors.js';
import { CONFIG_FILE, configPath } from './paths.js';

export const DEFAULTS = {
  engine: { url: 'http://127.0.0.1:8188', home: '' },
  ollama: { url: 'http://127.0.0.1:11434', textModel: 'qwen3:8b', visionModel: 'qwen3-vl:8b' },
  defaultProfile: 'klein-4b-fp8',
};

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** One level deep, which is as deep as this file goes: `engine.url` overrides `engine.url`. */
export function mergeConfig(base, given) {
  const merged = { ...base };
  for (const [key, value] of Object.entries(isPlainObject(given) ? given : {})) {
    merged[key] = isPlainObject(value) && isPlainObject(base[key]) ? { ...base[key], ...value } : value;
  }
  return merged;
}

/**
 * The config, defaults filled in, plus `file` and `found`. A missing file is not an error: a
 * project still works from the defaults, and `doctor` is the verb that says so out loud.
 */
export function readConfig(root = process.cwd()) {
  const file = configPath(root);
  if (!existsSync(file)) return { ...mergeConfig(DEFAULTS, {}), file, found: false };
  const text = readFileSync(file, 'utf8');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new PlanError(`${CONFIG_FILE} is not JSON: ${error.message}`);
  }
  if (!isPlainObject(parsed)) throw new PlanError(`${CONFIG_FILE} must hold a JSON object`);
  return { ...mergeConfig(DEFAULTS, parsed), file, found: true };
}

/** Write the config back, without the two fields that describe the read rather than the file. */
export function writeConfig(root, config) {
  const { file, found, ...rest } = config;
  const target = configPath(root);
  writeFileSync(target, `${JSON.stringify(rest, null, 2)}\n`, 'utf8');
  return target;
}
