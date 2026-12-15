import { describe, test, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderApp, click, goExpandedInventoryTab as goTab, mealCard, buttonIn } from '../helpers.jsx';

const stat = name => screen.getByText(name, { selector: '.stat span' }).closest('.stat');
const preview = () => within(screen.getByText('Offene Einkaufsliste', { selector: 'h2' }).closest('section'));

describe('Dashboard navigation (ARCH-04)', () => {
  test('updates dashboard summaries after inventory and freezer changes', () => {
    renderApp({}, 'Übersicht');
    expect(stat('Erfasste Produkte').textContent).toContain('ca. 3 Einheiten');
    expect(stat('Eingefrorene Portionen').querySelector('b').textContent).toBe('7');
    goTab('Vorrat');
    click(screen.getByTitle('Geschlossene Packung verbrauchen'));
    goTab('Gefrierschrank');
    click(buttonIn(mealCard('Linsen'), 'Details'));
    click(buttonIn(mealCard('Linsen'), '1 entnehmen'));
    goTab('Übersicht');
    expect(stat('Erfasste Produkte').textContent).toContain('ca. 2 Einheiten');
    expect(stat('Eingefrorene Portionen').querySelector('b').textContent).toBe('6');
  });

  test('limits the open shopping preview and updates it after completing an item', () => {
    const shopping = Array.from({ length: 6 }, (_, i) => ({
      id: `test-item-${i + 1}`, name: `Test Product ${i + 1}`, qty: 1, done: false
    }));
    shopping.push({ id: 'test-completed', name: 'Test Completed', qty: 1, done: true });
    renderApp({ shopping }, 'Übersicht');
    expect(stat('Einkaufsliste').querySelector('b').textContent).toBe('6');
    expect(preview().getAllByText(/^Test Product \d$/)).toHaveLength(5);
    expect(preview().queryByText('Test Product 6')).toBeNull();
    expect(preview().queryByText('Test Completed')).toBeNull();
    goTab('Einkaufsliste');
    click(screen.getByText('Test Product 1').closest('.item-row').querySelector('.check'));
    goTab('Übersicht');
    expect(stat('Einkaufsliste').querySelector('b').textContent).toBe('5');
    expect(preview().queryByText('Test Product 1')).toBeNull();
    expect(preview().getByText('Test Product 6')).toBeTruthy();
  });
});
