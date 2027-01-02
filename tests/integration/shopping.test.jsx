import { describe, test, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, state, click, type, field } from '../helpers.jsx';

const open = extra => renderApp(extra, 'Einkaufsliste');
const add = name => {
  type(screen.getByPlaceholderText('Produkt hinzufügen…'), name);
  click(screen.getByText('Hinzufügen'));
};

describe('Einkaufsliste', () => {
  test('Produkt hinzufügen; leerer Name wird ignoriert', () => {
    open();
    add('Milch');
    add('   ');
    expect(state().shopping.map(x => x.name)).toEqual(['Milch']);
  });

  test('Menge mit +/−, nicht unter 1', () => {
    open({ shopping: [{ id: 'x', name: 'Milch', done: false, qty: 1 }] });
    click(screen.getByTitle('Mehr'));
    click(screen.getByTitle('Mehr'));
    expect(state().shopping[0].qty).toBe(3);
    click(screen.getByTitle('Weniger'));
    click(screen.getByTitle('Weniger'));
    click(screen.getByTitle('Weniger'));
    expect(state().shopping[0].qty).toBe(1);
  });

  test('bearbeiten (Name und Menge)', () => {
    open({ shopping: [{ id: 'x', name: 'Milch', done: false, qty: 1 }] });
    click(screen.getByRole('button', { name: 'Milch Aktionen' }));
    click(screen.getByTitle('Bearbeiten'));
    type(field('Produkt'), 'Hafermilch');
    type(field('Menge'), '4');
    click(screen.getByText('Speichern'));
    expect(state().shopping[0]).toMatchObject({ name: 'Hafermilch', qty: 4 });
  });

  test('Abhaken und „Erledigtes aufräumen“', () => {
    open({
      shopping: [
        { id: 'a', name: 'Milch', done: true, qty: 1 },
        { id: 'b', name: 'Brot', done: false, qty: 1 }
      ]
    });
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));
    click(screen.getByText(/Erledigtes aufräumen \(1\)/));
    expect(state().shopping.map(x => x.name)).toEqual(['Brot']);
  });

  test('manuelle Einträge buchen beim Abhaken nichts im Vorrat', () => {
    open({ shopping: [{ id: 'x', name: 'Reis', done: false, qty: 1 }] });
    click(document.querySelector('.check'));
    expect(state().shopping[0].done).toBe(true);
    expect(state().stock[0].closed).toBe(2); // unverändert
  });

  test('automatische Einträge zeigen den Grund und haben keine +/−-Buttons', () => {
    open({
      stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 0, opened: 0, min: 2, unit: 'Packungen' }]
    });
    add('Milch'); // löst die Berechnung aus
    expect(screen.getByText('Mindestbestand', { selector: 'span' })).toBeTruthy();
    const row = screen.getByText(/2× Reis/).closest('.item-row');
    expect(row.querySelector('[title="Mehr"]')).toBeNull();
  });

  test('checking off an automatic item does not register a purchase', () => {
    open({
      stock: [{
        id: 's1',
        name: 'Reis',
        location: 'Schrank 1',
        closed: 0,
        opened: 0,
        min: 3,
        unit: 'Packungen'
      }]
    });

    const row = screen.getByText('3\u00d7 Reis').closest('.item-row');

    click(row.querySelector('.check'));
    click(screen.getByRole('button', { name: /^Erledigt \d+$/ }));

    expect(state().stock[0].closed).toBe(0);
    expect(state().freezerLog).toEqual([]);

    expect(state().shopping.some(
      x => x.checkedFor === 'auto:s1'
    )).toBe(true);

    click(screen.getByRole('button', { name: 'Kauf erfassen' }));
    type(screen.getByLabelText(/Gekaufte Einheiten/), '3');
    click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));

    expect(state().stock[0].closed).toBe(3);

    expect(state().freezerLog.filter(
      x => x.scope === 'stock' && x.note.includes('Eingekauft')
    )).toHaveLength(1);

    expect(state().shopping.some(
      x => x.checkedFor === 'auto:s1'
    )).toBe(false);
  });
});

test('sorts each shopping-status group by product name without changing the saved record order', () => {
  const names = ['Zucker','Äpfel 10','Apfel 2'];
  open({ stock:[], shopping: names.map((name,index)=>({id:'alpha'+index,name,qty:1,done:false})) });
  const buttonNames = () => [...document.querySelectorAll('.shopping-row:not(.completed) .check')].map(button=>button.getAttribute('aria-label'));
  expect(buttonNames()).toEqual(['Apfel 2 abhaken','Äpfel 10 abhaken','Zucker abhaken']);
  expect(state().shopping.map(item=>item.name)).toEqual(names);
  click(screen.getByRole('button',{name:'Äpfel 10 abhaken'}));
  expect(buttonNames()).toEqual(['Apfel 2 abhaken','Zucker abhaken']);
  expect(state().shopping.find(item=>item.id==='alpha1').done).toBe(true);
});
