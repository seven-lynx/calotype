// A profile is everything a render needs except the prompt: which weight files, what size,
// how many steps, what that model expects of the card, and what its licence allows. Keeping
// the licence in the profile is deliberate. The three models worth running in 2026 have three
// different answers to "may I sell this", and an answer that lives in a markdown file nobody
// opens before a run is not an answer.
//
// The hash is what makes a seed reproducible: change a step count and the seed changes with
// it, which is the honest behaviour, because a different step count is a different graph.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { PlanError } from './errors.js';
import { profilesDir } from './paths.js';

/** Keys without which a profile cannot describe a render. */
export const REQUIRED = ['name', 'model', 'width', 'height', 'steps', 'license'];

/**
 * What each licence permits, in the words `doctor` prints. `ok: false` is not a warning: a
 * non-commercial profile is a plan error, and the tool says so before an image exists.
 */
export const LICENSES = {
  'apache-2.0': { ok: true, commercial: true, note: 'unrestricted commercial use' },
  'openrail++-m': { ok: true, commercial: true, note: 'commercial use with this licence use restrictions' },
  'kommunity-1.0': {
    ok: true,
    commercial: 'conditional',
    note: 'commercial only under 5M USD gross annual revenue, with content filters and attribution',
  },
  'non-commercial': { ok: false, commercial: false, note: 'not licensed for commercial output' },
};

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

/**
 * Throw a named error rather than returning a list: a profile that cannot describe a render
 * stops the verb that loaded it, and the message says which key is missing.
 */
export function validateProfile(profile) {
  if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) {
    throw new PlanError('profile: must hold a JSON object');
  }
  for (const key of REQUIRED) {
    const value = profile[key];
    const missing = value === undefined || value === null || value === '';
    if (missing) throw new PlanError(`profile ${profile.name ?? '(unnamed)'}: needs ${key}`);
  }
  for (const key of ['width', 'height', 'steps']) {
    if (!isPositiveInteger(profile[key])) {
      throw new PlanError(`profile ${profile.name}: ${key} must be a positive whole number`);
    }
  }
  if (profile.cfg !== undefined && typeof profile.cfg !== 'number') {
    throw new PlanError(`profile ${profile.name}: cfg must be a number`);
  }
  if (!(profile.license in LICENSES)) {
    throw new PlanError(`profile ${profile.name}: unknown licence ${JSON.stringify(profile.license)}`);
  }
  if (profile.expect !== undefined && typeof profile.expect !== 'object') {
    throw new PlanError(`profile ${profile.name}: expect must be an object`);
  }
  return profile;
}

/** JSON with its keys sorted, so two objects that mean the same thing hash the same. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const pairs = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`);
    return `{${pairs.join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The profile hash a seed is derived from. Stable across key order and across a re-read. */
export function hashProfile(profile) {
  return createHash('sha256').update(canonical(profile)).digest('hex');
}

export function licenseOf(profile) {
  return LICENSES[profile.license] ?? { ok: false, commercial: false, note: 'unknown licence' };
}

/** Profile names in a project, sorted. A project without the directory has none. */
export function listProfiles(root = process.cwd()) {
  const dir = profilesDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((entry) => entry.toLowerCase().endsWith('.json'))
    .map((entry) => entry.slice(0, -'.json'.length))
    .sort();
}

/** Load and validate one profile by name, with the file it came from and its hash. */
export function loadProfile(root, name) {
  const file = path.join(profilesDir(root), `${name}.json`);
  if (!existsSync(file)) {
    const known = listProfiles(root);
    const hint = known.length === 0 ? 'none in this project' : known.join(', ');
    throw new PlanError(`no profile ${JSON.stringify(name)} (have: ${hint})`);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new PlanError(`profile ${name} is not JSON: ${error.message}`);
  }
  const profile = validateProfile(parsed);
  return { ...profile, name: profile.name ?? name, file, hash: hashProfile(profile) };
}
