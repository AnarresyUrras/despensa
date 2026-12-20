import { describe, expect, test } from 'vitest';
import { defaultCategories, fromRows, normalize, toRows } from '../../src/domain/householdData.js';
import { selectStockGroups } from '../../src/domain/householdSelectors.js';
import { prepareReceiptPurchase } from '../../src/domain/receipts/receiptPurchase.js';
import { addCatalogProductToStock } from '../../src/features/inventory/catalogStockRules.js';
import { projectKitchenInventory } from '../../src/features/inventory/kitchenLayoutRules.js';
import { getAvailableQuantity } from '../../src/features/inventory/stockPackageRules.js';
import { captureMutationBase } from '../../src/services/outbox/mutationPreparation.js';
import { replaceConfirmedRows } from '../../src/services/outbox/confirmedRows.js';

const customName = 'Armario junto a la ventana';
const otherName = 'Oberschrank neben dem Kühlschrank';
const unknownName = 'Historischer Lagerort';
const locationId = 'cat:fictional-custom';
const otherLocationId = 'cat:fictional-other';

function fixture() {
  return normalize({
    categories: [
      { id: locationId, name: customName },
      { id: otherLocationId, name: otherName }
    ],
    catalog: [{
      id: 'catalog-fictional', name: 'Fictional pasta', ean: '0000000000000',
      packSize: 500, unit: 'g', defaultLocation: customName,
      usualPrice: 2, priceHistory: []
    }],
    stock: [
      {
        id: 'stock-first', name: 'Fictional pasta', productId: 'catalog-fictional',
        ean: '0000000000000', location: customName, unit: 'Packungen',
        closed: 0, opened: 0, packSize: 500, packUnit: 'g'
      },
      {
        id: 'stock-second', name: 'Fictional pasta', productId: 'catalog-fictional',
        ean: '0000000000000', location: otherName, unit: 'Packungen',
        closed: 2, opened: 1, packSize: 500, packUnit: 'g',
        openedRemaining: 150, remainingEstimated: true
      },
      {
        id: 'stock-orphan', name: 'Fictional tea', location: unknownName,
        closed: 1, opened: 0, unit: 'Packungen', packSize: 100, packUnit: 'g'
      }
    ],
    kitchenLayouts: [{
      id: 'kitchen-layout:household',
      walls: [{
        id: 'wall-fictional', name: 'Fictional kitchen wall', width: 10, height: 8,
        furniture: [{
          id: 'furniture-fictional', name: 'Custom cabinet label', type: 'upper-cabinet',
          color: '#E3EDDF', x: 0, y: 0, width: 4, height: 3, locationId
        }]
      }]
    }],
    freezerLog: [{
      id: 'log-fictional', scope: 'stock', type: 'in', name: 'Fictional pasta',
      qty: 1, unit: 'Packungen', location: unknownName, ts: '2026-01-01T10:00:00Z'
    }],
    freezerMeals: [{
      id: 'meal-fictional', name: 'Fictional dinner', category: 'Fictional recipe category',
      location: 'Großer Gefrierschrank', portions: 3, small: 1
    }]
  });
}

function groups(data) {
  return selectStockGroups(data.categories, data.stock, '');
}

