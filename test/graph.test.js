// A graph is the one file in a project that reaches the GPU, so everything wrong with it is caught
// here or not at all: a node chain missing the class its family cannot render without, a placeholder
// pointed at a node that is not in the file, a value offered to a graph that has nowhere to put it.
// Each refusal names the node or the placeholder, and each one is a PlanError - the project's fault,
// exit 3 - thrown while the file is read, before anything is queued.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { PlanError } from '../src/errors.js';
import { graph, graphFor, listGraphs, loadGraph, parseGraph } from '../src/graph.js';
import { init } from '../src/init.js';
import { loadProfile } from '../src/profiles.js';
import { makeRoot, read, remove, write } from './tree.js';

/** The file this package ships, read the way `init` reads it. */
const SHIPPED = fileURLToPath(new URL('../graphs/flux2.json', import.meta.url));

/** Every placeholder the shipped graph declares, with a value of the right type. */
const VALUES = {
  model: 'flux2-klein-4b-fp8.safetensors',
  textEncoder: 'qwen3-4b-fp8.safetensors',
  vae: 'flux2-vae.safetensors',
  prompt: 'a matte black tumbler on a weathered oak desk, soft window light',
  negative: 'text, watermark, logo, extra fingers',
  seed: 665593907688707,
  steps: 4,
  width: 768,
  height: 512,
  cfg: 1,
  sampler: 'euler',
};

/**
 * A FLUX.1 graph, small enough to break on purpose. It is the fixture a `FluxGuidance` refusal is
 * tested against because that is the family where the node is load-bearing: FLUX.2 moved guidance
 * into `CFGGuider`, and a file that claims to need the node and does not carry it is exactly the
 * shape this check exists for.
 */
