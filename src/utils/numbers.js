const num = v => Math.max(0, Number(String(v ?? '').replace(',', '.')) || 0);

export { num };
