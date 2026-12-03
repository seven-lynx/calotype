// A graph is the file a family's render is: the API-format nodes ComfyUI is asked to run, plus the
// two lists that let this tool refuse the file before a byte is submitted.
//
// `requires` names the class_types the family cannot render without. A FLUX graph that lost its
// guidance node renders a flat image and exits 0, so the check is a load that stops at exit 3
// instead: the class is named, and no engine was asked anything. `doctor` can check the same list
// against `/object_info` later; this file only knows what the file claims to need.
//
// `declare` is the only way a value enters a node. A graph handed a key it does not declare
// refuses it by name, because the alternative - writing the value nowhere and rendering the file's
// own literal - is how a batch quietly renders its example prompt a hundred times. One placeholder
// may name several nodes: the official FLUX.2 chain reads width and height twice, in the sampler's
// sigma schedule and in the empty latent, and those two must not drift apart.
//
// The graph is data, not a builder: `graph()` returns a filled copy and never edits the file, so
// the same loaded graph renders every step of an edition and the file on disk stays the one a
// person can read.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { PlanError } from './errors.js';
import { graphsDir } from './paths.js';

/** What a graph file's `version` has to say. A newer number is not this build's to guess at. */
export const GRAPH_VERSION = 1;

/** A placeholder name, the same grammar a template's `{{var}}` answers to. */
const NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** A family name: it is a file name, so it holds nothing a path could climb through. */
const FAMILY = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The nodes under a name, for a refusal that lists what the file does have. */
function nodeIds(graph) {
  return Object.keys(graph).join(', ');
}

function targetsOf(file, key, entry) {
  const list = Array.isArray(entry) ? entry : [entry];
  if (list.length === 0) {
    throw new PlanError(`${file}: declare.${key} names no node, so the value has nowhere to go`);
  }
  return list.map((target) => {
    const { node, input } = isObject(target) ? target : {};
    if (typeof node !== 'string' || node === '') {
      throw new PlanError(`${file}: declare.${key} needs a node id, and this is ${JSON.stringify(target ?? null)}`);
    }
    if (typeof input !== 'string' || input === '') {
      throw new PlanError(`${file}: declare.${key} needs the input of ${node} to fill, and this is ${JSON.stringify(target ?? null)}`);
    }
    return { node, input };
  });
}

/**
 * Validate a parsed graph file and normalize what it claims. Every refusal names the node or the
 * placeholder, because both are things a person can open the file and change.
 */
export function parseGraph(parsed, { file = 'graph' } = {}) {
  if (!isObject(parsed)) throw new PlanError(`${file}: a graph file holds one JSON object`);

  if (parsed.version !== GRAPH_VERSION) {
    throw new PlanError(
      `${file}: version ${JSON.stringify(parsed.version ?? null)} is not ${GRAPH_VERSION}` +
        ' - a graph file this build does not know is not one it should render',
    );
  }

  if (typeof parsed.family !== 'string' || !FAMILY.test(parsed.family)) {
    throw new PlanError(`${file}: family has to be a name like "flux2", and this is ${JSON.stringify(parsed.family ?? null)}`);
  }

  if (!isObject(parsed.graph) || Object.keys(parsed.graph).length === 0) {
    throw new PlanError(`${file}: graph holds no nodes, so there is nothing to submit`);
  }
  for (const [id, node] of Object.entries(parsed.graph)) {
    if (!isObject(node)) throw new PlanError(`${file}: node ${id} is not an object with class_type and inputs`);
    if (typeof node.class_type !== 'string' || node.class_type === '') {
      throw new PlanError(`${file}: node ${id} has no class_type - that string is the node the engine is asked to run`);
    }
    if (!isObject(node.inputs)) {
      throw new PlanError(`${file}: node ${id} (${node.class_type}) has no inputs object, and a node with no inputs still has one`);
    }
  }

  const classes = new Set(Object.values(parsed.graph).map((node) => node.class_type));
  const requires = parsed.requires ?? [];
  if (!Array.isArray(requires)) throw new PlanError(`${file}: requires holds the class_type names the family needs, as a list`);
  for (const name of requires) {
    if (typeof name !== 'string' || name === '') {
      throw new PlanError(`${file}: requires holds ${JSON.stringify(name ?? null)}, and each entry is a class_type name`);
    }
    if (!classes.has(name)) {
      throw new PlanError(
        `${file}: requires ${name}, and no node in this graph is a ${name}` +
          ' - the family cannot render without it, and this is checked before the engine is asked',
      );
    }
  }

  const declare = parsed.declare ?? {};
  if (!isObject(declare)) {
    throw new PlanError(`${file}: declare maps a placeholder to the node that holds it, and this is not an object`);
  }
  const targets = {};
  for (const [key, entry] of Object.entries(declare)) {
    if (!NAME.test(key)) {
      throw new PlanError(`${file}: declare.${JSON.stringify(key)} is not a placeholder name - letters, digits and _, and nothing else`);
    }
    targets[key] = targetsOf(file, key, entry).map(({ node, input }) => {
      if (!isObject(parsed.graph[node])) {
        throw new PlanError(`${file}: declare.${key} fills ${node}.${input}, and there is no node ${node} (have: ${nodeIds(parsed.graph)})`);
      }
      if (!Object.hasOwn(parsed.graph[node].inputs, input)) {
        throw new PlanError(
          `${file}: declare.${key} fills ${node}.${input}, and ${node} (${parsed.graph[node].class_type}) has no input ${input}`,
        );
      }
      return { node, input };
    });
  }

  return {
    version: GRAPH_VERSION,
    family: parsed.family,
    requires: [...requires],
    declare: targets,
    graph: parsed.graph,
    file,
  };
}

