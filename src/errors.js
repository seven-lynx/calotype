// The exit code says which layer failed, so the type is the only thing `main` has to read: a plan
// error is the operator's project (3), an environment error is the machine (2), and anything else
// is a bug in this tool, which is not the operator's fault and must not be reported as one.
//
// Both types exist so that `main` can stop guessing from `TypeError`, which reports a crash in the
// tool as "your project is wrong". The engine's `EngineError` inherits from `EnvironmentError`
// rather than being listed in `main`, so a new engine failure cannot arrive at exit 1 by omission.

export class PlanError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'PlanError';
  }
}

export class EnvironmentError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'EnvironmentError';
  }
}