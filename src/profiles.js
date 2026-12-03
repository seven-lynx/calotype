// A profile is everything a render needs except the prompt: which weight files, what size,
// how many steps, what that model expects of the card, and what its licence allows. Keeping
// the licence in the profile is deliberate. The three models worth running in 2026 have three
// different answers to "may I sell this", and an answer that lives in a markdown file nobody
// opens before a run is not an answer.
//
// The hash is what makes a seed reproducible: change a step count and the seed changes with
// it, which is the honest behaviour, because a different step count is a different graph. Change
// a comment and nothing moves, which is the other half of the same contract.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { PlanError } from './errors.js';
import { profilesDir } from './paths.js';

/**
 * Keys without which a profile cannot describe a render. `name` is not one of them: a profile is
 * named by its file, and a name inside the file can only disagree with it.
 */
export const REQUIRED = ['model', 'width', 'height', 'steps', 'license'];

/**
 * The keys a seed may depend on: what the graph reads, in the order it reads them, and nothing
 * a human wrote. `note`, `description`, `expect`, `files`, `name` and `license` are all outside
 * it - editing a comment must not re-render an edition that a resume would otherwise keep.
 */
export const RENDER_KEYS = [
  'model',
  'textEncoder',
  'vae',
  'width',
  'height',
  'steps',
  'cfg',
  'sampler',
  'scheduler',
  'loras',
  'seedPolicy',
];

/** The preimage's version tag. Changing what is hashed is a new version, not a silent reseed. */
export const SEED_VERSION = 'seed:v1';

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

/**
 * The part of a profile a render reads, in `RENDER_KEYS` order, with the absent keys left out.
 * Omitted rather than nulled: a profile that says nothing about `loras` and one that says
 * `loras: []` are two different graphs, but not saying anything and not saying anything twice
 * has to hash the same, or every default added to `init` would reseed every existing project.
 */
export function renderSubset(profile) {
  const subset = {};
  for (const key of RENDER_KEYS) {
    if (profile[key] !== undefined) subset[key] = profile[key];
  }
  return subset;
}

/** What is hashed: the version, then the subset with its keys sorted. */
export function seedPreimage(profile) {
  return `${SEED_VERSION}|${canonical(renderSubset(profile))}`;
}

/** The profile hash a seed is derived from. Stable across key order, across a re-read, and across prose. */
export function hashProfile(profile) {
  return createHash('sha256').update(seedPreimage(profile)).digest('hex');
}

export function licenseOf(profile) {
  return LICENSES[profile.license] ?? { ok: false, commercial: false, note: 'unknown licence' };
}

/**
 * The profile entries a project holds, sorted by the name each one is known by. Both readers go
 * through this one list, because two ways of turning a name into a file is how a tool comes to
 * print a name it then refuses: `listProfiles` strips `.json` case-insensitively while the loader
 * joined the name it was given, so `Klein.JSON` listed as `Klein` and would not load on a
 * filesystem that cares about case. A name this list does not carry is refused before any path is
 * joined, so a name made of `..` cannot walk out of `profiles/`.
 */
function profileEntries(root) {
  const dir = profilesDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((entry) => entry.toLowerCase().endsWith('.json'))
    .map((entry) => ({ name: entry.slice(0, -'.json'.length), entry }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Profile names in a project, sorted. A project without the directory has none. */
export function listProfiles(root = process.cwd()) {
  return profileEntries(root).map((candidate) => candidate.name);
}

/**
 * Load and validate one profile by name, with the file it came from and its hash. The name is the
 * file's stem: two profiles cannot share one, because a directory cannot hold one file twice, and
 * a run's log is read back by the name it was written under. It is resolved through the listing
 * `listProfiles` reads, so a name that listing printed is a name this opens, on every platform. A
 * file that calls itself something else is a plan error rather than a rename, since both names are
 * then in circulation.
 */
export function loadProfile(root, name) {
  const entry = profileEntries(root).find((candidate) => candidate.name === name);
  if (entry === undefined) {
    const known = listProfiles(root);
    const hint = known.length === 0 ? 'none in this project' : known.join(', ');
    throw new PlanError(`no profile ${JSON.stringify(name)} (have: ${hint})`);
  }
  const file = path.join(profilesDir(root), entry.entry);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new PlanError(`profile ${name} is not JSON: ${error.message}`);
  }
  const profile = validateProfile(parsed);
  if (profile.name !== undefined && profile.name !== name) {
    throw new PlanError(
      `profile ${name}: this file is ${name}.json but it calls itself ${JSON.stringify(profile.name)}` +
        ' - the name is the file\'s, so two profiles cannot share one',
    );
  }
  return { ...profile, name, file, hash: hashProfile(profile) };
}
