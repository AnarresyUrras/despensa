import { afterEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createI18n, createLocaleFormatters, i18n } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { OffersView } from '../../src/features/catalog/OffersView.jsx';
import { projectNormalizedOffers, observeNormalizedOffer } from '../../src/features/catalog/normalizedOffers.js';
import { createCatalogActions } from '../../src/features/catalog/catalogActions.js';
import { lastPrice, shopsOf, verdictFor } from '../../src/features/catalog/priceRules.js';
import { createBarcodeActions } from '../../src/features/inventory/barcodeActions.js';
import { createPurchaseActions } from '../../src/features/spending/purchaseActions.js';
import { lookupEan } from '../../src/services/openFoodFacts.js';

vi.mock('../../src/services/openFoodFacts.js', () => ({ lookupEan: vi.fn() }));

const en = { catalog: {
  'heading.title': 'Offers and prices',
  'list.label': 'Tracked products',
  'list.search': 'Search products',
  'filter.target': 'Low price ({count})',
  'comparison.label': 'Compare by retailer',
  'comparison.unitPrice': 'Unit price',
  'purchase.boughtAt': 'Bought at {shop}',
  'rating.good': 'Good price',
  'field.name': 'Product name',
  'field.location': 'Default location',
  'validation.location': 'Choose an existing, unambiguous location.',
  'action.remove': 'Stop tracking {name}?',
  'purchase.quantity': 'How many packs of {name} from {shop}?',
  'purchase.saved': 'Added {count} of {name} from {shop}.',
  'scan.lookup': 'Looking up {code}…',
  'scan.notFound': 'No result for {code}.'
} };
const locale = {
  t: createI18n({ de, en }, { strict: true }).forLocale('en-US').t,
  formats: createLocaleFormatters('en-US')
};
const shop = 'Retailer {shop}';
const observation = Object.freeze({ date: '2026-01-03', price: 4.5, size: 500, shop });
const product = Object.freeze({
  id: 'product-1', name: 'User product {name}', unit: 'g', packSize: 500,
  usualPrice: 5, targetPrice: 4, bestPrice: 4.5, defaultLocation: 'User cabinet {name}',
  priceHistory: Object.freeze([observation])
});
const locations = [{ id: 'location-1', name: product.defaultLocation }];
const fixture = extra => {
  const props = {
    ...locale, catalogForm: { name: '', unit: 'g' }, setCatalogForm: vi.fn(), locations,
    catalogCount: 2, catalogView: [
      product,
      { ...product, id: 'product-2', name: 'Unseen product', priceHistory: [] }
    ],
    searchBox: (placeholder, t) => <input placeholder={placeholder} aria-label={t('catalog.list.search')}/>,
    isEditing: () => false, shopsOf: () => [shop], lastPrice, verdictFor,
    offerStock: () => 1.5, openHistory: {}, offerPrice: {}, cancelEdit: vi.fn(),
    buyProduct: vi.fn(), startEdit: vi.fn(), saveCatalog: vi.fn(), ...extra
  };
  render(<OffersView {...props}/>);
  return props;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('I18N-07 catalog and offers', () => {
  test('localizes comparisons, mobile labels, prices and dates without changing the observation or offer criteria', () => {
    const { buyProduct } = fixture();
    expect(screen.getByRole('heading', { name: 'Offers and prices' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Search products' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Historisch günstige Preise (1)' })).toBeTruthy();
    const row = within(screen.getByRole('table', { name: 'Compare by retailer' })).getByRole('row', { name: /Retailer/ });
    expect(within(row).getByRole('rowheader').textContent).toBe(shop);
    expect(within(row).getByText('€4.50')).toBeTruthy();
    expect(within(row).getByText('€9.00 / kg').getAttribute('data-label')).toBe('Unit price');
    expect(within(row).getByText('1/3/2026')).toBeTruthy();
    expect(within(row).getByText('★ Good price').getAttribute('data-tone')).toBe('good');
    expect(screen.getByRole('region', { name: 'Details: ' + product.name })).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Bought at ' + shop }));
    expect(buyProduct).toHaveBeenCalledExactlyOnceWith(product, shop, observation);
    fireEvent.click(screen.getByRole('button', { name: 'Historisch am Zielpreis (0)' }));
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('Keine Produkte gefunden.')).toBeTruthy();
  });

  test('translates form controls with German fallback and keeps stored location and unit values', () => {
    const { saveCatalog } = fixture({ isEditing: id => id === product.id });
    expect(screen.getByLabelText('Product name').value).toBe(product.name);
    const location = screen.getByLabelText('Default location');
    expect(location.value).toBe('location-1');
    expect(within(location).getByRole('option', { name: product.defaultLocation }).value).toBe('location-1');
    expect(screen.getByLabelText('Einheit').value).toBe('g');
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(saveCatalog).toHaveBeenCalledOnce();
    expect(saveCatalog.mock.calls[0][0]).toBe(product.id);
    expect(saveCatalog.mock.calls[0][1]).toMatchObject({ name: product.name, defaultLocationId: 'location-1', unit: 'g' });
  });

  test('localizes catalog validation and confirmation without redirecting invalid locations', () => {
    const setMessage = vi.fn();
    const update = vi.fn();
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const actions = createCatalogActions({
      ...locale, catalogForm: { name: product.name, usual: '5', defaultLocationId: 'wrong-location' },
      dataRef: { current: { categories: locations } }, update, setMessage
    });
    expect(actions.addCatalog({ preventDefault() {} })).toBe(false);
    expect(actions.saveCatalog(product.id, { defaultLocationId: 'wrong-location' })).toBe(false);
    expect(setMessage.mock.calls).toEqual([
      ['Choose an existing, unambiguous location.'],
      ['Choose an existing, unambiguous location.']
    ]);
    actions.deleteCatalog(product);
    expect(confirm).toHaveBeenCalledExactlyOnceWith('Stop tracking ' + product.name + '?');
    expect(update).not.toHaveBeenCalled();
  });

  test('localizes purchase prompts without modifying workflow arguments', () => {
    const prompt = vi.fn(() => '2');
    vi.stubGlobal('prompt', prompt);
    const setMessage = vi.fn();
    const runInventoryWorkflow = vi.fn((_operation, _payload, afterSave) => afterSave());
    const { buyProduct } = createPurchaseActions({ ...locale, supabase: {}, runInventoryWorkflow, setMessage });
    buyProduct(product, shop, observation);
    expect(prompt).toHaveBeenCalledExactlyOnceWith('How many packs of ' + product.name + ' from ' + shop + '?', '1');
    expect(runInventoryWorkflow.mock.calls[0].slice(0, 2)).toEqual([
      'register_purchase', { productId: product.id, shop, qty: 2, observation }
    ]);
    expect(setMessage).toHaveBeenCalledExactlyOnceWith('Added 2 of ' + product.name + ' from ' + shop + '.');
  });

  test('localizes catalog scan prompts and preserves scanned values and external names', async () => {
    const setMessage = vi.fn();
    const setCatalogForm = vi.fn();
    const ean = '0123456789012';
    const { handleScan } = createBarcodeActions({
      ...locale, scanTarget: 'catalog', captureScope: () => 1, isCurrentScope: () => true,
      setScanTarget: vi.fn(), setMessage, setCatalogForm, dataRef: { current: { stock: [], categories: locations } }
    });
    lookupEan.mockResolvedValueOnce(null).mockResolvedValueOnce({ name: product.name, size: 500, unit: 'g' });
    await handleScan(ean);
    expect(setMessage.mock.calls).toEqual([['Looking up ' + ean + '…'], ['No result for ' + ean + '.']]);
    await handleScan(ean);
    expect(setMessage).toHaveBeenLastCalledWith('Vorschlag von Open Food Facts – bitte Angaben prüfen.');
    expect(setCatalogForm.mock.calls.at(-1)[0]({ defaultLocationId: 'location-1' })).toMatchObject({
      ean, name: product.name, size: '500', unit: 'g', defaultLocationId: 'location-1'
    });
  });
});


