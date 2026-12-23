const AGE_COLOR = { old: 'var(--color-danger)', mid: 'var(--color-warning)', new: 'var(--color-success)' };

const BADGE = {
  bad: { background: 'var(--color-danger-surface)', color: 'var(--color-danger)' },
  warn: { background: 'var(--color-warning-surface)', color: 'var(--color-warning)' },
  info: { background: 'var(--color-success-surface)', color: 'var(--color-success)' }
};
const badgeStyle = kind => ({
  ...BADGE[kind],
  fontSize: 12,
  padding: '2px 8px',
  borderRadius: 999,
  marginLeft: 6,
  whiteSpace: 'nowrap'
});

export { AGE_COLOR, badgeStyle };
