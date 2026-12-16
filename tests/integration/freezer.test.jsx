import { fillCookingCompletion, cancelCookingCompletion } from '../cookingCompletion.jsx';
import { describe, test, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderExpandedInventoryApp as renderApp, state, click, type, field, mealCard, buttonIn, isoDay } from '../helpers.jsx';

const openFreezer = extra => renderApp(extra, 'Gefrierschrank');
const cards = () => document.querySelectorAll('.meal-grid .meal-card');

describe('Gefrierschrank: Kartenansicht und Formular', () => {
  test('Gerichte erscheinen als Karten in einem Raster', () => {
    openFreezer();
    expect(cards()).toHaveLength(2);
  });

  test('das Formular „Zubereitung erfassen“ ist zu, bis man + drückt, und schließt nach dem Speichern', async () => {
    openFreezer();
    expect(screen.queryByPlaceholderText('z. B. Linseneintopf')).toBeNull();

    click(screen.getByText('Zubereitung erfassen'));
    type(screen.getByPlaceholderText('z. B. Linseneintopf'), 'Bolognese');
    click(screen.getByText('Gericht speichern'));

    await waitFor(() => expect(cards()).toHaveLength(3));
    expect(screen.queryByPlaceholderText('z. B. Linseneintopf')).toBeNull();
    const m = state().freezerMeals.find(x => x.name === 'Bolognese');
    expect(m.portions).toBe(1);
    expect(state().freezerLog.some(l => l.name === 'Bolognese' && l.type === 'in')).toBe(true);
  });

  test('das Formular lässt sich über „Schließen“ wieder einklappen', () => {
    openFreezer();
    click(screen.getByText('Zubereitung erfassen'));
    click(screen.getByText('Schließen'));
    expect(screen.queryByPlaceholderText('z. B. Linseneintopf')).toBeNull();
  });

  test('Fotos/PDF-Felder sind im Formular vorhanden', () => {
    openFreezer();
    click(screen.getByText('Zubereitung erfassen'));
    expect(screen.getByText(/Foto der Rezept \(optional\)/)).toBeTruthy();
    expect(screen.getByText(/Rezept als PDF \(optional\)/)).toBeTruthy();
  });
});

