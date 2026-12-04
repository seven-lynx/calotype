// The changelog is the fold of the commit log, so it is a page with a grammar: one bullet per
// commit, newest first, under the heading the commit's own type names. This file holds that shape,
// and the one join a release cannot forget - the newest dated section is the `version` in
// `package.json`, which is the number `calotype --version` prints.
//
// It reads a file and nothing else. The suite drives `main` in-process, and CI checks out one commit
// (`actions/checkout@v4` defaults to `fetch-depth: 1`), so a test that asked git for the log would
// pass about a history it cannot see. The shape is what is checkable here; `.githooks/pre-commit` is
// what asks the commit itself.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const CHANGELOG = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** The categories Keep a Changelog names, plus the two a commit type writes. */
const CATEGORIES = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security', 'Docs', 'Tests'];

/** `[1.2.3] - 2026-12-03`, and nothing else in a heading is read as a release. */
const DATED = /^\[(\d+)\.(\d+)\.(\d+)\] - (\d{4}-\d{2}-\d{2})$/;

/** The changelog as sections: each `## ` heading, and the body up to the next one. */
function releases(markdown) {
  const sections = [];
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^##\s+(.+)$/.exec(line.trim());
    if (heading !== null) {
      sections.push({ heading: heading[1].trim(), body: [] });
      continue;
    }
    if (sections.length > 0) sections.at(-1).body.push(line);
  }
  return sections.map(({ heading, body }) => ({ heading, body: body.join('\n') }));
}

/** The `### ` categories inside one release, each with the bullets under it. */
function categories(body) {
  const sections = [];
  for (const line of body.split(/\r?\n/)) {
    const heading = /^###\s+(.+)$/.exec(line.trim());
    if (heading !== null) {
      sections.push({ name: heading[1].trim(), body: [] });
      continue;
    }
    if (sections.length > 0) sections.at(-1).body.push(line);
  }
  return sections.map(({ name, body }) => ({ name, body: body.join('\n') }));
}

/** Every `- ` line in a body: the bullet, and the only place a commit is written down. */
function bullets(body) {
  return body.split(/\r?\n/).filter((line) => line.startsWith('- '));
}

const SECTIONS = releases(CHANGELOG);
const DATED_SECTIONS = SECTIONS.filter(({ heading }) => DATED.test(heading));

test('CHANGELOG.md opens with its title', () => {
  const [first] = CHANGELOG.split(/\r?\n/);
  assert.equal(first.trim(), '# Changelog', 'CHANGELOG.md does not open with `# Changelog`');
});

test('the changelog has one Unreleased section, and it comes first', () => {
  const unreleased = SECTIONS.filter(({ heading }) => heading === '[Unreleased]');
  assert.equal(
    unreleased.length,
    1,
    `CHANGELOG.md has ${unreleased.length} \`## [Unreleased]\` sections, and a running file has one`,
  );
  assert.equal(
    SECTIONS[0].heading,
    '[Unreleased]',
    'the newest section is not `## [Unreleased]`, so the next commit has nowhere to append',
  );
});

test('every section heading is Unreleased or a dated version', () => {
  for (const { heading } of SECTIONS) {
    assert.ok(
      heading === '[Unreleased]' || DATED.test(heading),
      `\`## ${heading}\` is neither \`## [Unreleased]\` nor \`## [x.y.z] - YYYY-MM-DD\`, so nothing can read it`,
    );
  }
});

test('every section names its categories, and each one holds a bullet', () => {
  for (const { heading, body } of SECTIONS) {
    const named = categories(body);
    assert.notEqual(named.length, 0, `\`## ${heading}\` names no \`### Added\`-style category`);
    for (const { name, body: text } of named) {
      assert.ok(
        CATEGORIES.includes(name),
        `\`## ${heading}\` has \`### ${name}\`, which is not one of: ${CATEGORIES.join(', ')}`,
      );
      assert.notEqual(bullets(text).length, 0, `\`### ${name}\` under \`## ${heading}\` holds no bullet`);
    }
  }
});

test('every bullet is one line, whole, and said only once', () => {
  const seen = new Map();
  for (const { heading, body } of SECTIONS) {
    for (const bullet of bullets(body)) {
      const text = bullet.slice(2).trim();
      assert.notEqual(text, '', `\`## ${heading}\` has a bullet with nothing after it`);
      assert.match(text, /(\.|\))$/, `\`${text}\` stops mid-sentence, so it was folded and cut`);
      assert.ok(
        !seen.has(text),
        `\`${text}\` is written twice (\`## ${seen.get(text)}\` and \`## ${heading}\`), so history repeats`,
      );
      seen.set(text, heading);
    }
  }
});

test('the newest dated section is the version package.json carries', () => {
  assert.notEqual(DATED_SECTIONS.length, 0, 'CHANGELOG.md has no dated section, so no version was ever cut');
  const [, major, minor, patch] = DATED.exec(DATED_SECTIONS[0].heading);
  assert.equal(
    `${major}.${minor}.${patch}`,
    pkg.version,
    `the newest section is ${major}.${minor}.${patch} and package.json says ${pkg.version}: bump one, bump both`,
  );
});

test('the dated versions descend, so the file reads newest first', () => {
  const versions = DATED_SECTIONS.map(({ heading }) => {
    const [, major, minor, patch] = DATED.exec(heading);
    return { heading, parts: [Number(major), Number(minor), Number(patch)] };
  });
  for (let index = 1; index < versions.length; index += 1) {
    const [older, newer] = [versions[index].parts, versions[index - 1].parts];
    const order = older[0] - newer[0] || older[1] - newer[1] || older[2] - newer[2];
    assert.ok(
      order < 0,
      `\`${versions[index].heading}\` comes after \`${versions[index - 1].heading}\`, so the file reads oldest first`,
    );
  }
});
