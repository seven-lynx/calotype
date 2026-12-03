// The seed an edition is rendered at: derived, never rolled.
//
// `seed:v1 | template | resolved vars | render subset`, each part named, plus the image index when
// the template asks for more than one image per row. The parts are the ones a render reads: change
// any of them and the pixels change, so the seed has to move with them, or `resume` keeps an image
// the prompt no longer describes. What a human wrote around them stays out - a profile's `note` is
// already dropped by `renderSubset`, and a template's `note:` is dropped here - so editing prose
// edits no seed (D1, and the reason `04-seed` exists at all).
//
// A template contributes its body and its `negative`, and nothing else. `profile:` in the
// frontmatter is a pointer to a file whose render keys are hashed directly: hashing the name would
// reseed an edition when a profile was renamed and not when it was resized, which is exactly
// backwards. `count:` says how many images arrive, not which image this is, so it is not here
// either - raising a count from one to three leaves image zero where it was, which is what makes a
// bigger edition a superset rather than a different one.

import { createHash } from 'node:crypto';

import { PlanError } from './errors.js';
import { SEED_VERSION, canonical, renderSubset } from './profiles.js';

/** The frontmatter keys a template contributes. The rest of it is prose, or a pointer to a file. */
export const TEMPLATE_KEYS = ['negative'];

/**
 * 52 bits of the digest, as a number. Fifty-three is the last bit a JS number holds exactly, and a
 * 64-bit seed is worse than a narrower one twice over: `JSON.stringify` prints it as `1.8e+19`, so
 * the log records a number the engine was never given, and the sidecar cannot be read back into the
 * seed it names. Four and a half thousand trillion values is more room than an edition can use.
 */
export const SEED_BITS = 52;

/** What a template adds to a preimage: its render keys, then the body it fills. */
export function templateSubset(template) {
  const subset = { body: String(template?.body ?? '') };
  for (const key of TEMPLATE_KEYS) {
    if (template?.meta?.[key] !== undefined) subset[key] = template.meta[key];
  }
  return subset;
}

/**
 * The text that gets hashed, with every part named: a body that happens to contain `|vars:` is one
 * prompt, not two parts, and a preimage nobody can read is a preimage nobody can diff.
 *
 * `index` is left out at zero rather than written as `index:0`, the way `renderSubset` leaves an
 * absent key out. The first image of a row is the row's seed, whatever the count is, so a template
 * that gains a `count: 3` re-renders the two images it added and none of the one it had.
 */
export function seedText({ template, row, profile, index = 0 } = {}) {
  if (!Number.isInteger(index) || index < 0) {
    throw new PlanError(`seed index must be a whole number from 0 up; got ${JSON.stringify(index)}`);
  }
  const parts = [
    SEED_VERSION,
    `template:${canonical(templateSubset(template))}`,
    `vars:${canonical(row?.values ?? {})}`,
    `profile:${canonical(renderSubset(profile ?? {}))}`,
  ];
  if (index !== 0) parts.push(`index:${index}`);
  return parts.join('|');
}

/**
 * The seed for one image of one row: the integer the engine takes, and the number the log records.
 * Derived from `seedText`, so the same four parts give the same number on any machine, in any
 * process, and after any refactor that does not change what is hashed.
 */
export function seed(input = {}) {
  const digest = createHash('sha256').update(seedText(input)).digest('hex');
  return parseInt(digest.slice(0, SEED_BITS / 4), 16);
}