function flux1({ withGuidance = true } = {}) {
  const nodes = {
    unet: { class_type: 'UNETLoader', inputs: { unet_name: 'flux1-dev.safetensors', weight_dtype: 'default' } },
    clip: {
      class_type: 'DualCLIPLoader',
      inputs: { clip_name1: 't5xxl_fp8_e4m3fn.safetensors', clip_name2: 'clip_l.safetensors', type: 'flux' },
    },
    positive: { class_type: 'CLIPTextEncode', inputs: { clip: ['clip', 0], text: '' } },
    latent: { class_type: 'EmptyLatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } },
    sample: {
      class_type: 'KSampler',
      inputs: {
        model: ['unet', 0],
        positive: ['positive', 0],
        negative: ['positive', 0],
        latent_image: ['latent', 0],
        seed: 0,
        steps: 20,
        cfg: 1,
        sampler_name: 'euler',
        scheduler: 'simple',
        denoise: 1,
      },
    },
    vae: { class_type: 'VAELoader', inputs: { vae_name: 'ae.safetensors' } },
    decode: { class_type: 'VAEDecode', inputs: { samples: ['sample', 0], vae: ['vae', 0] } },
    save: { class_type: 'SaveImage', inputs: { filename_prefix: 'calotype', images: ['decode', 0] } },
  };
  if (withGuidance) {
    nodes.guidance = { class_type: 'FluxGuidance', inputs: { conditioning: ['positive', 0], guidance: 3.5 } };
  }
  return {
    version: 1,
    family: 'flux1',
    requires: ['UNETLoader', 'FluxGuidance', 'KSampler', 'VAEDecode', 'SaveImage'],
    declare: {
      prompt: { node: 'positive', input: 'text' },
      seed: { node: 'sample', input: 'seed' },
    },
    graph: nodes,
  };
}

/** A root holding one graph file, written the way `init` writes it. */
function rootWith(graphs) {
  const root = makeRoot();
  write(
    root,
    Object.fromEntries(Object.entries(graphs).map(([name, body]) => [`graphs/${name}.json`, `${JSON.stringify(body, null, 2)}\n`])),
  );
  return root;
}


test('a graph missing FluxGuidance fails before the engine is asked, naming the node', (t) => {
  const root = rootWith({ flux1: flux1({ withGuidance: false }) });
  t.after(() => remove(root));

  // Thrown by the loader, synchronously: the file does not describe a render, so it is a PlanError
  // (exit 3) and nothing was queued. A promise here would mean the check waited on something, and
  // the only thing there is to wait on is the engine.
  assert.throws(
    () => graphFor(root, { name: 'klein-4b-fp8', graph: 'flux1' }),
    (error) =>
      error instanceof PlanError &&
      /requires FluxGuidance, and no node in this graph is a FluxGuidance - the family cannot render without it/.test(error.message),
  );
});

test('the shipped graph is the flux2 chain the profile names', () => {
  const loaded = loadGraph(SHIPPED);
  assert.equal(loaded.version, 1);
  assert.equal(loaded.family, 'flux2');
  for (const name of ['UNETLoader', 'CLIPLoader', 'Flux2Scheduler', 'CFGGuider', 'SamplerCustomAdvanced', 'SaveImage']) {
    assert.ok(loaded.requires.includes(name), `${name} is required`);
  }
  assert.deepEqual(Object.keys(loaded.declare).sort(), [
    'cfg',
    'height',
    'model',
    'negative',
    'prompt',
    'sampler',
    'seed',
    'steps',
    'textEncoder',
    'vae',
    'width',
  ]);
});

test('graph puts the row, the seed and the size in the nodes the file points at', () => {
  const filled = graph(loadGraph(SHIPPED), VALUES);

  assert.equal(filled.unet.inputs.unet_name, VALUES.model);
  assert.equal(filled.clip.inputs.clip_name, VALUES.textEncoder);
  assert.equal(filled.clip.inputs.type, 'flux2');
  assert.equal(filled.vae.inputs.vae_name, VALUES.vae);
  assert.equal(filled.positive.inputs.text, VALUES.prompt);
  assert.equal(filled.negative.inputs.text, VALUES.negative);
  assert.equal(filled.noise.inputs.noise_seed, VALUES.seed);
  assert.equal(filled.schedule.inputs.steps, VALUES.steps);

  // One value, two nodes: the sigma schedule and the empty latent have to agree about the size, or
  // the graph decodes a different shape than it sampled.
  assert.equal(filled.schedule.inputs.width, VALUES.width);
  assert.equal(filled.latent.inputs.width, VALUES.width);
  assert.equal(filled.schedule.inputs.height, VALUES.height);
  assert.equal(filled.latent.inputs.height, VALUES.height);

  assert.equal(filled.guider.inputs.cfg, VALUES.cfg);
  assert.equal(filled.select.inputs.sampler_name, VALUES.sampler);

  // Links are inputs too, and a fill that rewrote one would break the chain without failing.
  assert.deepEqual(filled.decode.inputs.samples, ['sample', 0]);
  assert.deepEqual(filled.sample.inputs.sigmas, ['schedule', 0]);
});

test('filling a graph is a copy: the loaded file is what every step of an edition reads', () => {
  const loaded = loadGraph(SHIPPED);
  const before = structuredClone(loaded.graph);
  graph(loaded, VALUES);
  assert.deepEqual(loaded.graph, before);

  const one = graph(loaded, VALUES);
  one.positive.inputs.text = 'edited by a caller that should not have been able to';
  assert.equal(graph(loaded, VALUES).positive.inputs.text, VALUES.prompt);
});

test('a placeholder the file does not declare is refused by name, with what it does declare', () => {
  assert.throws(
    () => graph(loadGraph(SHIPPED), { ...VALUES, lora: 'film-grain.safetensors' }),
    (error) =>
      error instanceof PlanError &&
      /supplies lora, and the graph declares no placeholder for it \(declares: cfg, height, model, negative, prompt, sampler, seed, steps, textEncoder, vae, width\)/.test(
        error.message,
      ),
  );
});

test('a declared placeholder nothing fills is refused at the row that left it out', () => {
  const { negative, ...withoutNegative } = VALUES;
  assert.equal(negative, VALUES.negative);
  assert.throws(
    () => graph(loadGraph(SHIPPED), withoutNegative, 'row 2 (a matte black tumbler)'),
    (error) =>
      error instanceof PlanError &&
      /row 2 \(a matte black tumbler\) has no negative, and the graph reads it at negative\.text/.test(error.message),
  );
});

test('a value of the wrong type is refused rather than written into the node', () => {
  assert.throws(
    () => graph(loadGraph(SHIPPED), { ...VALUES, width: '768' }),
    (error) => error instanceof PlanError && /width is "768", and schedule\.width holds a number/.test(error.message),
  );
});

test('a placeholder pointed at a node, or an input, the file does not have is refused', () => {
  const missingNode = flux1();
  missingNode.declare.lora = { node: 'lora', input: 'strength_model' };
  assert.throws(
    () => parseGraph(missingNode),
    (error) =>
      error instanceof PlanError &&
      /declare\.lora fills lora\.strength_model, and there is no node lora \(have: unet, clip, positive, latent, sample, vae, decode, save, guidance\)/.test(
        error.message,
      ),
  );

  const missingInput = flux1();
  missingInput.declare.prompt = { node: 'positive', input: 'propmt' };
  assert.throws(
    () => parseGraph(missingInput),
    (error) =>
      error instanceof PlanError && /declare\.prompt fills positive\.propmt, and positive \(CLIPTextEncode\) has no input propmt/.test(error.message),
  );

  const wild = flux1();
  wild.declare.prompt = 'positive.text';
  assert.throws(
    () => parseGraph(wild),
    (error) => error instanceof PlanError && /declare\.prompt needs a node id/.test(error.message),
  );
});

test('a file that is not a graph says which part of it is not one', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  write(root, { 'graphs/half.json': '{"version": 1,\n' });
  assert.throws(
    () => loadGraph(`${root}/graphs/half.json`),
    (error) => error instanceof PlanError && /is not JSON: /.test(error.message),
  );
  assert.throws(
    () => loadGraph(`${root}/graphs/nope.json`, { where: 'calotype run' }),
    (error) => error instanceof PlanError && /calotype run: there is no graph file at .*nope\.json/.test(error.message),
  );

  assert.throws(
    () => parseGraph({ ...flux1(), version: 2 }),
    (error) => error instanceof PlanError && /version 2 is not 1 - a graph file this build does not know/.test(error.message),
  );
  assert.throws(
    () => parseGraph({ ...flux1(), family: '' }),
    (error) => error instanceof PlanError && /family has to be a name like "flux2"/.test(error.message),
  );
  assert.throws(
    () => parseGraph({ ...flux1(), requires: 'FluxGuidance' }),
    (error) => error instanceof PlanError && /requires holds the class_type names the family needs, as a list/.test(error.message),
  );

  const typeless = flux1();
  delete typeless.graph.unet.class_type;
  assert.throws(
    () => parseGraph(typeless),
    (error) => error instanceof PlanError && /node unet has no class_type/.test(error.message),
  );

  const inputless = flux1();
  delete inputless.graph.save.inputs;
  assert.throws(
    () => parseGraph(inputless),
    (error) => error instanceof PlanError && /node save \(SaveImage\) has no inputs object/.test(error.message),
  );
});

