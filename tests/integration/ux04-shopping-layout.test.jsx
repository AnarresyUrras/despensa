import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';
import { ShoppingView } from '../../src/features/shopping/ShoppingView.jsx';

const item = { id: 'm1', name: 'Fictional oats', qty: 2, done: false };
const linked = { id: 'auto:s1', name: 'Fictional rice', qty: 3, auto: true, stockId: 's1', done: false };

function renderShopping(overrides = {}) {
  const props = {
    items: [item, linked], doneCount: 0, shoppingName: '', setShoppingName: vi.fn(),
    isEditing: () => false, mutationBusy: false, addShopping: vi.fn(), toggleShopping: vi.fn(),
    changeQty: vi.fn(), registerReviewedShoppingPurchase: vi.fn(), onScanReceipt: vi.fn(),
    deleteItem: vi.fn(), startEdit: vi.fn(), ...overrides
  };
  return { props, ...render(<ShoppingView {...props}/>) };
}

describe('UX-04 responsive shopping layout and guards', () => {
  it('keeps progress and add before the list, with one receipt entry above the list in document order', () => {
    const { container } = renderShopping();
    const progress = screen.getByRole('region', { name: 'Einkaufsübersicht' });
    const add = screen.getByRole('textbox', { name: 'Produkt hinzufügen' }).closest('form');
    const list = container.querySelector('.shopping-list-panel');
    const receipt = screen.getByRole('region', { name: 'Einkauf erfassen' });
    expect(within(progress).getByRole('progressbar')).toBeTruthy();
    expect(within(add).getByRole('button', { name: 'Hinzufügen' })).toBeTruthy();
    expect(within(list).getByRole('searchbox', { name: 'Liste durchsuchen' })).toBeTruthy();
    expect(within(list).getAllByRole('button', { name: / abhaken$/ })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Kassenbon scannen' })).toHaveLength(1);
    expect(within(receipt).getByRole('button', { name: 'Kassenbon scannen' })).toBeTruthy();
    for (const [first, second] of [[receipt, progress], [progress, add], [add, list]]) {
      expect(Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    }
  });

  it('keeps the compact add and receipt actions accessible and connected to their callbacks', () => {
    const { props } = renderShopping();
    fireEvent.submit(screen.getByRole('textbox', { name: 'Produkt hinzufügen' }).closest('form'));
    expect(props.addShopping).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Kassenbon scannen' }));
    expect(props.onScanReceipt).toHaveBeenCalledTimes(1);
  });

  it('disables mutation controls while busy and never invokes their callbacks', () => {
    const { props } = renderShopping({ mutationBusy: true });
    const actions = [
      ['Fictional oats abhaken', props.toggleShopping],
      ['Fictional oats Menge erhöhen', props.changeQty],
      ['Fictional oats Aktionen', props.startEdit],
      ['Kauf erfassen', props.registerReviewedShoppingPurchase],
      ['Kassenbon scannen', props.onScanReceipt],
      ['Wird gespeichert…', props.addShopping]
    ];
    for (const [name, callback] of actions) {
      const button = name === 'Kauf erfassen' ? within(screen.getByRole('button', { name: 'Fictional rice Aktionen' }).closest('.shopping-row')).getByRole('button', { name }) : screen.getByRole('button', { name });
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
      expect(callback).not.toHaveBeenCalled();
    }
  });

  it('does not open a receipt or confirm an unready purchase', () => {
    const { props } = renderShopping({ receiptDisabled: true, items: [{ ...linked, purchaseReady: false }] });
    const receipt = screen.getByRole('button', { name: 'Kassenbon scannen' });
    const confirm = screen.getByRole('button', { name: 'Kauf erfassen' });
    expect(receipt.disabled).toBe(true);
    expect(confirm.disabled).toBe(true);
    fireEvent.click(receipt);
    fireEvent.click(confirm);
    expect(props.onScanReceipt).not.toHaveBeenCalled();
    expect(props.registerReviewedShoppingPurchase).not.toHaveBeenCalled();
  });
});


describe.each([
  ['de','Einkauf planen','Foto oder PDF','Erledigt 1'],
  ['es','Planificar compra','Foto o PDF','Completados 1'],
  ['en','Plan shopping','Photo or PDF','Completed 1']
])('shopping planning and receipt controls (%s)', (lang, planLabel, formatLabel, doneLabel) => {
  it('groups optional planning independently of receipt and visible shortage warnings', () => {
    const completed = { ...item, done: true };
    const { container } = renderShopping({
      t: i18n.forLocale(lang).t, formats: createLocaleFormatters(lang),
      items: [completed, linked], doneCount: 1,
      purchaseData: { storageVersion: 2, householdId: 'home', stock: [], shopping: [completed, linked] },
      optimizerContext: { householdId: 'home', enabled: false },
      forecastContext: { householdId: 'home', enabled: false },
      physicalShortages: [{ name: 'Fictional beans', qty: 100, unit: 'g', recipes: ['Fictional stew'] }]
    });
    const plan = screen.getByText(planLabel, { selector: 'summary' }).parentElement;
    expect(plan.open).toBe(false);
    expect(plan.querySelector('.shopping-forecast')).toBeTruthy();
    expect(plan.querySelector('.shopping-optimizer')).toBeTruthy();
    expect(screen.getByText(formatLabel)).toBeTruthy();
    expect(container.querySelector('.shopping-shortages').closest('details')).toBeNull();
    expect(screen.getByRole('button', { name: doneLabel }).getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: doneLabel }));
    expect(screen.getByRole('button', { name: doneLabel }).getAttribute('aria-expanded')).toBe('true');
  });
});
