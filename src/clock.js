// The one place the wall clock and the timer are read. An estimated time remaining and an
// idle eject are both functions of time passing, and a suite that waited for either to happen
// for real would take minutes to prove a subtraction. A test injects a clock that advances
// when told to; every verb takes the clock it is given.

export function realClock() {
  return {
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
