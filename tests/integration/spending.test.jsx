import { describe, test, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, state, click, type, isoDay } from '../helpers.jsx';

const buy = (shop, price, over = {}) => ({
  id: 'p-' + shop + price, date: isoDay(0), shop, name: 'X', qty: 1, price, usual: 0, saving: 0, ...over
});
const bg = () => [...document.querySelectorAll('span, div')].map(e => e.style.background).filter(Boolean).join(' | ');

describe('Ausgaben', () => {
  test('Supermarktfarben im Diagramm: Rewe rot, Kaufland granat, Norma gelb, Lidl/Aldi blau', () => {
    renderApp({
      purchases: [buy('Rewe', 10), buy('Kaufland', 7), buy('Norma', 5), buy('Lidl', 3), buy('Aldi', 2)]
    }, 'Ausgaben');
    click(screen.getByRole('button', { name: 'Analyse', exact: true }));
    const colors = bg();
    expect(colors).toMatch(/211, 47, 47|#d32f2f/i); // Rewe
    expect(colors).toMatch(/123, 30, 58|#7b1e3a/i); // Kaufland
    expect(colors).toMatch(/249, 200, 0|#f9c800/i); // Norma
    expect(colors).toMatch(/21, 101, 192|#1565c0/i); // Lidl / Aldi
  });

  test('Legende: Farbfeld neben jedem Supermarkt in „Nach Supermarkt“', () => {
    renderApp({ purchases: [buy('Rewe', 10), buy('Norma', 5)] }, 'Ausgaben');
    click(screen.getByRole('button', { name: 'Analyse', exact: true }));
    const box = screen.getByText('Nach Supermarkt').parentElement;
    const swatches = [...box.querySelectorAll('.ux07-shop-dot')];
    expect(swatches).toHaveLength(2);
    // größter Betrag zuerst
    expect(box.textContent.indexOf('Rewe')).toBeLessThan(box.textContent.indexOf('Norma'));
  });

  test('Summe und Ersparnis des Monats', () => {
    renderApp({
      purchases: [buy('Rewe', 10, { qty: 2, saving: 1.5 }), buy('Lidl', 5, { saving: 0.5 })]
    }, 'Ausgaben');
    expect(document.querySelector('.ux07-purchase-overview').textContent).toContain('25,00');
    click(screen.getByRole('button', { name: 'Analyse', exact: true }));
    const stats = document.querySelector('.stats').textContent.replace(/\s/g, ' ');
    expect(stats).toContain('25,00 €');   // 10*2 + 5
    expect(stats).toContain('2,00 €');    // 1,5 + 0,5
    expect(stats).toContain('2 Einkäufe');
  });

  test('freien Einkauf erfassen', () => {
    renderApp({}, 'Ausgaben');
    click(screen.getByRole('button', { name: 'Einkauf erfassen' }));
    type(screen.getByPlaceholderText('z. B. 54,30'), '54,30');
    type(screen.getByPlaceholderText('z. B. Wocheneinkauf'), 'Wocheneinkauf');
    click(screen.getByText('Einkauf speichern'));
    expect(state().purchases[0]).toMatchObject({ price: 54.3, qty: 1, name: 'Wocheneinkauf', shop: 'Rewe', saving: 0 });
  });

  test('ohne Betrag wird nichts gespeichert', () => {
    renderApp({}, 'Ausgaben');
    click(screen.getByRole('button', { name: 'Einkauf erfassen' }));
    click(screen.getByText('Einkauf speichern'));
    expect(state().purchases).toHaveLength(0);
  });

  test('Monat wechseln blendet andere Monate aus', () => {
    renderApp({ purchases: [buy('Rewe', 10)] }, 'Ausgaben');
    expect(screen.getAllByText('Rewe').length).toBeGreaterThan(0);
    click(screen.getByRole('button', { name: 'Vorheriger Monat' }));
    expect(screen.getByText('In diesem Monat wurde noch nichts erfasst.')).toBeTruthy();
  });

  test('Einkauf löschen', () => {
    renderApp({ purchases: [buy('Rewe', 10)] }, 'Ausgaben');
    click(screen.getByTitle('Löschen'));
    expect(state().purchases).toHaveLength(0);
  });
});
