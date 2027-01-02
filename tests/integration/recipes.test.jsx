import { fillCookingCompletion, cancelCookingCompletion } from '../cookingCompletion.jsx';
import { describe, test, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderExpandedInventoryApp as renderApp, state, click, type, goExpandedInventoryTab as goTab } from '../helpers.jsx';

const withIngredients = (ingredients, mealPortions = 0) => ({
  freezerMeals: [{
    id: 'm1', name: 'Linsen', date: '2026-01-01', portions: mealPortions,
    location: 'Großer Gefrierschrank', ingredients
  }]
});
const slots = () => screen.getAllByText('Rezept wählen');
const choose = name => click(screen.getByText(name, { selector: 'b' }).closest('button'));

describe('Kochplan für die Woche', () => {
  test('zwei Plätze; ein vorhandenes Rezept wählen', () => {
    renderApp(withIngredients([]));
    expect(slots()).toHaveLength(2);
    click(slots()[0]);
    choose('Linsen');
    expect(state().cooks).toEqual([
    {
      id: 'cook:1',
      slot: 1,
      mealId: 'm1',
      name: 'Linsen',
      instanceId: expect.any(String)
    }
  ]);
    expect(slots()).toHaveLength(1);
  });

  test('Vergleich mit dem Vorrat: ✓ / ✗ / „nicht im Vorrat“', () => {
    renderApp(withIngredients([
      { stockId: 's1', name: 'Reis', qty: 5 },        // Vorrat 3 -> fehlt
      { stockId: '', name: 'Zwiebeln', qty: 2 }       // nicht im Vorrat
    ]));
    click(slots()[0]);
    choose('Linsen');
    click(screen.getByRole('button', { name: 'Zutaten und Vorrat' }));
    expect(screen.getByText(/✗ Reis ×5 \(Vorrat: 3\)/)).toBeTruthy();
    expect(screen.getByText(/• Zwiebeln ×2 \(nicht im Vorrat\)/)).toBeTruthy();
  });

  test('Rezept deckt der Vorrat vollständig -> grünes Häkchen und nichts auf der Einkaufsliste', () => {
    renderApp(withIngredients([{ stockId: 's1', name: 'Reis', qty: 1 }]));
    click(slots()[0]);
    choose('Linsen');
    click(screen.getByRole('button', { name: 'Zutaten und Vorrat' }));
    expect(screen.getByText(/✓ Reis ×1/)).toBeTruthy();
    expect(state().shopping).toEqual([]);
  });

  test('fehlende Zutaten landen automatisch auf der Einkaufsliste (mit Rezeptname)', () => {
    renderApp(withIngredients([
      { stockId: 's1', name: 'Reis', qty: 5 },
      { stockId: '', name: 'Zwiebeln', qty: 2 }
    ]));
    click(slots()[0]);
    choose('Linsen');
    const s = state().shopping;
    expect(s.find(x => x.id === 'auto:s1')).toMatchObject({ qty: 2, note: 'Rezept: Linsen' });
    expect(s.find(x => x.id === 'rez:zwiebeln')).toMatchObject({ qty: 2 });

    goTab('Einkaufsliste');
    expect(screen.getAllByText(/Rezept: Linsen/, { selector: 'span' })).toHaveLength(2);
  });

  test('Rezept entfernen nimmt die automatischen Einträge wieder von der Liste', () => {
    renderApp(withIngredients([{ stockId: '', name: 'Zwiebeln', qty: 2 }]));
    click(slots()[0]);
    choose('Linsen');
    expect(state().shopping).toHaveLength(1);
    click(screen.getByTitle('Entfernen', { selector: '.cook-card button' }));
    expect(state().shopping).toEqual([]);
  });

  test('„Gekocht“ bucht Zutaten ab (offene zuerst), räumt den Platz und die Liste auf', () => {
    renderApp({
      ...withIngredients([{ stockId: 's1', name: 'Reis', qty: 2 }, { stockId: '', name: 'Zwiebeln', qty: 1 }]),
    });
    click(slots()[0]);
    choose('Linsen');
    click(screen.getByText('Gekocht'));
    fillCookingCompletion('0', '0');

    const s = state();
    expect(s.cooks).toHaveLength(0);
    // Vorrat war closed 2 / opened 1 -> 1 offene + 1 geschlossene verbraucht
    expect([s.stock[0].closed, s.stock[0].opened]).toEqual([1, 0]);
    expect(s.shopping.some(x => x.id === 'rez:zwiebeln')).toBe(false);
    expect(s.freezerLog.some(l => l.scope === 'stock' && l.note === 'Gekocht: Linsen')).toBe(true);
  });

  test('„Gekocht“ mit eingefrorenen Portionen (M und S)', () => {
    renderApp(withIngredients([], 0));
    click(slots()[0]);
    choose('Linsen');
    click(screen.getByText('Gekocht'));
    fillCookingCompletion('3', '1');
    const m = state().freezerMeals[0];
    expect([m.portions, m.small]).toEqual([4, 1]);
  });

  test('„Gekocht“ abbrechen ändert nichts', () => {
    renderApp(withIngredients([{ stockId: 's1', name: 'Reis', qty: 1 }]));
    click(slots()[0]);
    choose('Linsen');
    click(screen.getByText('Gekocht'));
    cancelCookingCompletion();
    expect(state().cooks).toHaveLength(1);
    expect(state().stock[0].closed).toBe(2);
  });

  test('completes planned cooking with missing stock without adding a shopping item', () => {
    renderApp({
      stock: [{ id: 's1', name: 'Reis', location: 'Schrank 1', closed: 1, opened: 0, unit: 'Packungen' }],
      ...withIngredients([{ stockId: 's1', name: 'Reis', qty: 3 }])
    });
    click(slots()[0]);
    choose('Linsen');
    click(screen.getByText('Gekocht'));
    fillCookingCompletion('0', '0');
    expect(globalThis.confirm).not.toHaveBeenCalled();
    expect(state().stock[0].closed).toBe(0);
    expect(state().cooks).toEqual([]);
    expect(state().shopping.some(x => x.name === 'Reis' && !x.auto)).toBe(false);
    expect(screen.getByText(/Gekocht gespeichert.*Nicht aus dem Vorrat abgebucht: Reis ×2/)).toBeTruthy();
  });

  test('Rezept ohne Zutaten: Hinweis und Sprung zum Bearbeiten im Gefrierschrank', () => {
    renderApp(withIngredients([]));
    click(slots()[0]);
    choose('Linsen');
    click(screen.getByText('Zutaten ergänzen'));
    expect(screen.getByText('Bearbeiten', { selector: 'h2' })).toBeTruthy();
  });
});

