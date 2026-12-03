// The name of one image, decided once, before the render.
//
// `NNNN__slug__sSS`: the step ordinal, the row's slug, the seed. The ordinal makes a directory sort
// in the order the edition was rendered; the slug lets a person reading `ls` know what an image is
// without opening the sidecar beside it; the seed keeps two images of one row apart. The separator
// is two underscores because the slug never contains one - a slug is lowercase letters, digits and
// single hyphens - so the three parts can be split back out with a regex and no quoting.
//
// Everything Windows refuses is refused here rather than during a render: the reserved device names
// (`CON`, `NUL`, `COM1`), a trailing dot or space, the characters `<>:"/\|?*` and the control
// characters, and a name longer than 60. The last one is a budget, not a limit: a 90-character
// prompt is cut down to fit, because the parts that keep two files apart are the ordinal and the
// seed, and losing a few words off the end of a slug costs an edition nothing. The stem is what is
// measured: `paths.js` appends `.png` or `.json` to it, so a 60-character stem is a 64-character
// file, which is inside what a run's `images/` can spend.

import { PlanError } from './errors.js';

/**
 * The characters a stem may spend. Windows still refuses a path over 260 characters unless long
 * paths are opted into, and `runs/<stamp>/images/` has already spent some of it before the name
 * starts.
 */
export const MAX_NAME = 60;

/**
 * Names Windows reserves in every directory, extension or not: `con.png` is the console. The
 * ordinal in front of a slug is what keeps a row called `CON` legal, but the list is here so a name
 * built anywhere else can be judged against it too.
 */
export const RESERVED = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`),
]);

/** What `imageName` builds, as a shape: four or more digits, a slug, `s` and the seed. */
export const NAME_PATTERN = /^\d{4,}__[a-z0-9]+(?:-[a-z0-9]+)*__s\d+$/;

/** Illegal on Windows, whatever the name is for. A forward slash is not a path separator here. */
const ILLEGAL = /[<>:"/\\|?*\u0000-\u001f]/;

/**
 * The slug of a row with no letters or digits left: `..`, an emoji and a row of punctuation all land
 * here, because a name with a hole where the slug goes reads as a bug in the tool.
 */
const FALLBACK = 'image';

/**
 * A row's name as a slug: lowercase ASCII letters and digits, single hyphens between them. Accents
 * are decomposed and their marks dropped, so `cafe` keeps its `e` with an accent on it; anything
 * else that is not a letter or a digit becomes one hyphen, so `a/b`, `a  b` and `a<>b` are `a-b`.
 */
export function slugOf(text) {
  const folded = String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return folded === '' ? FALLBACK : folded;
}

/** The step, as four digits, so `ls` sorts an edition in the order it was rendered. */
function ordinalOf(step) {
  if (!Number.isSafeInteger(step) || step < 1) {
    throw new PlanError(`an image name needs a step of 1 or more; got ${JSON.stringify(step)}`);
  }
  // Past 9999 there is no room left at four digits, and an edition that big still has to name its
  // files: the ordinal widens rather than wrapping, and the slug gives up the characters it took.
  return String(step).padStart(4, '0');
}

/** The seed, as the number it is. Validated here so a name can never be built out of a string. */
function seedOf(seed) {
  if (!Number.isSafeInteger(seed) || seed < 0) {
    throw new PlanError(`an image name needs a seed of 0 or more; got ${JSON.stringify(seed)}`);
  }
  return String(seed);
}

/**
 * The slug, cut to the characters left over, with no hyphen left dangling at the cut: `-__s42` at
 * the end of a name looks like a slug that failed, and a trailing hyphen is a separator with
 * nothing after it.
 */
function cut(slug, budget) {
  if (slug.length <= budget) return slug;
  const head = slug.slice(0, budget).replace(/-+$/, '');
  return head === '' ? FALLBACK.slice(0, budget) : head;
}

/**
 * The part of a basename Windows compares against its device list: everything before the first dot,
 * lowercased, without trailing dots or spaces. `CON.txt` is the console; `con ` is the console.
 */
function deviceName(name) {
  return name
    .replace(/[. ]+$/, '')
    .split('.')[0]
    .toLowerCase();
}

/**
 * Whether a name can be written on Windows. It judges a stem, not a path and not a file: the
 * extension is added by `paths.js`, and the budget is the stem's. `imageName` checks its own output
 * with this, so a slug that produced something unnameable is a bug that stops the run rather than a
 * file that fails to open three images later.
 */
export function isLegal(name) {
  if (typeof name !== 'string' || name === '') return false;
  if (name.length > MAX_NAME) return false;
  if (ILLEGAL.test(name)) return false;
  if (/[. ]$/.test(name)) return false;
  if (name === '.' || name === '..') return false;
  return !RESERVED.has(deviceName(name));
}

/**
 * The stem of one image's file: `0001__a-matte-black-coffee-tumbler__s665593907688707`. The row
 * contributes its `name`, the first column of the grid, which is also what a refusal in a run points
 * at. The step and the seed are validated, so a name cannot carry a character that has no business
 * in a file - which is the point of building it here, once, instead of at the moment a render needs
 * somewhere to put its bytes.
 */
export function imageName({ step, row, seed } = {}) {
  const ordinal = ordinalOf(step);
  const tail = `__s${seedOf(seed)}`;
  const budget = MAX_NAME - ordinal.length - 2 - tail.length;
  if (budget < 1) {
    throw new PlanError(
      `step ${step} and seed ${seed} leave no room for a slug inside ${MAX_NAME} characters`,
    );
  }
  const stem = `${ordinal}__${cut(slugOf(row?.name), budget)}${tail}`;
  // Not a plan error: the operator wrote nothing that could cause this, so it is a bug in here and
  // `main` exits 1 on it rather than blaming the project.
  if (!isLegal(stem)) {
    throw new Error(`naming built ${JSON.stringify(stem)}, which is not a legal file name`);
  }
  return stem;
}
