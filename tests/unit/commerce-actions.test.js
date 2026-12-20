import { shoppingPurchaseExpectation, shoppingStockSelection } from '../../src/domain/reviewedShoppingPurchase.js';
import { describe, expect, test, vi } from 'vitest';

import {
  createCatalogActions
} from '../../src/features/catalog/catalogActions.js';

import {
  createShoppingActions
} from '../../src/features/shopping/shoppingActions.js';

import {
  createPurchaseActions
} from '../../src/features/spending/purchaseActions.js';

function setup(over = {}) {
  const product = {
    id: 'product-1',
    name: 'Fictional rice',
    packSize: 500,
    usualPrice: 4,
    bestPrice: 4,
    targetPrice: 3,
    defaultLocation: 'Schrank 1',
    priceHistory: []
  };

  const data = {
    stock: [],
    categories: [{ id: 'pantry', name: 'Schrank 1' }],
    catalog: [product],
    shopping: [],
    purchases: [],
    freezerLog: []
  };

  const dependencies = {
    supabase: null,
    dataRef: { current: data },
    catalogForm: {
      name: 'Fictional rice',
      size: '500',
      unit: 'g',
      usual: '4',
      target: '3',
      defaultLocationId: 'pantry',
      ean: ''
    },
    setCatalogForm: vi.fn(),
    offerPrice: {
      'product-1|Rewe': '2,49'
    },
    setOfferPrice: vi.fn(),
    shoppingName: 'Fictional shopping item',
    setShoppingName: vi.fn(),
    purchaseForm: {
      date: '2026-01-01',
      shop: 'Rewe',
      amount: '12,50',
      note: 'Fictional purchase'
    },
    setPurchaseForm: vi.fn(),
    setEditing: vi.fn(),
    setMessage: vi.fn(),
    runInventoryWorkflow: vi.fn(),
    logMove: vi.fn(),
    update: vi.fn((mutator, onSuccess) => {
      mutator(data);
      onSuccess?.();
      return true;
    }),
    formRetry: vi.fn((kind, values) => ({
      kind,
      signature: JSON.stringify(values)
    })),
    ...over
  };

  return {
    data,
    product,
    dependencies,
    catalog: createCatalogActions(dependencies),
    shopping: createShoppingActions(dependencies),
    purchases: createPurchaseActions(dependencies)
  };
}

describe('ARCH-08: Catalog actions', () => {
  test('delegates catalog stock creation to the atomic cloud workflow', () => {
    const {
      catalog,
      product,
      dependencies
    } = setup({ supabase: {} });

    catalog.addToStock(product);

    expect(dependencies.runInventoryWorkflow)
      .toHaveBeenCalledExactlyOnceWith(
        'add_catalog_stock',
        { productId: product.id }
      );

    expect(dependencies.update)
      .not.toHaveBeenCalled();

    expect(dependencies.logMove)
      .not.toHaveBeenCalled();
  });

  test('clears price input only after the write succeeds', () => {
    const update = vi.fn();

    const {
      catalog,
      product,
      data,
      dependencies
    } = setup({ update });

    catalog.savePrice(product, 'Rewe');

    expect(update).toHaveBeenCalledTimes(1);

    expect(dependencies.setOfferPrice)
      .not.toHaveBeenCalled();

    const [mutator, onSuccess] =
      update.mock.calls[0];

    mutator(data);

    expect(product.priceHistory).toHaveLength(1);

    expect(product.priceHistory[0]).toMatchObject({
      shop: 'Rewe',
      price: 2.49,
      size: 500
    });

    expect(product.bestPrice).toBe(2.49);

    onSuccess();

    const reset =
      dependencies.setOfferPrice.mock.calls[0][0];

    expect(reset({
      'product-1|Rewe': '2,49',
      'product-1|Lidl': '3'
    })).toEqual({
      'product-1|Rewe': '',
      'product-1|Lidl': '3'
    });
  });
});