test('does not turn a derived usual price into a manual price when correcting an existing product', () => {
  const id = 'product-00000000-0000-4000-8000-000000000001';
  const raw = { id, name: 'Fictional beverage', packSize: 330, packUnit: 'ml', ean: '',
    defaultLocationId: locations[0].id, categoryId: null, stockUnit: 'packages' };
  const observation = { productId: id, key: 'paid-1', date: '2026-03-16', retailer: { label: 'Fixture market' },
    source: 'purchase', kind: 'regular', amountCents: 230, packSize: 330, packUnit: 'ml', packageCount: 1 };
  const [row] = projectNormalizedOffers([raw], new Map(), [observation]);
  expect(row.usualPrice).toBe(2.3);
  const stock = { id: 'stock-1', productId: id, closed: 2, opened: 1, openedRemaining: 200 };
  const runInventoryWorkflow = vi.fn((_action, _payload, done) => { done(); return true; });
  const setEditing = vi.fn();
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  const data = { storageVersion: 2, householdId: 'fixture-household', stock: [stock] };
  const dependencies = { dataRef: { current: data }, normalizedOffers: { ready: true, locations, refresh: vi.fn() },
    editing: { id, observed: observeNormalizedOffer(row) }, setEditing, setMessage: vi.fn(), runInventoryWorkflow };
  const { saveCatalog } = createCatalogActions(dependencies);
  fixture({ normalizedData: data, catalogView: [row], isEditing: selected => selected === id, saveCatalog });
  const size = screen.getByLabelText('Packungsgröße');
  expect(screen.getByLabelText('Üblicher Preis (€)').value).toBe('');
  expect(screen.getByLabelText('Zielpreis (€)').value).toBe('');
  fireEvent.change(size, { target: { value: '100' } });
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(screen.getByRole('alert').textContent).toContain('Restmenge');
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
  fireEvent.change(size, { target: { value: '500' } });
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
  expect(runInventoryWorkflow).toHaveBeenCalledTimes(1);
  expect(runInventoryWorkflow.mock.calls[0].slice(0, 2)).toEqual(['mutate_normalized_catalog_offer', {
    id, product: { ...raw, packSize: 500 }, expectedProduct: raw,
    expectedOffer: null, offer: null, expectedStocks: [stock]
  }]);
  expect(setEditing).toHaveBeenCalledWith(null);
  expect(dependencies.normalizedOffers.refresh).toHaveBeenCalledOnce();
});

