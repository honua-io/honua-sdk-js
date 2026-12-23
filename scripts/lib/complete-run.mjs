/** A Vitest reporter that fails a run in which a test was skipped, or in which no test ran. */
export default class CompleteRun {
  #isSelection = false;

  onInit({ config }) {
    this.#isSelection = Boolean(config.testNamePattern);
  }

  onTestRunEnd(modules) {
    const tests = modules.flatMap((module) => [...module.children.allTests()]);
    const skipped = tests.filter((test) => test.result().state === "skipped");
    const isEmpty = skipped.length === tests.length;
    if (!isEmpty && (this.#isSelection || skipped.length === 0)) return;
    if (!this.#isSelection) for (const { fullName } of skipped) console.error(`Skipped: ${fullName}`);
    console.error(isEmpty ? "No test ran" : `${skipped.length} tests did not run`);
    process.exitCode = 1;
  }
}