describe('ARCH-08: Shopping actions', () => {
  test('persists a check without invoking the cloud inventory workflow', () => {
    const { shopping, data, dependencies } = setup({ supabase: {} });

    const stock = {
      id: 'stock-1',
      name: 'Fictional rice',
      location: 'Schrank 1',
      closed: 1,
      opened: 0,
      min: 4,
      unit: 'Packungen'
    };

    const item = {
      id: 'auto:stock-1',
      name: stock.name,
      stockId: stock.id,
      auto: true,
      qty: 3,
      done: false
    };

    data.stock.push(stock);
    data.shopping.push(item);

    shopping.toggleShopping(item.id);

    expect(stock.closed).toBe(1);
    expect(item.done).toBe(false);
    expect(dependencies.runInventoryWorkflow).not.toHaveBeenCalled();

    expect(data.shopping.find(x => x.checkedFor === item.id))
      .toMatchObject({ qty: 3 });

    const reviewed = { shopping: shoppingPurchaseExpectation({ ...item, unit: stock.unit }),
      target: shoppingStockSelection(stock, data.categories), packages: 3 };
    shopping.registerReviewedShoppingPurchase(reviewed, 'operation-1');

    expect(dependencies.runInventoryWorkflow).toHaveBeenCalledExactlyOnceWith(
      'confirm_reviewed_shopping_purchase', reviewed, expect.any(Function), [], 'operation-1');
  });

  test('confirms a local purchase once without allowing checkbox reversal', () => {
    const { shopping, data, dependencies } = setup();

    const stock = {
      id: 'stock-1',
      name: 'Fictional rice',
      location: 'Schrank 1',
      closed: 1,
      opened: 0, min: 4, unit: 'Packungen'
    };

    const item = {
      id: 'auto:stock-1',
      name: stock.name,
      stockId: stock.id,
      auto: true,
      qty: 3,
      done: false
    };

    data.stock.push(stock);
    data.shopping.push(item);

    shopping.toggleShopping(item.id);
    shopping.toggleShopping(item.id);

    expect(stock.closed).toBe(1);
    expect(dependencies.logMove).not.toHaveBeenCalled();

    const reviewed = { shopping: shoppingPurchaseExpectation({ ...item, unit: stock.unit }),
      target: shoppingStockSelection(stock, data.categories), packages: 3 };
    shopping.registerReviewedShoppingPurchase(reviewed, 'operation-1');

    expect(stock.closed).toBe(4);
    expect(data.shopping).toEqual([]);
    expect(shopping.registerReviewedShoppingPurchase(reviewed, 'operation-1')).toBe(false);
    expect(shopping.toggleShopping(item.id)).toBe(false);
    expect(stock.closed).toBe(4);
    expect(data.freezerLog).toHaveLength(1);
  });

  test('combines missing ingredients only with matching unfinished manual shopping entries', () => {
    const { shopping, data } = setup();

    const manual = {
      id: 'manual-1',
      name: 'Rice',
      qty: 2,
      done: false
    };

    const automatic = {
      id: 'auto:stock-1',
      name: 'Rice',
      qty: 1,
      done: false,
      auto: true
    };

    data.shopping.push(manual, automatic);

    shopping.offerMissing({
      used: [],
      missing: [
        { name: 'Rice', qty: 3 },
        { name: 'Pasta', qty: 2 }
      ]
    });

    expect(manual.qty).toBe(5);
    expect(automatic.qty).toBe(1);
    expect(data.shopping).toHaveLength(3);

    expect(data.shopping[2]).toMatchObject({
      name: 'Pasta',
      qty: 2,
      done: false
    });

    confirm.mockReturnValueOnce(false);

    shopping.offerMissing({
      used: [],
      missing: [{ name: 'Oil', qty: 1 }]
    });

    expect(data.shopping).toHaveLength(3);
  });
});

describe('ARCH-08: Purchase actions', () => {
  test('registers cloud purchases once through the atomic workflow', () => {
    const {
      purchases,
      product,
      dependencies
    } = setup({ supabase: {} });

    const observation = {
      price: 6,
      size: 1000
    };

    prompt.mockReturnValueOnce('3');

    purchases.buyProduct(
      product,
      'Rewe',
      observation
    );

    expect(dependencies.runInventoryWorkflow)
      .toHaveBeenCalledExactlyOnceWith(
        'register_purchase',
        {
          productId: product.id,
          shop: 'Rewe',
          qty: 3,
          observation
        },
        expect.any(Function)
      );

    expect(dependencies.update)
      .not.toHaveBeenCalled();

    expect(dependencies.setMessage)
      .not.toHaveBeenCalled();

    const onSuccess =
      dependencies.runInventoryWorkflow.mock.calls[0][2];

    onSuccess();

    expect(dependencies.setMessage)
      .toHaveBeenCalledTimes(1);
  });

  test('records an independent expense and deletes only the selected purchase', () => {
    const {
      purchases,
      data,
      dependencies
    } = setup();

    purchases.addPurchaseFree({
      preventDefault: vi.fn()
    });

    expect(data.purchases).toHaveLength(1);

    expect(data.purchases[0]).toMatchObject({
      date: '2026-01-01',
      shop: 'Rewe',
      name: 'Fictional purchase',
      price: 12.5,
      qty: 1,
      saving: 0
    });

    expect(dependencies.setPurchaseForm)
      .toHaveBeenCalledWith(
        expect.objectContaining({
          amount: '',
          note: ''
        })
      );

    const id = data.purchases[0].id;

    data.purchases.push({
      id: 'another-purchase',
      price: 5
    });

    purchases.deletePurchase(id);

    expect(data.purchases).toEqual([
      { id: 'another-purchase', price: 5 }
    ]);
  });
});
