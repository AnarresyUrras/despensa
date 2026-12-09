import { performance } from 'node:perf_hooks';
import { loadHouseholdPages } from '../../src/services/cloudPagination.js';

function mockClient(rows, metrics) {
  return {
    from() {
      let cursor = null;
      let limit = 1000;
      const query = {
        select() { return query; },
        eq() { return query; },
        gt(_key, value) { cursor = value; return query; },
        limit(value) { limit = Math.min(value, 1000); return query; },
        async order() {
          metrics.requests += 1;
          const start = cursor === null ? 0 : rows.findIndex(row => row.id === cursor) + 1;
          return { data: structuredClone(rows.slice(start, start + limit)), error: null };
        }
      };
      return query;
    }
  };
}

for (const n of [999, 1000, 1001, 5000]) {
  const rows = Array.from({ length: n }, (_, i) => {
    const id = 'fixture-' + String(i).padStart(6, '0');
    return { id, kind: 'stock', seq: i + 1, data: { id, name: `Fictional product ${i}`, closed: 3, opened: 1, location: 'Schrank 1', unit: 'Packungen' } };
  });
  const metrics = { requests: 0 };
  globalThis.gc?.();
  const before = process.memoryUsage().heapUsed;
  const start = performance.now();
  const loaded = await loadHouseholdPages(mockClient(rows, metrics), 'fictional-household');
  const elapsed = performance.now() - start;
  globalThis.gc?.();
  const retained = process.memoryUsage().heapUsed - before;
  if (loaded.length !== n || new Set(loaded.map(row => row.id)).size !== n) throw new Error('Incomplete benchmark result');
  console.log(JSON.stringify({ records: n, requests: metrics.requests, elapsed_ms: Number(elapsed.toFixed(2)), retained_heap_kib: Math.round(retained / 1024) }));
}
