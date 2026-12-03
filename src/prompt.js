// What a prompt says, read before an image exists.
//
// These rules are Black Forest Labs', not this file's: FLUX.2 has no negative prompt and reads a
// negation as an instruction to include the thing, so a body that excludes by naming what it
// excludes is a body the model may render backwards. The rest are words that name nothing a camera
// can do - a quality tag, a vague adjective - and a style opened by an artist's name where the style
// belongs.
//
// Every finding is a warning. A lint that failed a plan would be this file claiming to know what a
// good picture is, and a plan is a price: it says what an edition costs, not whether it is worth it.
// What a lint can do is name the line a person has to go and edit, which is why it is given the
// body's first line rather than guessing at it.
//
// Nothing here opens a file, reads a clock or asks an engine: the body `template.js` already parsed
// and the word range `plan.js` already resolved go in, findings come out. That is what lets the
// suite lint the template `init` writes with no project on disk.

/**
 * Named by its absence. The word boundary either side is what keeps `know`, `north` and `notable`
 * out, and the whitespace-only separator is what keeps `no text, no logo` two findings and not one.
 */
const NEGATION =
  /\b(no|without|avoid|exclude|not)\s+([A-Za-z][A-Za-z'’-]*(?:\s+[A-Za-z][A-Za-z'’-]*){0,2})/gi;

/** A tag that praises the picture instead of describing it. `photorealistic` is absent on purpose. */
const QUALITY =
  /\b(masterpiece|best quality|high quality|highly detailed|ultra[- ]detailed|hyper[- ]?realistic|award[- ]winning|8k|4k)\b/gi;

/** An adjective no camera can act on. */
const VAGUE = /\b(beautiful|stunning|amazing|incredible|gorgeous|breathtaking)\b/gi;

/** An artist where a style belongs. `featuring` and `showing` are left alone: they often carry sense. */
const FILLER = /\bin the style of\b/gi;

/** Text to render, straight or curly. Read for where it sits, and excused for what it says. */
const QUOTED = /"[^"\n]{1,80}"|“[^”\n]{1,80}”/g;

/** The bands `docs/prompts.md` quotes: under ten words is a subject with no frame around it. */
const SHORT = 10;
const LONG = 80;

/** Past this word, the text to render arrives after the model has decided what the picture is. */
const LATE_TEXT = 12;

/** How far into the prompt an index sits, counted in words. */
function wordsBefore(text, at) {
  return text.slice(0, at).split(/\s+/).filter((word) => word !== '').length;
}

/** The file line an index sits on, from the line the body starts on. */
function lineAt(text, at, first) {
  let line = first;
  for (let index = 0; index < at; index += 1) if (text[index] === '\n') line += 1;
  return line;
}

/** `15-18 words`, or `14 words` when every prompt in the edition is the same length. */
function rangeOf({ min, max }) {
  return min === max ? `${min}` : `${min}-${max}`;
}

/**
 * The findings as the lines a verb prints. `plan` and `run` both come through here so that the
 * `warn  file:line: ` prefix has one implementation: two verbs printing the same finding differently
 * would be two opinions about one template, and the operator would have to pick one.
 */
export function warningLines(findings) {
  return (findings ?? []).map((finding) => `warn  ${finding.where}:${finding.line}: ${finding.message}`);
}

/**
 * `[{ level, code, where, line, message }]`, in line order, one per thing to fix.
 *
 * `words` is the filled prompts' narrowest and widest row, and it is optional: a caller linting a
 * body with no grid in hand gets every rule but the length one. A rule that matches nothing adds
 * nothing - there is no `ok` finding, because a check that decided nothing is never a pass.
 */
export function lintPrompt(body, { where = 'template', bodyLine = 1, words = null } = {}) {
  const text = String(body ?? '');
  const quotations = [...text.matchAll(QUOTED)].map((match) => ({
    from: match.index,
    to: match.index + match[0].length,
  }));
  const findings = [];
  const finding = (code, at, message) => {
    findings.push({ level: 'warn', code, where, line: lineAt(text, at, bodyLine), message });
  };
  // A rule matching inside quotation marks is reading text meant for the image rather than an
  // instruction to the model: `"NO PARKING"` is a sign, and warning about it twice would train the
  // operator to scroll past the warnings that matter.
  const spoken = (at) => quotations.some((run) => at >= run.from && at < run.to);

  for (const match of text.matchAll(NEGATION)) {
    if (spoken(match.index)) continue;
    const phrase = `${match[1]} ${match[2]}`;
    finding(
      'negative',
      match.index,
      `${JSON.stringify(phrase)} names what is not there, and FLUX.2 has no negative prompt - ` +
        'say what fills the frame instead',
    );
  }
  for (const match of text.matchAll(QUALITY)) {
    if (spoken(match.index)) continue;
    finding(
      'quality-tag',
      match.index,
      `${JSON.stringify(match[0])} is a quality tag that names nothing in the frame - ` +
        'say what makes it good',
    );
  }
  for (const match of text.matchAll(VAGUE)) {
    if (spoken(match.index)) continue;
    finding(
      'vague',
      match.index,
      `${JSON.stringify(match[0])} is an adjective no camera can act on - ` +
        'name the light, the lens or the material instead',
    );
  }
  for (const match of text.matchAll(FILLER)) {
    if (spoken(match.index)) continue;
    finding(
      'filler',
      match.index,
      `${JSON.stringify(match[0])} names an artist where a style belongs - say what the style is`,
    );
  }

  // The length rule is the only one that reads the whole edition rather than one phrase, so it is
  // reported at the body's first line and once: three rows of a template are one finding.
  const min = Number.isFinite(words?.min) ? words.min : null;
  const max = Number.isFinite(words?.max) ? words.max : null;
  if (min !== null && max !== null && max < SHORT) {
    finding(
      'length',
      0,
      `prompts run ${rangeOf({ min, max })} words, under the ${SHORT} a short prompt needs - ` +
        'FLUX is left to invent the subject',
    );
  } else if (min !== null && max !== null && min > LONG) {
    finding(
      'length',
      0,
      `prompts run ${rangeOf({ min, max })} words, past the ${LONG} a long prompt needs - ` +
        'every clause should name something the frame shows',
    );
  }

  for (const match of text.matchAll(QUOTED)) {
    const before = wordsBefore(text, match.index);
    if (before < LATE_TEXT) continue;
    finding(
      'text-order',
      match.index,
      `the text to render starts at word ${before + 1} - FLUX renders it best when the words ` +
        'come early',
    );
  }

  findings.sort((a, b) => a.line - b.line || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return findings;
}
