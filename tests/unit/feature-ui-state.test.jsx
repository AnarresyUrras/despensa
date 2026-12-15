import { describe, expect, test } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import {
  useNavigationUi
} from '../../src/components/layout/useNavigationUi.js';

import {
  useInventoryUi
} from '../../src/features/inventory/useInventoryUi.js';

import {
  useFreezerUi
} from '../../src/features/freezer/useFreezerUi.js';

import {
  useCatalogUi
} from '../../src/features/catalog/useCatalogUi.js';

import {
  useShoppingUi
} from '../../src/features/shopping/useShoppingUi.js';

import {
  useSpendingUi
} from '../../src/features/spending/useSpendingUi.js';

import {
  usePlanningUi
} from '../../src/features/meal-planning/usePlanningUi.js';

import {
  useEditing
} from '../../src/hooks/useEditing.js';

import {
  LOC_PANTRY,
  LOC_FREEZER_BIG
} from '../../src/constants/locations.js';

import { today } from '../../src/utils/dates.js';

describe('ARCH-08: Feature UI state ownership', () => {
  test('preserves inventory and recipe drafts when navigation changes', () => {
    const { result } = renderHook(() => ({
      nav: useNavigationUi(),
      inventory: useInventoryUi(),
      freezer: useFreezerUi()
    }));

    act(() => {
      result.current.inventory.setStockForm(form => ({
        ...form,
        name: 'Fictional rice'
      }));

      result.current.freezer.setMealForm(form => ({
        ...form,
        name: 'Fictional recipe'
      }));
    });

    act(() => {
      result.current.nav.setTab('freezer');
      result.current.nav.setSearch('recipe');
    });

    expect(result.current.inventory.stockForm.name)
      .toBe('Fictional rice');

    expect(result.current.freezer.mealForm.name)
      .toBe('Fictional recipe');

    expect(result.current.nav.tab).toBe('freezer');

    act(() => {
      result.current.nav.resetNavigationUi();
    });

    expect(result.current.nav.tab).toBe('home');
    expect(result.current.nav.search).toBe('');

    expect(result.current.inventory.stockForm.name)
      .toBe('Fictional rice');
  });

  test('resets inventory drafts, scanned products and category selection', () => {
    const { result } = renderHook(useInventoryUi);

    act(() => {
      result.current.setStockForm({
        name: 'Fictional stock',
        packSize: '500',
        packUnit: 'g',
        remainingPercent: '33'
      });

      result.current.setScanned({
        ean: '1234567890123',
        name: 'Fictional product'
      });

      result.current.setScanQty('5');
      result.current.setStockCat('Custom category');
      result.current.setShowStockForm(true);
      result.current.setStockView('log');
    });

    act(() => {
      result.current.resetInventoryUi();
    });

    expect(result.current.stockForm).toEqual({
      name: '',
      location: LOC_PANTRY,
      closed: '1',
      opened: '0',
      unit: 'Packungen',
      expiry: '',
      min: '0',
      ean: '',
      packSize: '',
      packUnit: '',
      remainingPercent: ''
    });

    expect(result.current.scanned).toBeNull();
    expect(result.current.scanQty).toBe('1');
    expect(result.current.stockCat).toBe('');
    expect(result.current.showStockForm).toBe(false);
    expect(result.current.stockView).toBe('stock');
  });

  test('clears freezer drafts and attachment state while incrementing the file input key', () => {
    const { result } = renderHook(useFreezerUi);

    const oldKey = result.current.mealFileKey;

    act(() => {
      result.current.setMealForm({
        name: 'Fictional recipe'
      });

      result.current.setMealIngredients([
        { name: 'Rice', qty: 2 }
      ]);

      result.current.setMealPdfFile({
        name: 'fictional.pdf'
      });

      result.current.setEditPhotoRemove(true);
      result.current.setEditPdfRemove(true);
      result.current.setMealStatus('empty');
      result.current.setOpenRecipes({ recipe: true });
    });

    act(() => {
      result.current.resetFreezerUi();
    });

    expect(result.current.mealForm).toMatchObject({
      name: '',
      date: today(),
      location: LOC_FREEZER_BIG,
      portions: '1',
      portionsS: '0'
    });

    expect(result.current.mealIngredients).toEqual([]);
    expect(result.current.editIngredients).toEqual([]);
    expect(result.current.mealPdfFile).toBeNull();
    expect(result.current.mealPhotoPreview).toBe('');
    expect(result.current.editPhotoRemove).toBe(false);
    expect(result.current.editPdfRemove).toBe(false);
    expect(result.current.mealStatus).toBe('all');
    expect(result.current.openRecipes).toEqual({});
    expect(result.current.mealFileKey).toBe(oldKey + 1);
  });

  test('resets commerce drafts independently', () => {
    const { result } = renderHook(() => ({
      catalog: useCatalogUi(),
      shopping: useShoppingUi(),
      spending: useSpendingUi()
    }));

    act(() => {
      result.current.catalog.setCatalogForm({
        name: 'Fictional product'
      });

      result.current.catalog.setOfferPrice({
        'product-1|Rewe': '2.49'
      });

      result.current.shopping.setShoppingName('Rice');

      result.current.spending.setPurchaseForm({
        amount: '15',
        note: 'Fictional purchase'
      });
    });

    act(() => {
      result.current.catalog.resetCatalogUi();
    });

    expect(result.current.catalog.catalogForm.name).toBe('');
    expect(result.current.catalog.offerPrice).toEqual({});
    expect(result.current.shopping.shoppingName).toBe('Rice');

    expect(result.current.spending.purchaseForm.amount)
      .toBe('15');

    act(() => {
      result.current.shopping.resetShoppingUi();
      result.current.spending.resetSpendingUi();
    });

    expect(result.current.shopping.shoppingName).toBe('');
    expect(result.current.spending.purchaseForm.amount).toBe('');
    expect(result.current.spending.purchaseForm.note).toBe('');

    expect(result.current.spending.spendMonth)
      .toBe(today().slice(0, 7));
  });

  test('clears meal pickers without resetting the current date', () => {
    const { result } = renderHook(usePlanningUi);

    act(() => {
      result.current.setPickerDay('2027-01-02');
      result.current.setCookPicker(1);
      result.current.setTodayStr('2027-01-01');
    });

    act(() => {
      result.current.resetPlanningUi();
    });

    expect(result.current.pickerDay).toBeNull();
    expect(result.current.cookPicker).toBeNull();
    expect(result.current.todayStr).toBe('2027-01-01');
  });

  test('keeps an independent original record for editing and clears attachment edit flags', () => {
    const meal = {
      id: 'meal-1',
      name: 'Fictional recipe',
      portions: 3,
      ingredients: [
        { name: 'Rice', qty: 2 }
      ]
    };

    const dataRef = {
      current: {
        stock: [],
        freezerMeals: [meal]
      }
    };

    const { result } = renderHook(() => {
      const freezer = useFreezerUi();

      const editing = useEditing({
        dataRef,
        setEditIngredients: freezer.setEditIngredients,
        setEditPhotoFile: freezer.setEditPhotoFile,
        setEditPhotoRemove: freezer.setEditPhotoRemove,
        setEditPdfFile: freezer.setEditPdfFile,
        setEditPdfRemove: freezer.setEditPdfRemove
      });

      return { freezer, editing };
    });

    act(() => {
      result.current.freezer.setEditPhotoRemove(true);
      result.current.freezer.setEditPdfRemove(true);
    });

    act(() => {
      result.current.editing.startEdit('meal', meal.id);
    });

    expect(
      result.current.editing.isEditing('meal', meal.id)
    ).toBe(true);

    expect(result.current.editing.editing.original)
      .not.toBe(meal);

    expect(result.current.freezer.editIngredients[0])
      .not.toBe(meal.ingredients[0]);

    expect(result.current.freezer.editPhotoRemove)
      .toBe(false);

    expect(result.current.freezer.editPdfRemove)
      .toBe(false);

    meal.portions = 1;

    expect(result.current.editing.editing.original.portions)
      .toBe(3);

    act(() => {
      result.current.editing.cancelEdit();
    });

    expect(result.current.editing.editing).toBeNull();
  });
});
