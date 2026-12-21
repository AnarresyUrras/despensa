/** A skipped or expected-to-fail spec cannot make the v2 preflight green. */
export default class CompleteV2Reporter {
  onBegin(_config, suite) {
    this.tests = suite.allTests();
  }

  onEnd(result) {
    if (result.status !== 'passed') return;
    const incomplete = this.tests.filter(entry => entry.expectedStatus !== 'passed' ||
      !entry.results.some(run => run.status === 'passed'));
    if (!this.tests.length || incomplete.length) {
      console.error('The v2 preflight did not execute every requested scenario successfully.');
      for (const entry of incomplete) console.error(entry.titlePath().join(' › '));
      return { status: 'failed' };
    }
  }
}
