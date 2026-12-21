import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { InventoryView } from '../../src/features/inventory/InventoryView.jsx';
import { InventoryLocale, inventoryValidationText } from '../../src/features/inventory/inventoryLocale.js';
import { KitchenLayoutEditor } from '../../src/features/inventory/KitchenLayoutEditor.jsx';
import { StockPlacementFields } from '../../src/features/inventory/StockPlacementFields.jsx';
import { createI18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { buildProductConsumptionChange, createConsumptionDraft } from '../../src/domain/inventory/productConsumptionChange.js';
import { STOCK_FREEZER_OPTION } from '../../src/domain/stockFreezerPlacement.js';
import { de } from '../../src/i18n/locales/de.js';

const es = { inventory: {
  title: 'Despensa',
  'search.product': 'Buscar producto…',
  'filter.byLocation': 'Filtrar ubicación',
  'filter.matches': '{matches} de {total} productos',
  'location.disclosure': 'Ubicación {name}',
  'location.other': 'Otros',
  'location.freezerCompartment': 'Caja del congelador',
  'quantity.consumeNamedClosed': 'Consumir paquete cerrado: {name}',
  'product.expiryDate': 'Consumo preferente {date}',
  'form.location': 'Ubicación',
  'kitchen.editLayout': 'Editar plano de cocina',
  'kitchen.furniture.upperCabinet': 'Armario alto',
  'kitchen.addNamed': 'Añadir {name}',
  'kitchen.applyDraft': 'Aplicar borrador',
  'consumption.validationIntegers': 'Usa números enteros para el consumo.'
} };
const locale = () => ({
  t: createI18n({ de, es }, { strict: true }).forLocale('es-ES').t,
  formats: createLocaleFormatters('es-ES')
});
const locations = [{ id: 'cat:a', name: 'Mi sitio {name}' }];
const stock = Object.freeze({ id: 'stock:a', name: 'Arroz {name}', location: locations[0].name, closed: 3,
  opened: 1, unit: 'Packungen', expiry: '2034-01-03', min: 0 });

describe('I18N-05 inventory', () => {
  test('localizes filters, actions and dates while keeping location and product IDs canonical', () => {
    const consumeStock = vi.fn();
    const groups = [{ cat: locations[0], items: [stock] }, { cat: { id: '_other', name: 'Sonstige' }, items: [], virtual: true }];
    render(<InventoryView {...locale()} stockView="stock" viewControl={null} locations={locations}
      stockGroups={groups} stockCount={1} searchBox={placeholder => <input placeholder={placeholder}/>}
      isEditing={() => false} consumeStock={consumeStock} />);
    expect(screen.getByRole('heading', { name: 'Despensa' })).toBeTruthy();
    expect(screen.getByPlaceholderText('Buscar producto…')).toBeTruthy();
    const filter = screen.getByLabelText('Filtrar ubicación');
    expect(within(filter).getByRole('option', { name: 'Otros' }).value).toBe('location:_other');
    expect(within(filter).getByRole('option', { name: locations[0].name }).value).toBe('location:cat:a');
    fireEvent.change(filter, { target: { value: 'location:cat:a' } });
    expect(screen.getByText('1 de 1 productos')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ubicación ' + locations[0].name }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Consumo preferente 3/1/2034')).toBeTruthy();
    expect(screen.getByText('Packungen')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Consumir paquete cerrado: ' + stock.name }));
    expect(consumeStock).toHaveBeenCalledExactlyOnceWith('stock:a', 'closed');
    expect(stock.closed).toBe(3);
  });

  test('labels the synthetic freezer choice without translating real location names or IDs', () => {
    const onSelect = vi.fn();
    render(<InventoryLocale.Provider value={locale()}>
      <StockPlacementFields locations={locations} layouts={[{ compartments: [{ id: 'freezer-box:1' }] }]}
        selected={locations[0].id} onSelect={onSelect} onBox={vi.fn()} />
    </InventoryLocale.Provider>);
    const field = screen.getByRole('combobox', { name: 'Ubicación' });
    expect(field.value).toBe('cat:a');
    expect(within(field).getByRole('option', { name: locations[0].name }).value).toBe('cat:a');
    expect(within(field).getByRole('option', { name: 'Caja del congelador' }).value).toBe(STOCK_FREEZER_OPTION);
    fireEvent.change(field, { target: { value: STOCK_FREEZER_OPTION } });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(STOCK_FREEZER_OPTION);
  });

  test('localizes new kitchen furniture proposals without changing their type', () => {
    const onApply = vi.fn();
    render(<InventoryLocale.Provider value={locale()}>
      <KitchenLayoutEditor categories={[]} onCancel={vi.fn()} onApply={onApply} />
    </InventoryLocale.Provider>);
    const editor = within(screen.getByRole('region', { name: 'Editar plano de cocina' }));
    fireEvent.click(editor.getByRole('button', { name: 'Añadir Armario alto' }));
    fireEvent.click(editor.getByRole('button', { name: 'Aplicar borrador' }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0].walls[0].furniture[0]).toMatchObject({
      type: 'upper-cabinet', name: 'Armario alto', locationId: null
    });
  });

  test('translates validation through the stable error code while preserving the original contract', () => {
    try {
      const draft = { ...createConsumptionDraft('Packungen', '2026-01-03'), quantity: '1.5' };
      buildProductConsumptionChange({ draft, unit: 'Packungen', available: true });
      throw new Error('Expected validation failure');
    } catch (error) {
      expect(error.message).toBe('Bitte gültige ganze Zahlen für den Verbrauch eingeben.');
      expect(inventoryValidationText(error, locale().t)).toBe('Usa números enteros para el consumo.');
    }
  });
});
