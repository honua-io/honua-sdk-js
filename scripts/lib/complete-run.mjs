/** A Vitest reporter that fails a run in which a test was skipped, or in which no test ran. */
export default class CompleteRun {
  #isSelection = false;

  onInit({ config }) {
    this.#isSelection = Boolean(config.testNamePattern);
  }

  onTestRunEnd(modules) {
    if (this.#isSelection) return;
    const tests = modules.flatMap((module) => [...module.children.allTests()]);
    const skipped = tests.filter((test) => test.result().state === "skipped");
    if (tests.length > 0 && skipped.length === 0) return;
    for (const { fullName } of skipped) console.error(`Skipped: ${fullName}`);
    console.error(tests.length > 0 ? `${skipped.length} tests did not run` : "The suite has no tests");
    process.exitCode = 1;
  }
}
