// The exit code says which layer failed, so the type is the only thing `main` has to read: a plan
// error is the operator's project (3), an environment error is the machine (2), and anything else
// is a bug in this tool, which is not the operator's fault and must not be reported as one.
//
// Naming the type here is what lets `main` stop guessing from `TypeError`, which reports a crash
// in the tool as "your project is wrong". `02-errors` finishes the file: `EnvironmentError`
// arrives with the steps that throw it, and the guess leaves `main` in the same segment.

export class PlanError extends Error {
  constructor(message, options = {}) {
    super(message, options);
    this.name = 'PlanError';
  }
}