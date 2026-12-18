import { describe, expect, test } from 'vitest';
import { deriveMigrationId } from '../../src/domain/migrationIdentity.js';
import { defaultCategories } from '../../src/domain/householdData.js';
import {
  createDefaultStorageLocations, getStorageLocationLabel, planStorageLocationMigration
} from '../../src/domain/storageLocations.js';

const defaults = defaultCategories();
const canonical = createDefaultStorageLocations();
const canonicalId = legacyId => deriveMigrationId('loc', 'cat', legacyId);
const snapshot = (overrides = {}) => ({
  categories: defaults.map(location => ({ ...location })),
  stock: [],
  catalog: [],
  ...overrides
});

describe('BUG-143: language-independent storage location model', () => {
  test('uses opaque deterministic IDs and keeps the legacy initializer compatible', async () => {
    const locations = createDefaultStorageLocations();
    expect(locations).toEqual([
      { id: await canonicalId(defaults[0].id), type: 'cabinet', number: 1, customName: null },
      { id: await canonicalId(defaults[1].id), type: 'cabinet', number: 2, customName: null },
      { id: await canonicalId(defaults[2].id), type: 'refrigerator', customName: null }
    ]);
    expect(locations.map(location => location.id)).not.toEqual(defaults.map(location => location.id));
    expect(locations.map(location => getStorageLocationLabel(location))).toEqual(defaults.map(location => location.name));
    locations[0].customName = 'Custom';
    expect(createDefaultStorageLocations()[0].customName).toBeNull();
  });

  test('renders built-in names through an injected translator without changing the model', () => {
    const locations = createDefaultStorageLocations();
    const before = structuredClone(locations);
    const translate = (key, values) => key === 'locations.cabinet'
      ? 'Armario ' + values.number : 'Nevera';
    expect(locations.map(location => getStorageLocationLabel(location, translate))).toEqual([
      'Armario 1', 'Armario 2', 'Nevera'
    ]);
    expect(locations).toEqual(before);
  });

  test('does not translate a user-defined name even if it matches a default label', () => {
    const location = { id: canonical[0].id, type: 'custom', customName: 'Schrank 1' };
    expect(getStorageLocationLabel(location, () => { throw new Error('must not translate custom names'); }))
      .toBe('Schrank 1');
  });

  test('rejects invalid location descriptors instead of inventing a display name', () => {
    for (const location of [
      { id: '', type: 'cabinet', number: 1, customName: null },
      { id: canonical[0].id, type: 'cabinet', number: 0, customName: null },
      { id: canonical[0].id, type: 'custom', customName: null },
      { id: canonical[0].id, type: 'unsupported', customName: null }
    ]) {
      expect(() => getStorageLocationLabel(location)).toThrow(TypeError);
    }
  });
});