test('selects and saves the usual-price supermarket from the Spanish edit form without a purchase', () => {
  const id = 'product-00000000-0000-4000-8000-000000000022';
  const raw = { id, name: 'Fictional beans', packSize: 400, packUnit: 'g', ean: '',
    defaultLocationId: locations[0].id, categoryId: null, stockUnit: 'packages' };
  const oldOffer = { usualCents: 500, targetCents: 300, observations: [] };
  const [row] = projectNormalizedOffers([raw], new Map([[id, oldOffer]]), []);
  const data = { storageVersion: 2, householdId: 'fixture-household', stock: [],
    retailers: [{ id:'retailer-fake', name:'Fixture local market', aliases: [] }] };
  const runInventoryWorkflow = vi.fn((_action, _payload, done) => { done(); return true; });
  const spanish = { t: i18n.forLocale('es-ES').t, formats: createLocaleFormatters('es-ES') };
  const setEditing = vi.fn();
  const { saveCatalog } = createCatalogActions({ ...spanish, dataRef: { current: data },
    normalizedOffers: { ready: true, locations, refresh: vi.fn() },
    editing: { id, observed: observeNormalizedOffer(row) }, setEditing, setMessage: vi.fn(),
    runInventoryWorkflow });
  const common = { ...spanish, catalogView: [row], shopsOf, normalizedData: data, saveCatalog };
  fixture({ ...common, isEditing: selected => selected === id });
  const field = screen.getByLabelText('Supermercado del precio habitual');
  expect(field.value).toBe('');
  expect(within(field).getByRole('option', {name:'Fixture local market'})).toBeTruthy();
  expect(within(field).getByRole('option', {name:'Lidl'})).toBeTruthy();
  expect(within(field).queryByRole('option', {name:'Andere'})).toBeNull();
  fireEvent.change(field, {target:{value:'Fixture local market'}});
  fireEvent.click(screen.getByRole('button',{name:'Guardar'}));
  expect(runInventoryWorkflow).toHaveBeenCalledOnce();
  const [action, payload] = runInventoryWorkflow.mock.calls[0];
  expect(action).toBe('mutate_normalized_catalog_offer');
  expect(payload.offer).toEqual({ ...oldOffer, usualRetailer:'Fixture local market' });
  expect(payload.product).toEqual(raw);
  expect(setEditing).toHaveBeenLastCalledWith(null);
});

test('tracked reference retailer appears in the list, detail and supermarket row, not as a recorded price', () => {
  const id = 'product-00000000-0000-4000-8000-000000000022';
  const raw = { id, name: 'Fictional beans', packSize: 400, packUnit: 'g', ean: '',
    defaultLocationId: locations[0].id, categoryId: null, stockUnit: 'packages' };
  const [row] = projectNormalizedOffers([raw], new Map([[id, { usualCents: 500, targetCents: 300,
    observations: [], usualRetailer:'Fixture local market' }]]), []);
  const spanish = { t: i18n.forLocale('es-ES').t, formats: createLocaleFormatters('es-ES') };
  fixture({ ...spanish, catalogView: [row], shopsOf,
    normalizedData: { storageVersion: 2, householdId: 'fixture-household' } });
  expect(document.querySelector('.ux07-product').textContent).toContain('Supermercado habitual: Fixture local market');
  expect(document.querySelector('.ux07-price-summary').textContent).toContain('Supermercado habitual: Fixture local market');
  const retailerRow = screen.getByRole('row', {name:/Fixture local market/});
  expect(within(retailerRow).getByRole('rowheader').textContent).toMatch(/Habitual:.*5,00/u);
  expect(within(retailerRow).getByText('Sin precio registrado')).toBeTruthy();
  expect(within(retailerRow).getAllByRole('button')[1].disabled).toBe(true);
});
