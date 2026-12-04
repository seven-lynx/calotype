// `init` is the only verb that provisions a project, and it writes exactly the five things a first
// `doctor` can read: the config, one profile, one template, one vars grid, and the graph that
// profile names. The grid matters more than it looks: a single-row CSV is what makes the second
// run a batch instead of a repeat. The graph matters because a profile that names a file nobody
// wrote is a render that fails after `doctor` said the project was fine.
//
// Idempotent: a second run keeps what is there and says so, because `init` is run again by
// everyone who clones. It overwrites only with `--force`, since a profile carries a licence
// choice and a template carries wording that took thought.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { DEFAULTS } from './config.js';
import { GRAPHS_DIR, PROFILES_DIR, TEMPLATES_DIR, VARS_DIR, graphsDir, profilesDir, templatesDir, varsDir } from './paths.js';

/**
 * The graph `init` copies in, read from this package rather than repeated here: the shipped file
 * is the one the suite loads, and two copies of a node chain would drift the first time a node is
 * renamed upstream.
 */
const GRAPH = readFileSync(new URL('../graphs/flux2.json', import.meta.url), 'utf8');

/**
 * The three files a graph reads, named the way docs/install.md lays ComfyUI out. They are kept in
 * one object because `files` is derived from them: a profile whose `files` disagrees with its
 * `model` is a weights check that passes on a machine with no weights.
 *
 * The names are the ones the repositories publish, and a hyphen out of place is the whole defect:
 * `black-forest-labs/FLUX.2-klein-4b-fp8` for the transformer, `Comfy-Org/Flux-2-Klein-4B` under
 * `split_files/text_encoders` for the encoder - bf16, because that repo ships no fp8 build and the
 * only quantized one is fp4, which is Blackwell - and `Comfy-Org/flux2-dev` for the VAE. A name
 * nobody publishes is a `doctor` check that can only fail and a `run` that submits a `unet_name` the
 * engine has never heard of, which is a node error and not a missing file.
 */
const WEIGHTS = {
  model: 'flux-2-klein-4b-fp8.safetensors',
  textEncoder: 'qwen_3_4b.safetensors',
  vae: 'flux2-vae.safetensors',
};

/** Where ComfyUI keeps each of those, relative to `engine.home`. */
const WEIGHT_DIRS = {
  model: 'models/diffusion_models',
  textEncoder: 'models/text_encoders',
  vae: 'models/vae',
};

/** The `files` a profile needs for `doctor` to be able to fail, derived from the names it carries. */
function weightFiles(profile) {
  return Object.entries(WEIGHT_DIRS)
    .map(([key, dir]) => (profile[key] ? `${dir}/${profile[key]}` : ''))
    .filter((relative) => relative !== '');
}

/**
 * Apache-2.0, four steps, fits an 8 GiB card: the default has no licence arithmetic in it. No
 * `name` key: the profile is called `klein-4b-fp8` because that is what the file is called, and a
 * second copy of the name inside the file is a second thing to keep in step. No `scheduler` key
 * either, and that one was a defect: `graphs/flux2.json` declares no scheduler, so `run` printed
 * `warn klein-4b-fp8.scheduler is "simple" ... declares no scheduler` on every image of every run
 * of a project nobody had edited. A profile `init` writes should be one its own graph can honour.
 */
const PROFILE = {
  note: 'FLUX.2 klein 4B, Apache-2.0: unrestricted commercial use. Set files to the names your ComfyUI installation has.',
  graph: 'flux2',
  ...WEIGHTS,
  width: 1024,
  height: 1024,
  steps: 4,
  cfg: 1,
  sampler: 'euler',
  license: 'apache-2.0',
  expect: { vramGb: 5, secPerImage: null },
  files: weightFiles(WEIGHTS),
};

const TEMPLATE = `---
profile: klein-4b-fp8
count: 1
negative: text, watermark, logo, extra fingers
---
{{product}} on {{surface}}, soft window light, 35mm film, no text overlays
`;

const VARS = `product,surface
a matte black coffee tumbler,a weathered oak desk
a cream knit sweater,raw linen
`;

const CONFIG = () => ({
  ...DEFAULTS,
  engine: { ...DEFAULTS.engine, home: '' },
});

function writeFile(root, relative, text, force) {
  const file = path.join(root, ...relative.split('/'));
  if (existsSync(file) && !force) return { file, state: 'kept' };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
  return { file, state: 'wrote' };
}

/**
 * `runs/` in the project's own ignore file. A run is an artifact: an edition of images and the
 * log that explains them, which belongs on the machine that made it and not in the diff of a
 * template change.
 */
function ensureIgnore(root) {
  const file = path.join(root, '.gitignore');
  const line = 'runs/';
  const has = (text) => text.split(/\r?\n/).some((entry) => entry.trim() === line || entry.trim() === `/${line}`);
  if (!existsSync(file)) {
    writeFileSync(file, `${line}\n`, 'utf8');
    return { file, state: 'wrote' };
  }
  const text = readFileSync(file, 'utf8');
  if (has(text)) return { file, state: 'kept' };
  const glued = text === '' || text.endsWith('\n') ? text : `${text}\n`;
  writeFileSync(file, `${glued}${line}\n`, 'utf8');
  return { file, state: 'wrote' };
}

export function init({ root = process.cwd(), force = false } = {}) {
  const lines = [];
  const written = [];

  for (const dir of [templatesDir(root), profilesDir(root), varsDir(root), graphsDir(root)]) {
    if (existsSync(dir)) {
      lines.push(`kept   ${dir}`);
    } else {
      mkdirSync(dir, { recursive: true });
      lines.push(`wrote  ${dir}`);
    }
  }

  const files = [
    ['config', 'calotype.json', `${JSON.stringify(CONFIG(), null, 2)}\n`],
    ['profile', `${PROFILES_DIR}/klein-4b-fp8.json`, `${JSON.stringify(PROFILE, null, 2)}\n`],
    ['template', `${TEMPLATES_DIR}/smoke.md`, TEMPLATE],
    ['vars', `${VARS_DIR}/example.csv`, VARS],
    ['graph', `${GRAPHS_DIR}/flux2.json`, GRAPH],
  ];

  for (const [, relative, text] of files) {
    const result = writeFile(root, relative, text, force);
    lines.push(`${result.state.padEnd(7)}${result.file}`);
    written.push(result.file);
  }

  const ignore = ensureIgnore(root);
  lines.push(`${ignore.state.padEnd(7)}${ignore.file}${ignore.state === 'wrote' ? ' (+runs/)' : ''}`);

  lines.push('');
  lines.push('next    calotype doctor');

  return { code: 0, lines, root, files: written, ignore: ignore.file };
}
