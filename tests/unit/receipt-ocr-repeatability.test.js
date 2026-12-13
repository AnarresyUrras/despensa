import { describe, expect, it, vi } from 'vitest';
import { runReceiptBenchmark } from '../../src/services/receipts/receiptOcrBenchmark.js';

const photo = new File(['fictional'], 'receipt.jpg', { type: 'image/jpeg' });
const baseline = { text: 'REWE\n12.12.2026\nBROT 1,49\nSUMME 1,49', confidence: 90 };
const diagnostic = totalMs => ({ status: 'success', totalMs, passCount: 1, selectedMode: '6', stages: [] });
function reader(entries) {
  const queue = [...entries];
  return vi.fn(async (_photo, { onDiagnostics }) => {
    const entry = queue.shift();
    if (entry.report) onDiagnostics(entry.report);
    if (entry.error) throw entry.error;
    return entry.result;
  });
}
function run(recognize, options = {}) {
  return runReceiptBenchmark(photo, { baseline, baselineDiagnostics: diagnostic(120), recognize, ...options });
}

describe('receipt OCR repeatability benchmark', () => {
  it('uses the original result and performs exactly two additional sequential reads on the same file', async () => {
    let active = 0;
    const recognize = vi.fn(async (file, { onDiagnostics }) => {
      expect(file).toBe(photo);
      expect(++active).toBe(1);
      await Promise.resolve();
      active--;
      onDiagnostics(diagnostic(90));
      return baseline;
    });
    const onProgress = vi.fn();
    const report = await run(recognize, { onProgress });
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(report.runs.map(r => r.number)).toEqual([1, 2, 3]);
    expect(onProgress.mock.calls.map(args => args[0])).toEqual([1, 2, 3]);
    expect(report.successCount).toBe(3);
    expect(report.runs.every(r => r.rawMatchesBaseline && r.draftMatchesBaseline)).toBe(true);
  });

  it('reports median and range from measured successful runs', async () => {
    const report = await run(reader([{ result: baseline, report: diagnostic(300) }, { result: baseline, report: diagnostic(80) }]));
    expect(report.timing).toEqual({ measuredCount: 3, medianMs: 120, minMs: 80, maxMs: 300 });
  });

  it('distinguishes raw text changes from parsed draft changes', async () => {
    const report = await run(reader([
      { result: { ...baseline, text: baseline.text + '\nDANKE' }, report: diagnostic(100) },
      { result: { ...baseline, text: baseline.text.replaceAll('1,49', '1,59') }, report: diagnostic(100) }
    ]));
    expect(report.runs[1]).toMatchObject({ rawMatchesBaseline: false, draftMatchesBaseline: true, totalCents: 149 });
    expect(report.runs[2]).toMatchObject({ rawMatchesBaseline: false, draftMatchesBaseline: false, totalCents: 159 });
  });

  it('detects changed products even when the total and item count agree', async () => {
    const report = await run(reader([
      { result: { ...baseline, text: baseline.text.replace('BROT', 'MILCH') }, report: diagnostic(100) },
      { result: baseline, report: diagnostic(100) }
    ]));
    expect(report.runs[1]).toMatchObject({ itemCount: 1, totalCents: 149, draftMatchesBaseline: false });
  });

  it('detects changed numeric suggestions even with identical raw text', async () => {
    const original = { text: 'REWE\n12.12.2026\nBROT 1,49\nSUMME 1,4O', confidence: 90 };
    const report = await run(reader([
      { result: { ...original, numericTotalText: original.text.replace('1,4O', '1,49') }, report: diagnostic(100) },
      { result: original, report: diagnostic(100) }
    ]), { baseline: original });
    expect(report.runs[1]).toMatchObject({ rawMatchesBaseline: true, draftMatchesBaseline: false, suggestedTotalCents: 149 });
  });

  it('records a failed repeat and continues without treating it as a successful timing', async () => {
    const report = await run(reader([
      { error: Object.assign(new Error('private receipt text'), { code: 'OCR_READ' }), report: { status: 'error', totalMs: 999, errorCode: 'OCR_READ' } },
      { result: baseline, report: diagnostic(80) }
    ]));
    expect(report.runs[1]).toMatchObject({ status: 'error', errorCode: 'OCR_READ', totalMs: 999 });
    expect(report.successCount).toBe(2);
    expect(report.timing).toEqual({ measuredCount: 2, medianMs: 100, minMs: 80, maxMs: 120 });
    expect(JSON.stringify(report.runs[1]).includes('private receipt text')).toBe(false);
  });

  it('does not fabricate missing timing data', async () => {
    const report = await run(reader([{ result: baseline }, { result: baseline }]), { baselineDiagnostics: null });
    expect(report.timing).toEqual({ measuredCount: 0, medianMs: null, minMs: null, maxMs: null });
    expect(report.runs[0].totalMs).toBe(null);
  });

  it('does not start any repeat when canceled before the benchmark', async () => {
    const controller = new AbortController();
    controller.abort();
    const recognize = vi.fn();
    await expect(run(recognize, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(recognize).not.toHaveBeenCalled();
  });

  it('stops after cancellation during a repeat', async () => {
    const controller = new AbortController();
    const recognize = vi.fn(async () => { controller.abort(); return baseline; });
    await expect(run(recognize, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(recognize).toHaveBeenCalledOnce();
  });
});

describe('benchmark OCR strategy', () => {
  it('repeats the strategy used by the baseline instead of mixing fast and advanced reads', async () => {
    const recognize = reader([{ result: baseline, report: diagnostic(120) }, { result: baseline, report: diagnostic(90) }]);
    await run(recognize, { baselineDiagnostics: { ...diagnostic(100), strategy: 'advanced' } });
    expect(recognize.mock.calls.map(([, options]) => options.strategy)).toEqual(['advanced', 'advanced']);
  });
});

describe('benchmark without a successful initial reference', () => {
  it('records a failed first advanced attempt and compares later runs with the first success', async () => {
    const recognize = reader([
      { error: Object.assign(new Error('private failure'), { code: 'OCR_READ' }), report: { status: 'error', totalMs: 200 } },
      { result: baseline, report: diagnostic(120) },
      { result: { ...baseline, text: baseline.text.replace('BROT', 'MILCH') }, report: diagnostic(80) }
    ]);
    const report = await runReceiptBenchmark(photo, { recognize, strategy: 'advanced' });
    expect(recognize).toHaveBeenCalledTimes(3);
    expect(report.referenceRun).toBe(2);
    expect(report.successCount).toBe(2);
    expect(report.runs[0]).toMatchObject({ number: 1, status: 'error', errorCode: 'OCR_READ', totalMs: 200 });
    expect(report.runs[1]).toMatchObject({ rawMatchesBaseline: true, draftMatchesBaseline: true });
    expect(report.runs[2]).toMatchObject({ rawMatchesBaseline: false, draftMatchesBaseline: false });
    expect(report.timing).toEqual({ measuredCount: 2, medianMs: 100, minMs: 80, maxMs: 120 });
  });

  it('reports all three failures without fabricating a reference or successful timing', async () => {
    const recognize = reader(Array.from({ length: 3 }, () => ({ error: Object.assign(new Error('failed'), { code: 'OCR_EMPTY' }) })));
    const report = await runReceiptBenchmark(photo, { recognize, strategy: 'advanced' });
    expect(recognize).toHaveBeenCalledTimes(3);
    expect(report.referenceRun).toBe(null);
    expect(report.successCount).toBe(0);
    expect(report.runs.map(run => run.errorCode)).toEqual(['OCR_EMPTY', 'OCR_EMPTY', 'OCR_EMPTY']);
    expect(report.timing).toEqual({ measuredCount: 0, medianMs: null, minMs: null, maxMs: null });
  });
});
