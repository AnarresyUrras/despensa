const AGE_COLOR = { old: '#c62828', mid: '#f9a825', new: '#2e7d32' };

const BADGE = {
  bad: { background: '#fde8e8', color: '#b42318' },
  warn: { background: '#fff4d6', color: '#8a5a00' },
  info: { background: '#e6f0ea', color: '#2f6f4f' }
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