describe('Gefrierschrank: Portionen', () => {
  test('„1 entnehmen“ und „Hinzufügen“ ändern die Portionen und werden protokolliert', () => {
    openFreezer({ freezerMeals: [{ id: 'm1', name: 'Linsen', date: isoDay(-5), portions: 3, location: 'Großer Gefrierschrank' }] });
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(buttonIn(mealCard('Linsen'), '1 entnehmen'));
    expect(state().freezerMeals[0].portions).toBe(2);
    click(buttonIn(mealCard('Linsen'), '1 M-Portion hinzufügen'));
    expect(state().freezerMeals[0].portions).toBe(3);
    expect(state().freezerLog.filter(l => l.name === 'Linsen')).toHaveLength(2); // out + in
  });

  test('die letzte Portion wird als „Letzte Portion“ protokolliert und das Gericht bleibt erhalten', () => {
    openFreezer({ freezerMeals: [{ id: 'm1', name: 'Linsen', date: isoDay(-5), portions: 1, location: 'Großer Gefrierschrank' }] });
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(buttonIn(mealCard('Linsen'), '1 entnehmen'));
    expect(state().freezerMeals).toHaveLength(1);
    expect(state().freezerMeals[0].portions).toBe(0);
    expect(state().freezerLog[0].note).toContain('Letzte Portion');
    expect(screen.getAllByText('Leer').length).toBeGreaterThan(0);
  });

  test('leere Gerichte stehen am Ende, die Filter Vorrätig/Leer funktionieren', () => {
    openFreezer({
      freezerMeals: [
        { id: 'a', name: 'Aaa leer', date: '2026-01-01', portions: 0, location: 'Großer Gefrierschrank' },
        { id: 'b', name: 'Bbb voll', date: '2026-02-01', portions: 2, location: 'Großer Gefrierschrank' }
      ]
    });
    const names = () => [...document.querySelectorAll('.meal-card .plan-name')].map(e => e.textContent);
    expect(names()).toEqual(['Bbb voll', 'Aaa leer']);

    click(screen.getByText('Vorrätig'));
    expect(names()).toEqual(['Bbb voll']);
    click(screen.getByText(/^Leer \(1\)$/));
    expect(names()).toEqual(['Aaa leer']);
  });

  test('„Neu gekocht“: Portionen eintragen, Datum = heute, Gericht bleibt erhalten', () => {
    openFreezer({ freezerMeals: [{ id: 'm1', name: 'Linsen', date: '2026-01-01', portions: 0, location: 'Großer Gefrierschrank' }] });
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(screen.getByText('Neu gekocht'));
    fillCookingCompletion('6', '0');
    const m = state().freezerMeals[0];
    expect([m.portions, m.small, m.date]).toEqual([6, 0, isoDay(0)]);
    expect(screen.queryByText('Neu gekocht')).toBeNull();
  });

  test('„Neu gekocht“ abbrechen ändert nichts', () => {
    openFreezer({ freezerMeals: [{ id: 'm1', name: 'Linsen', date: '2026-01-01', portions: 0, location: 'Großer Gefrierschrank' }] });
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(screen.getByText('Neu gekocht'));
    cancelCookingCompletion();
    expect(state().freezerMeals[0].portions).toBe(0);
  });

  test('Löschen entfernt das Gericht erst nach Bestätigung', () => {
    openFreezer();
    globalThis.confirm.mockReturnValueOnce(false);
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(mealCard('Linsen').querySelector('[title="Gericht löschen"]'));
    expect(state().freezerMeals).toHaveLength(2);
    click(mealCard('Linsen').querySelector('[title="Gericht löschen"]'));
    expect(state().freezerMeals.map(m => m.name)).toEqual(['Gulasch']);
  });
});

describe('Gefrierschrank: Bewegungen (gruppiert)', () => {
  test('mehrfaches Entnehmen am selben Tag ergibt EINEN Eintrag mit Summe', () => {
    openFreezer();
    click(buttonIn(mealCard('Linsen'), 'Details'));
    const take = () => click(buttonIn(mealCard('Linsen'), '1 entnehmen'));
    take(); take(); take();

    const log = state().freezerLog.filter(l => l.name === 'Linsen');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ qty: 3, count: 3, type: 'out' });

    click(screen.getByText(/Bewegungen \(/));
    expect(screen.getByText('−3')).toBeTruthy();
    expect(screen.getByText(/3 Buchungen/)).toBeTruthy();
  });

  test('alte, nicht gruppierte Einträge werden in der Ansicht zusammengefasst', () => {
    const ts = new Date().toISOString();
    openFreezer({
      freezerLog: [
        { id: 'a', ts, scope: 'freezer', type: 'out', name: 'Linsen', qty: 1, unit: 'Portionen', location: 'x' },
        { id: 'b', ts, scope: 'freezer', type: 'out', name: 'Linsen', qty: 2, unit: 'Portionen', location: 'x' },
        { id: 'c', ts, scope: 'freezer', type: 'in', name: 'Linsen', qty: 4, unit: 'Portionen', location: 'x' }
      ]
    });
    click(screen.getByText(/Bewegungen \(2\)/));
    expect(screen.getByText('−3')).toBeTruthy();
    expect(screen.getByText('+4')).toBeTruthy();
  });

  test('Suche filtert Bewegungen', () => {
    openFreezer();
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(buttonIn(mealCard('Linsen'), '1 entnehmen'));
    click(buttonIn(mealCard('Gulasch'), 'Details'));
    click(buttonIn(mealCard('Gulasch'), '1 entnehmen'));
    click(screen.getByText(/Bewegungen \(/));
    type(screen.getByPlaceholderText('Gericht suchen…'), 'gulasch');
    expect(screen.getByText('Gulasch')).toBeTruthy();
    expect(screen.queryByText('Linsen')).toBeNull();
  });
});

