/** A skipped or expected-to-fail spec cannot make the v2 preflight green. */
export default class CompleteV2Reporter {
  onBegin(_config, suite) {
    this.tests = suite.allTests();
  }

  onEnd(result) {
    // Metrics contain only counts/times, never user identities or sessions.
    const timings = (type) => this.tests.flatMap(entry => entry.results)
      .flatMap(run => run.annotations ?? []).filter(annotation => annotation.type === type)
      .reduce((sum, annotation) => sum + Number(annotation.description || 0), 0);
    console.log('V2 Auth admissions: ' + timings('v2-auth-attempts') +
      '; cumulative worker wait (seconds): ' + (timings('v2-auth-wait-ms') / 1000).toFixed(1));
    if (result.status !== 'passed') return;
    const incomplete = this.tests.filter(entry => entry.expectedStatus !== 'passed' ||
      !entry.results.some(run => run.status === 'passed'));
    const minimum = process.env.E2E_V2_REQUIRED_MATRIX === '1' ? 37 : 1;
    const matrix = (process.env.E2E_V2_REQUIRED_MATRIX === '1' || process.env.E2E_V2_TARGET === 'ephemeral-ci') && ['chromium-desktop', 'chromium-mobile'].some(project =>
      this.tests.filter(entry => entry.parent.project()?.name === project).length < minimum);
    if (!this.tests.length || incomplete.length || matrix) {
      console.error('The v2 preflight did not execute every requested scenario successfully.');
      for (const entry of incomplete) console.error(entry.titlePath().join(' › '));
      return { status: 'failed' };
    }
    const kind = process.env.E2E_V2_REQUIRED_MATRIX === '1' ? 'full' : 'focused';
    console.log(`V2 browser result: ${this.tests.length}/${this.tests.length} passed (${kind})`);
  }
}
