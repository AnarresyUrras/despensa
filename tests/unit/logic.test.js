import { describe, test, expect } from 'vitest';
import { __internals } from '../../src/App.jsx';
import { isoDay } from '../helpers.jsx';

const {
  groupLog, parseIngredients, expiryInfo, addDays, shiftMonth, fmtUnitPrice,
  cleanIngs, num, parsePrice, resolveStock, ageKey, localDay
} = __internals;

const flat = s => s.replace(/\s/g, ' '); // geschütztes Leerzeichen der Währungsformatierung

describe('Zahlen und Preise', () => {
  test('num', () => {
    expect(num('1,5')).toBe(1.5);
    expect(num('abc')).toBe(0);
    expect(num(-3)).toBe(0);
    expect(num(undefined)).toBe(0);
  });

  test('parsePrice akzeptiert Komma und Punkt', () => {
    expect(parsePrice('0,89')).toBe(0.89);
    expect(parsePrice('2.5')).toBe(2.5);
    expect(parsePrice('')).toBe(0);
  });

  test('Grundpreis (pro kg / l / Stk)', () => {
    expect(flat(fmtUnitPrice(2, 500, 'g'))).toBe('4,00 € / kg');
    expect(flat(fmtUnitPrice(1.5, 750, 'ml'))).toBe('2,00 € / l');
    expect(flat(fmtUnitPrice(3, 6, 'Stk'))).toBe('0,50 € / Stk');
  });
});

describe('Datum', () => {
  test('addDays über Monats- und Jahresgrenzen', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30'); // Zeitumstellung
  });

  test('shiftMonth', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-03', -5)).toBe('2025-10');
  });

  test('localDay entspricht dem lokalen Kalendertag', () => {
    expect(localDay(new Date().toISOString())).toBe(isoDay(0));
  });

  test('ageKey: neu / mittel / alt', () => {
    expect(ageKey(isoDay(-10))).toBe('new');
    expect(ageKey(isoDay(-100))).toBe('mid');
    expect(ageKey(isoDay(-200))).toBe('old');
  });

  test('expiryInfo', () => {
    expect(expiryInfo('')).toBeNull();
    expect(expiryInfo(isoDay(-2))).toEqual({ kind: 'bad', text: 'abgelaufen (2 T.)' });
    expect(expiryInfo(isoDay(0))).toEqual({ kind: 'bad', text: 'läuft heute ab' });
    expect(expiryInfo(isoDay(3))).toEqual({ kind: 'bad', text: 'noch 3 T.' });
    expect(expiryInfo(isoDay(10))).toEqual({ kind: 'warn', text: 'noch 10 T.' });
    expect(expiryInfo(isoDay(30))).toBeNull();
  });
});

describe('Protokoll gruppieren (groupLog)', () => {
  const e = (over = {}) => ({
    id: Math.random().toString(36), scope: 'freezer', type: 'out', name: 'Linsen',
    qty: 1, ts: '2026-03-10T10:00:00.000Z', location: 'A', note: '', by: '', ...over
  });

  test('gleicher Tag + Produkt + Richtung: Mengen werden summiert', () => {
    const r = groupLog([
      e({ qty: 1, ts: '2026-03-10T10:00:00.000Z', note: 'a', by: 'user-a' }),
      e({ qty: 2, ts: '2026-03-10T11:00:00.000Z', note: 'b', by: 'user-b' })
    ]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ qty: 3, count: 2, note: 'a · b', by: 'user-a, user-b' });
    expect(r[0].ts).toBe('2026-03-10T11:00:00.000Z'); // letzte Uhrzeit
  });

  test('Ein- und Ausgänge werden nicht vermischt', () => {
    expect(groupLog([e({ type: 'in' }), e({ type: 'out' })])).toHaveLength(2);
  });

  test('andere Tage, Produkte oder Bereiche bleiben getrennt', () => {
    expect(groupLog([e(), e({ ts: '2026-03-11T10:00:00.000Z' })])).toHaveLength(2);
    expect(groupLog([e(), e({ name: 'Gulasch' })])).toHaveLength(2);
    expect(groupLog([e(), e({ scope: 'stock' })])).toHaveLength(2);
  });

  test('bereits gruppierte Einträge (count) werden korrekt addiert', () => {
    const r = groupLog([e({ qty: 3, count: 3 }), e({ qty: 1 })]);
    expect(r[0]).toMatchObject({ qty: 4, count: 4 });
  });

  test('doppelte Notizen werden nicht wiederholt', () => {
    const r = groupLog([e({ note: 'Größe S' }), e({ note: 'Größe S' })]);
    expect(r[0].note).toBe('Größe S');
  });

  test('neueste zuerst', () => {
    const r = groupLog([
      e({ name: 'a', ts: '2026-03-01T10:00:00.000Z' }),
      e({ name: 'b', ts: '2026-03-09T10:00:00.000Z' })
    ]);
    expect(r.map(x => x.name)).toEqual(['b', 'a']);
  });

  test('verändert die Eingabe nicht', () => {
    const input = [e({ qty: 1 }), e({ qty: 2 })];
    groupLog(input);
    expect(input.map(x => x.qty)).toEqual([1, 2]);
  });
});