describe('Neues Rezept', () => {
  test('mit eingefügter Zutatenliste: Vorratsprodukte werden zugeordnet, der Rest steht auf der Liste', async () => {
    renderApp();
    click(slots()[1]);
    click(screen.getByText('Neues Rezept'));
    type(screen.getByPlaceholderText('z. B. Linseneintopf'), 'Reispfanne');
    type(screen.getByPlaceholderText(/200 g Linsen/), '200 g Reis\n2 Zwiebeln\n1 EL Öl');
    click(screen.getByText('Zutaten übernehmen'));
    click(screen.getByText('Rezept speichern und wählen'));

    await waitFor(() => expect(state().cooks).toHaveLength(1));
    const meal = state().freezerMeals.find(m => m.name === 'Reispfanne');
    expect(meal.portions).toBe(0); // Vorlage ohne Portionen
    expect(meal.ingredients.map(i => i.name)).toEqual(['Reis', 'Zwiebeln', 'Öl']);
    expect(meal.ingredients[0].stockId).toBe('s1');
    expect(state().shopping.map(x => x.id).sort()).toEqual(['rez:zwiebeln', 'rez:öl']);
    expect(state().cooks[0]).toMatchObject({ slot: 2, mealId: meal.id });
  });

  test('ohne Namen wird nichts gespeichert', () => {
    renderApp();
    click(slots()[0]);
    click(screen.getByText('Neues Rezept'));
    click(screen.getByText('Rezept speichern und wählen'));
    expect(state().freezerMeals).toHaveLength(2);
  });
});

describe('Zutaten beim erneuten Kochen im Gefrierschrank', () => {
  test('„Neu gekocht“ bucht Zutaten ab', () => {
    renderApp(withIngredients([{ stockId: 's1', name: 'Reis', qty: 2 }]), 'Gefrierschrank');
    click(screen.getByRole('button', { name: 'Details: Linsen' }));
    click(screen.getByText('Neu gekocht'));
    fillCookingCompletion('4', '0');
    expect(state().stock[0]).toMatchObject({ closed: 1, opened: 0 });
    expect(screen.getByText(/Aus dem Vorrat abgebucht: Reis ×2/)).toBeTruthy();
  });

  test('refills a recipe with missing stock without adding a shopping item', () => {
    renderApp(withIngredients([{ stockId: 's1', name: 'Reis', qty: 5 }]), 'Gefrierschrank');
    click(screen.getByRole('button', { name: 'Details: Linsen' }));
    click(screen.getByText('Neu gekocht'));
    fillCookingCompletion('4', '0');
    expect(globalThis.confirm).not.toHaveBeenCalled();
    expect(state().freezerMeals[0]).toMatchObject({ portions: 4, small: 0 });
    expect(state().stock[0]).toMatchObject({ closed: 0, opened: 0 });
    expect(state().shopping.some(x => x.name === 'Reis')).toBe(false);
    expect(screen.getByText(/Gekocht gespeichert.*Nicht aus dem Vorrat abgebucht: Reis ×2/)).toBeTruthy();
  });
});

describe('RECIPE-03 ingredient count (#135)', () => {
  test.each([
    {
      structured: [
        { name: 'Reis', qty: 500, unit: 'g' },
        { name: 'Salz', qty: 5, unit: 'g' }
      ],
      legacy: [{ name: 'Reis', qty: 1, stockId: 's1' }],
      expected: '2 Zutaten'
    },
    {
      structured: [],
      legacy: [{ name: 'Reis', qty: 1, stockId: 's1' }],
      expected: '1 Zutaten'
    },
    {
      structured: [],
      legacy: [],
      expected: 'keine Zutaten'
    }
  ])('displays $expected', ({ structured, legacy, expected }) => {
    renderApp({
      freezerMeals: [{
        id: 'm1', name: 'Linsen', portions: 0,
        date: '2026-01-01',
        location: 'Großer Gefrierschrank',
        ingredients: legacy,
        recipeIngredients: structured
      }]
    });

    click(slots()[0]);

    const recipe = screen.getByText('Linsen', {
      selector: 'b'
    }).closest('button');

    expect(recipe.textContent).toContain(expected);
  });
});
