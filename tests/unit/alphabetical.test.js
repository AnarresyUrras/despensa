import { describe, expect, it } from 'vitest';
import { alphabetical, alphabeticalLabels } from '../../src/utils/alphabetical.js';

describe.each(['de','es','en'])('alphabetical display (%s)', locale => {
  it('orders accents and numbers naturally, breaks equivalent labels by ID, and leaves inputs alone', () => {
    const rows = Object.freeze([{id:'z',name:'Zucker'}, {id:'b',name:'Ápfel 10'}, {id:'c',name:'apfel 2'}, {id:'a',name:'Äpfel 2'}]);
    expect(alphabetical(rows, locale).map(row => row.id)).toEqual(['a','c','b','z']);
    expect(rows.map(row => row.id)).toEqual(['z','b','c','a']);
    expect(alphabeticalLabels(['REWE','NORMA','Kaufland','Lidl'],locale)).toEqual(['Kaufland','Lidl','NORMA','REWE']);
  });
});
it('respects Spanish ñ collation rather than stripping diacritics before comparing', () => {
  expect(alphabeticalLabels(['Ñora','Nuez','Naranja'], 'es')).toEqual(['Naranja','Nuez','Ñora']);
});
