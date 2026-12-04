// A status is folded from the log and never stored. `resume` asks what is finished, `status` prints
// the answer, and a later `run.csv` reads the same fold: one implementation, because two of them
// would disagree the first time an event was added to one.
//
// `fold` is a fold in the strict sense - folding half a log and then folding the rest onto the
// result is folding the whole log - and that is what `resume` rests on. A run that reads the log
// once at the start and once more before deciding what to render must arrive at the state the log
// describes, not at a state that depends on how many times it was read.
//
// It reads nothing but the events it was handed. There is no `fs` import in this file on purpose: a
// status that consulted the filesystem could disagree with the log, and the log is the record.

/** What a `step.*` event means for the step. `underway` is the pair the engine has not answered. */
const STEP_STATUS = {
  start: 'started',
  submit: 'submitted',
  done: 'done',
  fail: 'failed',
  skip: 'skipped',
};

/**
 * A state with nothing in it, carrying whatever the reader already knows: a torn line and a `seq`
 * gap are found while parsing, and the fold is where they are reported from, so they are seeded
 * here rather than pushed in afterwards.
 */
export function emptyState(warnings = []) {
  return {
    run: {
      started: false,
      closed: false,
      paused: false,
      aborted: false,
      resumes: 0,
      stamp: '',
      startedAt: '',
      endedAt: '',
      planned: 0,
      licenseAck: '',
    },
    steps: {},
    counts: { planned: 0, done: 0, failed: 0, skipped: 0, underway: 0, pending: 0 },
    lastSeq: 0,
    nextSeq: 1,
    warnings: [...warnings],
  };
}

/** A copy, because a fold that wrote into its argument would answer differently the second time. */
function copy(state) {
  const steps = {};
  for (const [key, step] of Object.entries(state.steps)) steps[key] = { ...step };
  return {
    run: { ...state.run },
    steps,
    counts: { ...state.counts },
    lastSeq: state.lastSeq,
    nextSeq: state.nextSeq,
    warnings: [...state.warnings],
  };
}

/**
 * `seq` is the log's own account of its order, so a hole in it is the log saying it was edited. It
 * is reported and not repaired: the fold cannot know whether the missing line said `step.done` or
 * nothing, and a run that filled the hole in would be inventing an image. Carrying `lastSeq` in the
 * state is also what keeps the check a fold: the boundary between two halves is compared once.
 */
function checkSeq(state, event) {
  if (!Number.isSafeInteger(event.seq)) return;
  const last = state.lastSeq;
  if (last === 0 && event.seq !== 1) {
    state.warnings.push({
      kind: 'gap',
      seq: event.seq,
      message: `the log starts at seq ${event.seq}, so ${event.seq === 2 ? 'seq 1 was' : `seq 1 to ${event.seq - 1} were`} removed`,
    });
  } else if (last > 0 && event.seq < last + 1) {
    state.warnings.push({
      kind: 'order',
      seq: event.seq,
      message: `seq ${event.seq} comes after seq ${last}: the log was edited, and the fold cannot be trusted`,
    });
  } else if (last > 0 && event.seq > last + 1) {
    const from = last + 1;
    const to = event.seq - 1;
    const missing = from === to ? `seq ${from} is` : `seq ${from} to ${to} are`;
    state.warnings.push({
      kind: 'gap',
      seq: event.seq,
      message: `${missing} missing between seq ${last} and seq ${event.seq}: the log was edited`,
    });
  }
  state.lastSeq = event.seq;
  if (event.seq + 1 > state.nextSeq) state.nextSeq = event.seq + 1;
}

/**
 * One event onto the state. A type this tool does not know is skipped rather than refused: the log
 * may be newer than the reader, and a resumed run must not stop on a line it cannot place.
 */
function apply(state, event) {
  checkSeq(state, event);

  const { type } = event;
  if (type === 'run.start') {
    state.run.started = true;
    if (typeof event.stamp === 'string') state.run.stamp = event.stamp;
    if (typeof event.ts === 'string') state.run.startedAt = event.ts;
    // Monotonic, and not last-wins like the fields beside it: `planned` decides which steps exist,
    // and a number that could shrink would make the fold of a log depend on where it was cut - the
    // first fold would have invented step 2 and the second could not un-invent it. A run's plan does
    // not shrink inside one log; a run that re-plans is a second run under a second stamp (D2).
    if (Number.isSafeInteger(event.planned) && event.planned > 0) {
      state.run.planned = Math.max(state.run.planned, event.planned);
    }
    return;
  }
  if (type === 'run.resume') {
    state.run.started = true;
    state.run.resumes += 1;
    // A resume is the answer to a pause: the run is running again and the sentinel (D3) was read.
    state.run.paused = false;
    return;
  }
  if (type === 'run.pause') {
    state.run.paused = true;
    return;
  }
  if (type === 'run.abort') {
    state.run.aborted = true;
    return;
  }
  if (type === 'run.end') {
    state.run.closed = true;
    if (typeof event.ts === 'string') state.run.endedAt = event.ts;
    return;
  }
  if (type === 'license.ack') {
    state.run.licenseAck = String(event.license ?? '');
    return;
  }
  if (typeof type === 'string' && type.startsWith('step.')) {
    applyStep(state, event, STEP_STATUS[type.slice('step.'.length)]);
  }
}