describe('BUG-143: legacy storage location characterization', () => {
  test('preserves stable default location IDs across independent household snapshots', () => {
    const first = defaultCategories();
    const second = defaultCategories();
    expect(first.map(location => location.id)).toEqual([
      'cat:schrank-1', 'cat:schrank-2', 'cat:kuehlschrank'
    ]);
    expect(second).toEqual(first);
    first[0].name = 'Custom name';
    expect(second[0].name).not.toBe('Custom name');
  });

  test('round-trips custom locations, inventory identity, kitchen mapping and historical records', () => {
    const source = fixture();
    const rows = toRows(source, 'fictional-household', 'fictional-client');
    expect(rows.filter(row => row.kind === 'cat').map(row => row.id)).toEqual([
      locationId, otherLocationId
    ]);
    const restored = fromRows(JSON.parse(JSON.stringify(rows)));
    expect(restored).toEqual(source);
    expect(restored.categories[0].name).toBe(customName);
    expect(restored.catalog[0].defaultLocation).toBe(customName);
    expect(restored.kitchenLayouts[0].walls[0].furniture[0].locationId).toBe(locationId);
    expect(restored.freezerLog[0].location).toBe(unknownName);
    expect(restored.freezerMeals[0].category).toBe('Fictional recipe category');
  });

  test('keeps empty stock and unmapped legacy products accessible without merging storage locations', () => {
    const data = fixture();
    const locationGroups = groups(data);
    expect(locationGroups.map(group => [group.cat.id, group.items.map(item => item.id)])).toEqual([
      [locationId, ['stock-first']],
      [otherLocationId, ['stock-second']],
      ['_other', ['stock-orphan']]
    ]);
    expect(locationGroups[2].virtual).toBe(true);
    expect(getAvailableQuantity(data.stock[1])).toMatchObject({ quantity: 1150, unit: 'g' });
  });

  test('uses the mapped location ID rather than the furniture label to project inventory', () => {
    const data = fixture();
    const before = structuredClone(data);
    const projection = projectKitchenInventory(data.kitchenLayouts[0], groups(data), 'fictional pasta');
    const furniture = projection.walls[0].furniture[0];
    expect(furniture.location.id).toBe(locationId);
    expect(furniture.items.map(item => item.id)).toEqual(['stock-first']);
    expect(projection.unassigned.map(group => group.cat.id)).toEqual([otherLocationId, '_other']);
    expect(data).toEqual(before);
  });

  test('replenishes the zero-stock product at its catalog destination without touching another location', () => {
    const data = fixture();
    const otherStock = structuredClone(data.stock[1]);
    const replenished = addCatalogProductToStock(data, data.catalog[0], 3);
    expect(replenished).toMatchObject({
      id: 'stock-first', location: customName, productId: 'catalog-fictional',
      closed: 3, opened: 0, packSize: 500, packUnit: 'g'
    });
    expect(data.stock).toHaveLength(3);
    expect(data.stock[1]).toEqual(otherStock);
  });

  test('retains the confirmed custom location in a reviewed receipt and rejects an unknown location', () => {
    const data = fixture();
    const review = {
      retailer: 'Fictional shop', date: '2026-01-01', total: '4,00',
      items: [{
        description: 'Fictional pasta', kind: 'product', amount: '4,00',
        destination: 'existing', productId: data.catalog[0].id,
        quantity: '2', unit: 'Packungen', locationId
      }]
    };
    const before = structuredClone(review);
    const locations = data.categories;
    expect(prepareReceiptPurchase(review, data.catalog, locations).items[0]).toMatchObject({
      productId: data.catalog[0].id, quantity: 2, location: customName
    });
    expect(review).toEqual(before);
    review.items[0].locationId = unknownName;
    expect(() => prepareReceiptPurchase(review, data.catalog, locations)).toThrow(RangeError);
  });

  test('does not turn a legacy location projection into an unrelated pending cloud mutation', () => {
    const rows = toRows(fixture(), 'fictional-household', 'fictional-client');
    const catalogRow = rows.find(row => row.kind === 'catalog');
    catalogRow.data.defaultLocation = 'Despensa';
    const confirmed = replaceConfirmedRows(rows);
    const view = fromRows(confirmed);
    const base = captureMutationBase(confirmed, view);
    expect(view.catalog[0].defaultLocation).toBe('Schrank 1');
    expect(base.prepareChanges(structuredClone(view))).toEqual([]);
    const next = structuredClone(view);
    next.catalog[0].usualPrice = 3;
    expect(base.prepareChanges(next)).toEqual([{
      id: catalogRow.id, kind: 'catalog',
      expected: { ...catalogRow.data },
      next: { ...catalogRow.data, usualPrice: 3 }
    }]);
  });
});