/** Read one graph file. `where` names who asked, so a missing file says which verb wanted it. */
export function loadGraph(file, { where = file } = {}) {
  if (!existsSync(file)) throw new PlanError(`${where}: there is no graph file at ${file}`);
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new PlanError(`${where}: cannot read ${file}: ${error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new PlanError(`${file} is not JSON: ${error.message}`);
  }
  return parseGraph(parsed, { file });
}

/** Graph names in a project, sorted. A project without the directory has none. */
export function listGraphs(root = process.cwd()) {
  const dir = graphsDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((entry) => entry.toLowerCase().endsWith('.json'))
    .map((entry) => entry.slice(0, -'.json'.length))
    .sort();
}

/**
 * The graph a profile names: `graph: "flux2"` is `graphs/flux2.json`. Same contract as a profile's
 * name - the file's stem is the name, and a file that calls itself something else is a plan error
 * rather than a rename, since both names are then in circulation.
 */
export function graphFor(root = process.cwd(), profile = {}) {
  const name = profile.graph;
  if (typeof name !== 'string' || !FAMILY.test(name)) {
    throw new PlanError(
      `profile ${profile.name ?? '(unnamed)'}: names no graph` + ' - add "graph": "flux2" so a render knows which file to fill',
    );
  }
  const file = path.join(graphsDir(root), `${name}.json`);
  if (!existsSync(file)) {
    const known = listGraphs(root);
    const hint = known.length === 0 ? 'none in this project' : known.join(', ');
    throw new PlanError(`no graph ${JSON.stringify(name)} (have: ${hint})`);
  }
  const loaded = loadGraph(file, { where: `profile ${profile.name ?? '(unnamed)'}` });
  if (loaded.family !== name) {
    throw new PlanError(
      `graph ${name}: this file is ${name}.json but it calls itself ${JSON.stringify(loaded.family)}` +
        " - the name is the file's, so two graphs cannot share one",
    );
  }
  return loaded;
}

/**
 * The loaded graph with the step's values in it. Required, not optional, per placeholder: an input
 * declared and left unfilled is the file's own literal arriving in a render, and the run that does
 * it looks exactly like a run that meant it.
 */
export function graph(loaded, values = {}, where = `graph ${loaded.family}`) {
  const out = structuredClone(loaded.graph);
  const declared = Object.keys(loaded.declare).sort();

  for (const key of Object.keys(values)) {
    if (!Object.hasOwn(loaded.declare, key)) {
      throw new PlanError(
        `${where} supplies ${key}, and the graph declares no placeholder for it (declares: ${declared.join(', ') || 'nothing'})`,
      );
    }
  }

  for (const key of declared) {
    const value = values[key];
    const [first] = loaded.declare[key];
    if (value === undefined || value === null) {
      throw new PlanError(
        `${where} has no ${key}, and the graph reads it at ${first.node}.${first.input}` +
          " - a placeholder nothing fills renders the file's own literal",
      );
    }
    for (const { node, input } of loaded.declare[key]) {
      const was = out[node].inputs[input];
      if (was !== null && typeof was !== 'object' && typeof was !== typeof value) {
        throw new PlanError(
          `${where}: ${key} is ${JSON.stringify(value)}, and ${node}.${input} holds a ${typeof was}` +
            " - the graph's own value is the type",
        );
      }
      out[node].inputs[input] = value;
    }
  }

  return out;
}