test('graphFor reads the file the profile names, and lists the ones there are', (t) => {
  const root = rootWith({ flux1: flux1() });
  t.after(() => remove(root));

  assert.equal(graphFor(root, { name: 'klein-4b-fp8', graph: 'flux1' }).family, 'flux1');
  assert.deepEqual(listGraphs(root), ['flux1']);

  assert.throws(
    () => graphFor(root, { name: 'klein-4b-fp8', graph: 'flux9' }),
    (error) => error instanceof PlanError && /no graph "flux9" \(have: flux1\)/.test(error.message),
  );
  assert.throws(
    () => graphFor(root, { name: 'klein-4b-fp8' }),
    (error) => error instanceof PlanError && /profile klein-4b-fp8: names no graph - add "graph": "flux2"/.test(error.message),
  );
  assert.throws(
    () => graphFor(root, { name: 'klein-4b-fp8', graph: '../grafana' }),
    (error) => error instanceof PlanError && /names no graph/.test(error.message),
  );

  write(root, { 'graphs/flux3.json': `${JSON.stringify({ ...flux1(), family: 'flux2' }, null, 2)}\n` });
  assert.throws(
    () => graphFor(root, { name: 'klein-4b-fp8', graph: 'flux3' }),
    (error) => error instanceof PlanError && /graph flux3: this file is flux3\.json but it calls itself "flux2"/.test(error.message),
  );
});

test('init writes the graph its profile names, and that graph fills from the profile', (t) => {
  const root = makeRoot();
  t.after(() => remove(root));
  init({ root });

  assert.equal(read(root, 'graphs/flux2.json'), readFileSync(SHIPPED, 'utf8'));

  const profile = loadProfile(root, 'klein-4b-fp8');
  const filled = graph(graphFor(root, profile), {
    model: profile.model,
    textEncoder: profile.textEncoder,
    vae: profile.vae,
    prompt: 'a cup on a desk',
    negative: '',
    seed: 1,
    steps: profile.steps,
    width: profile.width,
    height: profile.height,
    cfg: profile.cfg,
    sampler: profile.sampler,
  });
  assert.equal(filled.unet.inputs.unet_name, 'flux-2-klein-4b-fp8.safetensors');
  assert.equal(filled.schedule.inputs.steps, 4);
  assert.equal(filled.latent.inputs.width, 1024);
  assert.equal(filled.positive.inputs.text, 'a cup on a desk');
  assert.equal(filled.negative.inputs.text, '');
});