describe('BUG-143: read-only migration planning', () => {
  test('resolves stock and catalogue references without changing quantities, history or kitchen mappings', async () => {
    const source = snapshot({
      stock: [{ id: 's1', name: 'Fictional beans', location: 'Schrank 1', closed: 3, opened: 1 }],
      catalog: [{ id: 'p1', name: 'Fictional beans', defaultLocation: 'Kühlschrank', packSize: 400 }],
      kitchenLayouts: [{ id: 'k', walls: [{ id: 'wall', furniture: [{ id: 'f', locationId: 'cat:schrank-1' }] }] }],
      freezerLog: [{ id: 'history', location: 'Former shelf', qty: 2 }]
    });
    const before = structuredClone(source);
    const plan = await planStorageLocationMigration(source);
    expect(plan.locations).toEqual(createDefaultStorageLocations());
    expect(plan.stockBindings).toEqual([{ id: 's1', locationId: canonical[0].id }]);
    expect(plan.catalogBindings).toEqual([{ id: 'p1', defaultLocationId: canonical[2].id }]);
    expect(plan.furnitureBindings).toEqual([{ layoutId: 'k', wallId: 'wall', id: 'f', locationId: canonical[0].id }]);
    expect(plan.locationMappings).toEqual(defaults.map((location, index) => ({
      legacyId: location.id, locationId: canonical[index].id
    })));
    expect(plan.unresolved).toEqual([]);
    expect(source).toEqual(before);
    expect(await planStorageLocationMigration(source)).toEqual(plan);
  });

  test('retains a renamed built-in and custom locations verbatim, without inferring identity from names', async () => {
    const source = snapshot({
      categories: [
        { id: defaults[0].id, name: 'Links vom Fenster' },
        { id: 'custom:spanish', name: 'Armario azul' },
        { id: 'custom:default-label', name: 'Schrank 1' }
      ],
      stock: [
        { id: 's1', location: 'Links vom Fenster' },
        { id: 's2', location: 'Armario azul' },
        { id: 's3', location: 'Schrank 1' }
      ]
    });
    const plan = await planStorageLocationMigration(source);
    expect(plan.locations).toEqual([
      { id: canonical[0].id, type: 'cabinet', number: 1, customName: 'Links vom Fenster' },
      { id: await canonicalId('custom:spanish'), type: 'custom', customName: 'Armario azul' },
      { id: await canonicalId('custom:default-label'), type: 'custom', customName: 'Schrank 1' }
    ]);
    expect(plan.stockBindings.map(binding => binding.locationId)).toEqual(
      await Promise.all(source.categories.map(location => canonicalId(location.id)))
    );
  });

  test('resolves known legacy aliases only to an existing, unambiguous location', async () => {
    const plan = await planStorageLocationMigration(snapshot({
      stock: [
        { id: 's1', location: 'Despensa' },
        { id: 's2', location: 'Speisekammer' }
      ],
      catalog: [{ id: 'p1', defaultLocation: 'Nevera' }]
    }));
    expect(plan.stockBindings.map(binding => binding.locationId)).toEqual([canonical[0].id, canonical[0].id]);
    expect(plan.catalogBindings).toEqual([{ id: 'p1', defaultLocationId: canonical[2].id }]);
    expect(plan.unresolved).toEqual([]);
  });

  test('reports missing and unknown names rather than implicitly assigning a default location', async () => {
    const plan = await planStorageLocationMigration(snapshot({
      stock: [{ id: 's1', location: 'Deleted shelf' }, { id: 's2' }],
      catalog: [{ id: 'p1', defaultLocation: '' }]
    }));
    expect(plan.stockBindings).toEqual([]);
    expect(plan.catalogBindings).toEqual([]);
    expect(plan.unresolved).toEqual([
      expect.objectContaining({ kind: 'stock', id: 's1', reason: 'unknown-name', candidateIds: [] }),
      expect.objectContaining({ kind: 'stock', id: 's2', reason: 'missing-name', candidateIds: [] }),
      expect.objectContaining({ kind: 'catalog', id: 'p1', reason: 'missing-name', candidateIds: [] })
    ]);
  });

  test('reports duplicate labels and conflicts with a historical alias without choosing a location', async () => {
    const plan = await planStorageLocationMigration(snapshot({
      categories: [
        ...defaults,
        { id: 'custom:duplicate-1', name: 'Shared label' },
        { id: 'custom:duplicate-2', name: 'Shared label' },
        { id: 'custom:alias', name: 'Despensa' }
      ],
      stock: [
        { id: 's1', location: 'Shared label' },
        { id: 's2', location: 'Despensa' }
      ]
    }));
    expect(plan.stockBindings).toEqual([]);
    expect(plan.unresolved).toEqual([
      expect.objectContaining({
        id: 's1', reason: 'ambiguous-name', candidateIds: [await canonicalId('custom:duplicate-1'), await canonicalId('custom:duplicate-2')]
      }),
      expect.objectContaining({
        id: 's2', reason: 'ambiguous-name', candidateIds: [canonical[0].id, await canonicalId('custom:alias')]
      })
    ]);
  });

  test('rejects contradictions between valid IDs and other known locations', async () => {
    const plan = await planStorageLocationMigration(snapshot({
      stock: [
        { id: 's1', locationId: defaults[1].id, location: 'Schrank 1' },
        { id: 's2', locationId: 'missing-id', location: 'Schrank 1' },
        { id: 's3', locationId: defaults[1].id, location: 'Schrank 2' }
      ],
      catalog: [
        { id: 'p1', defaultLocationId: canonical[2].id, defaultLocation: 'Former name' },
        { id: 'p2', defaultLocationId: defaults[1].id, defaultLocation: 'Despensa' },
        { id: 'p3', defaultLocationId: canonical[0].id }
      ]
    }));
    expect(plan.stockBindings).toEqual([{ id: 's3', locationId: canonical[1].id }]);
    expect(plan.catalogBindings).toEqual([
      { id: 'p1', defaultLocationId: canonical[2].id },
      { id: 'p3', defaultLocationId: canonical[0].id }
    ]);
    expect(plan.unresolved).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 's1', reason: 'conflicting-location-reference', candidateIds: [canonical[0].id] }),
      expect.objectContaining({ id: 's2', reason: 'unknown-id', existingId: 'missing-id' }),
      expect.objectContaining({ id: 'p2', reason: 'conflicting-location-reference', candidateIds: [canonical[0].id] })
    ]));
    expect(plan.unresolved).toHaveLength(3);
  });

  test('does not accept an invalid or ambiguous legacy label just because an ID is present', async () => {
    const plan = await planStorageLocationMigration(snapshot({
      categories: [...defaults, { id: 'custom:alias', name: 'Despensa' }],
      stock: [
        { id: 's1', locationId: defaults[0].id, location: 'Despensa' },
        { id: 's2', locationId: defaults[0].id, location: 42 }
      ]
    }));
    expect(plan.stockBindings).toEqual([]);
    expect(plan.unresolved).toEqual([
      expect.objectContaining({ id: 's1', reason: 'ambiguous-name' }),
      expect.objectContaining({ id: 's2', reason: 'invalid-name' })
    ]);
  });

  test('recovers the exact stock label when the legacy location list is empty', async () => {
    const plan = await planStorageLocationMigration(snapshot({
      categories: [], stock: [{ id: 's1', location: 'Schrank 1' }]
    }));
    expect(plan.locations).toEqual([{
      id: expect.stringMatching(/^loc-/u), type: 'custom', customName: 'Schrank 1'
    }]);
    expect(plan.stockBindings).toEqual([{ id: 's1', locationId: plan.locations[0].id }]);
    expect(plan.locationMappings).toEqual([]);
    expect(plan.unresolved).toEqual([]);
  });

  test('rejects incomplete or inconsistent snapshots instead of fabricating record identities', async () => {
    for (const source of [
      { stock: [], catalog: [] },
      snapshot({ stock: [{ location: 'Schrank 1' }] }),
      snapshot({ categories: [{ id: 'x', name: '' }] }),
      snapshot({ categories: [{ id: 'x', name: 'A' }, { id: 'x', name: 'B' }] }),
      snapshot({ stock: [{ id: defaults[0].id, location: 'Schrank 1' }] })
    ]) {
      await expect(planStorageLocationMigration(source)).rejects.toThrow(TypeError);
    }
  });
});
