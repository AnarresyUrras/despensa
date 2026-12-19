import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { fromNormalizedRows, selectResolvedStock } from '../../src/domain/normalizedHousehold.js';
import { ReviewedPurchaseForm } from '../../src/features/shopping/ReviewedPurchaseForm.jsx';
import { createShoppingActions } from '../../src/features/shopping/shoppingActions.js';
import { plannedRecipeShortages } from '../../src/features/shopping/recipeShortageShopping.js';

afterEach(cleanup);

const household = '00000000-0000-4000-8000-000000000001';
const location = 'loc-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const product = 'product-bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const listId = 'physical-manual:["beans","g"]';
const row = (kind, id, fields) => ({ household_id: household, kind, id, data: { id, ...fields } });
const target = { stockId: 'stock-a', productId: product, locationId: location, stockUnit: 'cans', packSize: 400, packUnit: 'g' };
function snapshot(closed, qty) {
  return fromNormalizedRows([
    row('location', location, { type: 'custom', customName: 'Shelf' }),
    row('product', product, { name: 'Beans', ean: '', categoryId: null, defaultLocationId: location,
      stockUnit: 'cans', packSize: 400, packUnit: 'g' }),
    row('stock', 'stock-a', { productId: product, locationId: location,
      closed, opened: 0, min: 0, openedRemaining: null }),
    row('meal', 'meal-a', { name: 'Fabada', recipeIngredients: [
      { name: 'Beans', qty: 2000, unit: 'g', productId: product }
    ] }),
    row('cook', 'cook-a', { mealId: 'meal-a', slot: 1 }),
    ...(qty ? [row('shopping', listId, { name: 'Beans', unit: 'g', qty, done: false })] : [])
  ], household);
}

test('partially buys a planned shortage into an explicitly chosen v2 stock placement and refreshes the recipe', () => {
  const data = snapshot(0, 2000);
  const dataRef = { current: data };
  const setMessage = vi.fn();
  const onSaved = vi.fn();
  const runInventoryWorkflow = vi.fn((action, request, onSuccess) => {
    expect(action).toBe('confirm_normalized_recipe_purchase');
    expect(request).toEqual({ shopping: data.shopping[0], target, packages: 2 });
    dataRef.current = snapshot(2, 1200);
    onSuccess();
  });
  const actions = createShoppingActions({ dataRef, setMessage, runInventoryWorkflow });
  render(<ReviewedPurchaseForm item={data.shopping[0]} stock={selectResolvedStock(data)}
    locations={[{ id: location, name: 'Shelf' }]} purchaseData={data}
    onConfirm={(request, operationId) => actions.registerReviewedShoppingPurchase(request, operationId, onSaved)}/>);
  const placement = screen.getByLabelText('Produkt im Vorrat');
  expect(screen.getByRole('option', { name: 'Neues Produkt' })).toBeTruthy();
  fireEvent.change(placement, { target: { value: target.stockId } });
  fireEvent.change(screen.getByLabelText('Gekaufte Einheiten (Dosen)'), { target: { value: '2' } });
  expect(screen.getByRole('status').textContent).toContain('1200 g');
  fireEvent.click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(runInventoryWorkflow).toHaveBeenCalledTimes(1);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(plannedRecipeShortages(dataRef.current)[0].qty).toBe(1200);
  expect(plannedRecipeShortages(snapshot(5, 0))).toEqual([]);
});

test('rejects a stale shopping quantity or package snapshot before queuing the purchase', () => {
  const data = snapshot(2, 1200);
  const setMessage = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const actions = createShoppingActions({ dataRef: { current: data }, setMessage, runInventoryWorkflow });
  expect(actions.registerReviewedShoppingPurchase({ target, packages: 2, shopping: snapshot(0, 2000).shopping[0] })).toBe(false);
  expect(actions.registerReviewedShoppingPurchase({ target: { ...target, packSize: 500 }, packages: 2, shopping: data.shopping[0] })).toBe(false);
  expect(runInventoryWorkflow).not.toHaveBeenCalled();
});

