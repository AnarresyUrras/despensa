// Full validation is the default. Focused and benchmark runs are deliberately
// separate from the required CI job; never accept arbitrary Playwright flags.
export function ephemeralArguments(args, availableSpecs) {
  if (args.length === 0) return { workers: '1', spec: null, full: true };
  if (args.length === 2 && args[0] === '--workers' && ['1', '2', '4'].includes(args[1])) {
    return { workers: args[1], spec: null, full: true };
  }
  if (args.length === 2 && args[0] === '--spec' && /^e2e\/v2\/[a-z][a-z0-9-]*\.spec\.js$/u.test(args[1]) && availableSpecs.includes(args[1])) {
    return { workers: '1', spec: args[1], full: false };
  }
  throw new Error('Use no option for full preflight, --workers 1|2|4 for a full benchmark, or --spec with an existing v2 scenario file.');
}
