import React from 'react';
import { describe, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import App from '../../src/App.jsx';

const savedData = () => JSON.parse(localStorage.getItem('vorratsmanager:v2:demo'));
const inventoryKeys = ['stock', 'freezerMeals', 'freezerLog', 'catalog', 'shopping', 'plan', 'purchases', 'cooks'];

function expectFictionalDemo(data) {
  expect(data.catalog.length).toBeGreaterThan(0);
  expect(data.freezerMeals.length).toBeGreaterThan(0);
  for (const key of inventoryKeys) {
    expect(data[key].every(item => typeof item.id === 'string' && item.id.startsWith('demo-')), key).toBe(true);
  }
}

describe('SEC-01: Local demo initialization', () => {
  test('first launch without Supabase uses fictional demo data', () => {
    render(<App />);

    expect(screen.queryByText('Lokaler Modus')).not.toBeNull();
    expectFictionalDemo(savedData());
  });

  test('existing local data is preserved until an explicit demo reset', () => {
    const stock = { id: 'test-stock', name: 'Test product', location: 'Schrank 1', unit: 'Packungen', closed: 2, opened: 0 };
    localStorage.setItem('vorratsmanager:v2:demo', JSON.stringify({ stock: [stock] }));
    render(<App />);

    expect(savedData().stock[0]).toMatchObject(stock);
    fireEvent.click(screen.getByRole('button', { name: 'Ausgangsdaten wiederherstellen' }));
    expectFictionalDemo(savedData());
    expect(savedData().stock.some(item => item.id === stock.id)).toBe(false);
  });
});