function applyStep(state, event, status) {
  if (status === undefined) return;
  if (!Number.isSafeInteger(event.step) || event.step < 1) {
    // A `step.done` that names no step is a line the log cannot be folded from, and dropping it
    // quietly is how a run reports nine images out of ten. It is a warning, and the fold goes on.
    state.warnings.push({
      kind: 'event',
      seq: Number.isSafeInteger(event.seq) ? event.seq : 0,
      message: `a ${event.type} names no step`,
    });
    return;
  }
  const step = { ...(state.steps[event.step] ?? { step: event.step }), status };
  if (typeof event.seed === 'number') step.seed = event.seed;
  if (typeof event.ms === 'number') step.ms = event.ms;
  if (typeof event.image === 'string') step.image = event.image;
  if (status !== 'failed') delete step.error;
  if (typeof event.error === 'string') step.error = event.error;
  state.steps[event.step] = step;
}

/**
 * The run's state in one word, in the order that matters to a person: an aborted run is aborted
 * even if a step failed first, a run with a failed step is failed even if it ended, and a paused run
 * that never ended is paused rather than done - a budget stop (08) leaves a log a `resume` can pick
 * up, and calling that finished is the lie this order refuses.
 *
 * `paused` sits above `closed` because the two arrive together: a `resume` that continues a `--limit`
 * run appends `run.pause` to a log `run.end` already closed, and the pause is the state the next
 * `resume` answers, so `partial` there would hide the one word that names a verb which finishes it.
 * `partial` is the closed log no stop touched - still resumable, but nothing is waiting on an answer.
 */
export function runStatus(state) {
  if (state.run.aborted) return 'aborted';
  if (stepList(state).some((step) => step.status === 'failed')) return 'failed';
  if (state.run.paused) return 'paused';
  if (state.run.closed) {
    // `run.end` closes the run, and not the edition: `--limit` renders a prefix and leaves the rest to
    // a `resume`, so a closed run with steps still pending is `partial`. `done` here would sit above a
    // count that contradicts it, which is the pair `docs/guide.md` printed for a `--limit` run.
    return state.counts.pending > 0 ? 'partial' : 'done';
  }
  if (state.run.started) return 'running';
  return 'pending';
}

/** Every step in ordinals, including the planned ones the log never reached. */
export function stepList(state) {
  return Object.keys(state.steps)
    .map(Number)
    .filter((step) => Number.isSafeInteger(step) && step >= 1)
    .sort((left, right) => left - right)
    .map((step) => state.steps[step]);
}

/**
 * The counts, filled from the steps rather than kept beside them: `planned` is the larger of what
 * `run.start` declared and the highest ordinal seen, so a log that names step 9 has nine steps even
 * if the run never got to say how many it planned.
 */
function summarise(state) {
  const seen = Object.keys(state.steps)
    .map(Number)
    .filter((step) => Number.isSafeInteger(step) && step >= 1);
  const planned = Math.max(state.run.planned, seen.length === 0 ? 0 : Math.max(...seen));

  for (let step = 1; step <= planned; step += 1) {
    if (state.steps[step] === undefined) state.steps[step] = { step, status: 'pending' };
  }

  const counts = { planned, done: 0, failed: 0, skipped: 0, underway: 0, pending: 0 };
  for (const step of stepList(state)) {
    if (step.status === 'done') counts.done += 1;
    else if (step.status === 'failed') counts.failed += 1;
    else if (step.status === 'skipped') counts.skipped += 1;
    else if (step.status === 'pending') counts.pending += 1;
    else counts.underway += 1;
  }
  state.counts = counts;
  return state;
}

/**
 * The events of a log into its state, with `carry` already folded in. The second argument is what
 * makes the two-halves property true and what `resume` uses: the fold of the first half is the
 * starting point of the second, so a longer log is never folded from nothing.
 */
export function fold(events, carry = emptyState()) {
  const state = copy(carry);
  for (const event of events) {
    if (event === null || typeof event !== 'object' || Array.isArray(event)) continue;
    apply(state, event);
  }
  return summarise(state);
}