describe('Gefrierschrank: Portionsgrößen M / S', () => {
  const addChili = async (m, s) => {
    click(screen.getByText('Zubereitung erfassen'));
    type(screen.getByPlaceholderText('z. B. Linseneintopf'), 'Chili');
    type(field('Portionen M (normal)'), String(m));
    type(field('Portionen S (klein)'), String(s));
    click(screen.getByText('Gericht speichern'));
    await waitFor(() => expect(screen.getByText('Chili', { selector: 'b.plan-name' })).toBeTruthy());
  };

  test('ein Datensatz, Größen werden auf der Karte angezeigt', async () => {
    openFreezer();
    await addChili(3, 1);
    const chili = state().freezerMeals.filter(m => m.name === 'Chili');
    expect(chili).toHaveLength(1);
    expect([chili[0].portions, chili[0].small]).toEqual([4, 1]);
    expect(screen.getByText('3× M · 1× S')).toBeTruthy();
  });

  test('ohne S-Portionen wird keine Größe angezeigt', async () => {
    openFreezer();
    await addChili(2, 0);
    expect(screen.queryByText(/× S/)).toBeNull();
  });

  test('bei gemischten Größen: getrennte Entnehmen-Buttons; Größe steht im Protokoll', async () => {
    openFreezer();
    await addChili(3, 1);
    click(buttonIn(mealCard('Chili'), 'Details'));
    click(screen.getByText('1 S entnehmen').closest('button'));
    const m = state().freezerMeals.find(x => x.name === 'Chili');
    expect([m.portions, m.small]).toEqual([3, 0]);
    expect(screen.queryByText(/× S/)).toBeNull();
    expect(state().freezerLog.some(l => l.name === 'Chili' && l.note.includes('Größe S'))).toBe(true);
  });

  test('„+ S“ fügt eine kleine Portion hinzu', () => {
    openFreezer();
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(buttonIn(mealCard('Linsen'), '1 S-Portion hinzufügen'));
    const m = state().freezerMeals.find(x => x.name === 'Linsen');
    expect([m.portions, m.small]).toEqual([4, 1]);
    expect(screen.getByText('3× M · 1× S')).toBeTruthy();
  });

  test('„alle S“, wenn nur kleine Portionen übrig sind', () => {
    openFreezer({ freezerMeals: [{ id: 'm1', name: 'Linsen', date: '2026-01-01', portions: 2, small: 2, location: 'Großer Gefrierschrank' }] });
    expect(screen.getByText('alle S (klein)')).toBeTruthy();
  });

  test('Bearbeiten teilt „Portionen“ in M und S und speichert die Summe', () => {
    openFreezer({ freezerMeals: [{ id: 'm1', name: 'Linsen', date: '2026-01-01', portions: 3, small: 1, location: 'Großer Gefrierschrank' }] });
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(screen.getByTitle('Bearbeiten'));
    expect(field('Portionen M (normal)').value).toBe('2');
    expect(field('Portionen S (klein)').value).toBe('1');
    type(field('Portionen M (normal)'), '4');
    click(screen.getByText('Speichern'));
    const m = state().freezerMeals[0];
    expect([m.portions, m.small]).toEqual([5, 1]);
    expect(state().freezerLog.some(l => l.note.includes('Korrektur'))).toBe(true);
  });

  test('„Neu gekocht“ erfasst M und S im Dialog', () => {
    openFreezer({ freezerMeals: [{ id: 'm1', name: 'Linsen', date: '2026-01-01', portions: 0, location: 'Großer Gefrierschrank' }] });
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(screen.getByText('Neu gekocht'));
    fillCookingCompletion('3', '2');
    const m = state().freezerMeals[0];
    expect([m.portions, m.small]).toEqual([5, 2]);
    expect(screen.getByText('3× M · 2× S')).toBeTruthy();
  });
});
