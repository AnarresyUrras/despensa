// Display-only ordering. Keep persistence, matching, rank and geometry untouched.
export function alphabeticalOrder(locale = 'de', label = item => item.name, id = item => item.id) {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  return (a, b) => {
    const first = String(id(a) ?? '');
    const second = String(id(b) ?? '');
    return collator.compare(String(label(a) ?? ''), String(label(b) ?? '')) ||
      (first < second ? -1 : first > second ? 1 : 0);
  };
}

export const alphabetical = (items, locale, label, id) => [...items].sort(alphabeticalOrder(locale, label, id));
export const alphabeticalLabels = (items, locale, label = value => value) => alphabetical(items, locale, label, value => value);
