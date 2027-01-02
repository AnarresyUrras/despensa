import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ExistingStockForm } from '../../src/features/inventory/ExistingStockForm.jsx';

const product = { id: 'product-5c0d317a-bef2-4c7b-80f7-2e6efb959229', name: 'Hafer',
  ean: '1234', packSize: 400, packUnit: 'g', stockUnit: 'bags' };
const first = 'loc-b5c7a598-6fe5-88ec-8f08-b3f004c578be';
const second = 'loc-427dc435-24ee-8a6c-af78-79ebf3fa0653';
const places = [{ id: first, name: 'Schrank 1' }, { id: second, name: 'Schrank 2' }];
const open = (locations = places) => {
  const close = vi.fn(), save = vi.fn();
  render(<ExistingStockForm products={[product]} stock={[{ productId: product.id, locationId: first }]}
    locations={locations} close={close} save={save}/>);
  const [productPicker, locationPicker] = screen.getAllByRole('combobox');
  fireEvent.change(productPicker, { target: { value: product.id } });
  return { close, save, locationPicker };
};

afterEach(cleanup);

describe('the existing product pantry form', () => {
  it('only offers the unused location and submits the same product and package metadata', () => {
    const { close, save, locationPicker } = open();
    expect(within(locationPicker).queryByRole('option', { name: 'Schrank 1' })).toBeNull();
    fireEvent.change(locationPicker, { target: { value: second } });
    const [closed, opened] = screen.getAllByRole('spinbutton');
    fireEvent.change(closed, { target: { value: '2' } });
    fireEvent.change(opened, { target: { value: '1' } });
    fireEvent.change(screen.getAllByRole('spinbutton')[2], { target: { value: '50' } });
    fireEvent.submit(screen.getByRole('form'));
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith({ productId: product.id, locationId: second, packSize: 400,
      packUnit: 'g', stockUnit: 'bags', closed: 2, opened: 1, openedRemaining: 200,
      remainingEstimated: true, min: 0, expiry: '' }, close);
  });

  it('does not save when all locations already contain the product', () => {
    const { save, locationPicker } = open([places[0]]);
    expect(locationPicker.disabled).toBe(true);
    fireEvent.submit(screen.getByRole('form'));
    expect(save).not.toHaveBeenCalled();
  });
});

it('sorts existing products by visible name while preserving selected identity', () => {
  const products = Object.freeze([{ ...product, id: 'z', name: 'Zucker' }, { ...product, id: 'b', name: 'Äpfel 10' }, { ...product, id: 'a', name: 'Apfel 2' }]);
  render(<ExistingStockForm products={products} stock={[]} locations={places} close={vi.fn()} save={vi.fn()} initialProductId="b"/>);
  const [picker] = screen.getAllByRole('combobox');
  expect(within(picker).getAllByRole('option').map(option => option.value)).toEqual(['','a','b','z']);
  expect(picker.value).toBe('b');
  expect(products.map(item => item.id)).toEqual(['z','b','a']);
});