test('explicitly creates an unmatched product with canonical packaging and a chosen location', () => {
  const snapshotWithBeans = snapshot(0, 2000);
  const item = { id: 'physical-manual:["chickpeas","g"]', name: 'Chickpeas', unit: 'g', qty: 1000, done: false };
  const data = { ...snapshotWithBeans, shopping: [item] };
  const dataRef = { current: data };
  const setMessage = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const actions = createShoppingActions({ dataRef, setMessage, runInventoryWorkflow });
  render(<ReviewedPurchaseForm item={item} stock={selectResolvedStock(data)}
    locations={[{ id: location, name: 'Shelf' }]} purchaseData={data}
    onConfirm={(request, operationId) => actions.registerReviewedShoppingPurchase(request, operationId)}/>);
  fireEvent.change(screen.getByLabelText('Produkt im Vorrat'), { target: { value: 'new' } });
  expect(screen.getByLabelText('Produktname').value).toBe('Chickpeas');
  fireEvent.change(screen.getByLabelText('Lagerort'), { target: { value: location } });
  fireEvent.change(screen.getByLabelText('Bestandseinheit'), { target: { value: 'Dosen' } });
  fireEvent.change(screen.getByLabelText('Füllmenge je Einheit'), { target: { value: '400' } });
  fireEvent.change(screen.getByLabelText('Füllmengeneinheit'), { target: { value: 'g' } });
  fireEvent.change(screen.getByLabelText('Gekaufte Einheiten (Dosen)'), { target: { value: '1' } });
  expect(screen.getByRole('status').textContent).toContain('600 g');
  fireEvent.click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(runInventoryWorkflow).toHaveBeenCalledWith('confirm_normalized_recipe_purchase', {
    shopping: item, packages: 1,
    target: { newProduct: true, name: 'Chickpeas', locationId: location, stockUnit: 'cans', packSize: 400, packUnit: 'g' }
  }, expect.any(Function), [], expect.any(String));
  fireEvent.change(screen.getByLabelText('Produktname'), { target: { value: 'Beans' } });
  fireEvent.click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(runInventoryWorkflow).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('alert').textContent).toContain('bereits');
});

test('places an existing catalog product in the chosen location without creating another product', () => {
  const alternate = 'loc-cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const base = snapshot(0, 2000);
  const data = { ...base, stock: [], locations: [...base.locations,
    { id: alternate, type: 'custom', customName: 'Other shelf' }] };
  const setMessage = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const actions = createShoppingActions({ dataRef: { current: data }, setMessage, runInventoryWorkflow });
  render(<ReviewedPurchaseForm item={data.shopping[0]} stock={[]} locations={[
    { id: location, name: 'Shelf' }, { id: alternate, name: 'Other shelf' }
  ]} purchaseData={data}
    onConfirm={(request, operationId) => actions.registerReviewedShoppingPurchase(request, operationId)}/>);
  const option = screen.getByRole('option', { name: /Beans.*ohne Lagerbestand/ });
  fireEvent.change(screen.getByLabelText('Produkt im Vorrat'), { target: { value: option.value } });
  expect(screen.queryByLabelText('Produktname')).toBeNull();
  fireEvent.change(screen.getByLabelText('Lagerort'), { target: { value: alternate } });
  fireEvent.change(screen.getByLabelText('Gekaufte Einheiten (Dosen)'), { target: { value: '2' } });
  expect(screen.getByRole('status').textContent).toContain('1200 g');
  fireEvent.click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(runInventoryWorkflow).toHaveBeenCalledWith('confirm_normalized_recipe_purchase', {
    shopping: data.shopping[0], packages: 2,
    target: { existingProduct: true, productId: product, locationId: alternate,
      stockUnit: 'cans', packSize: 400, packUnit: 'g' }
  }, expect.any(Function), [], expect.any(String));
});

test('asks for package contents only when both catalog fields are missing', () => {
  const base = snapshot(0, 1000);
  const data = { ...base, products: [{ ...base.products[0], packSize: null, packUnit: null }] };
  const setMessage = vi.fn();
  const runInventoryWorkflow = vi.fn();
  const actions = createShoppingActions({ dataRef: { current: data }, setMessage, runInventoryWorkflow });
  render(<ReviewedPurchaseForm item={data.shopping[0]} stock={selectResolvedStock(data)}
    locations={[{ id: location, name: 'Shelf' }]} purchaseData={data}
    onConfirm={(request, operationId) => actions.registerReviewedShoppingPurchase(request, operationId)}/>);
  fireEvent.change(screen.getByLabelText('Produkt im Vorrat'), { target: { value: target.stockId } });
  fireEvent.change(screen.getByLabelText('Gekaufte Einheiten (Dosen)'), { target: { value: '1' } });
  expect(screen.getByRole('button', { name: 'Einkauf bestätigen' }).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Füllmenge je Einheit'), { target: { value: '400' } });
  fireEvent.change(screen.getByLabelText('Füllmengeneinheit'), { target: { value: 'g' } });
  expect(screen.getByRole('status').textContent).toContain('600 g');
  fireEvent.click(screen.getByRole('button', { name: 'Einkauf bestätigen' }));
  expect(runInventoryWorkflow).toHaveBeenCalledWith('confirm_normalized_recipe_purchase', {
    shopping: data.shopping[0], packages: 1, target: { ...target, packSize: null, packUnit: null },
    packageDetails: { packSize: 400, packUnit: 'g' }
  }, expect.any(Function), [], expect.any(String));
});