describe('Zutaten einfügen (parseIngredients)', () => {
  const stock = [{ id: 's1', name: 'Basmatireis' }, { id: 's2', name: 'Milch' }];

  test('entfernt Mengen und Einheiten', () => {
    const r = parseIngredients('200 g Linsen\n2 Zwiebeln\n1 EL Öl\n0,5 l Milch', []);
    expect(r.map(x => x.name)).toEqual(['Linsen', 'Zwiebeln', 'Öl', 'Milch']);
    expect(r.every(x => x.qty === 1 && x.stockId === '')).toBe(true);
  });

  test('Aufzählungszeichen, Klammern und Zusätze nach dem Komma', () => {
    const r = parseIngredients('- Salz\n• ½ Bund Petersilie (frisch)\nEier, Größe M', []);
    expect(r.map(x => x.name)).toEqual(['Salz', 'Petersilie', 'Eier']);
  });

  test('ordnet Namen aus dem Vorrat zu (Teilübereinstimmung)', () => {
    const r = parseIngredients('250 g Reis\n1 l Milch\n3 Tomaten', stock);
    expect(r[0]).toEqual({ stockId: 's1', name: 'Basmatireis', qty: 1 });
    expect(r[1]).toEqual({ stockId: 's2', name: 'Milch', qty: 1 });
    expect(r[2]).toMatchObject({ stockId: '', name: 'Tomaten' });
  });

  test('Duplikate und Leerzeilen werden ignoriert', () => {
    const r = parseIngredients('Salz\n\nsalz\n  \n2 Salz', []);
    expect(r).toHaveLength(1);
  });

  test('Wörter, die mit einer Einheit beginnen, bleiben unverändert', () => {
    const r = parseIngredients('Gurke\nLauch\nLinsen\nEssig', []);
    expect(r.map(x => x.name)).toEqual(['Gurke', 'Lauch', 'Linsen', 'Essig']);
  });

  test('leere Eingabe', () => {
    expect(parseIngredients('', [])).toEqual([]);
    expect(parseIngredients(null, [])).toEqual([]);
  });
});

describe('Zutaten bereinigen / zuordnen', () => {
  test('cleanIngs verwirft leere Zeilen und rundet Mengen (mind. 1)', () => {
    const r = cleanIngs([
      { stockId: '', name: '', qty: 3 },
      { stockId: '', name: 'Öl', qty: '0,4' },
      { stockId: 's1', name: 'Reis', qty: '2.6' }
    ]);
    expect(r).toEqual([
      { stockId: '', name: 'Öl', qty: 1 },
      { stockId: 's1', name: 'Reis', qty: 3 }
    ]);
  });

  test('resolveStock: per ID, sonst per Name (ohne Groß-/Kleinschreibung)', () => {
    const stock = [{ id: 's1', name: 'Reis' }];
    expect(resolveStock(stock, { stockId: 's1', name: 'egal' }).id).toBe('s1');
    expect(resolveStock(stock, { stockId: '', name: ' reis ' }).id).toBe('s1');
    expect(resolveStock(stock, { stockId: 'x', name: 'Nudeln' })).toBeUndefined();
  });
});
