import React from 'react';
import { describe, expect, test } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from '../../src/App.jsx';

const LEGACY_KEY = 'vorratsmanager-v1';
const DEMO_KEY = 'vorratsmanager:v2:demo';

const stockItem = {
  id: 'test-stock-1',
  name: 'Fictional test product',
  location: 'Schrank 1',
  unit: 'Packungen',
  closed: 2,
  opened: 0
};

const readDemoCache = () =>
  JSON.parse(localStorage.getItem(DEMO_KEY));

describe('SEC-03: Local cache isolation', () => {
  test('stores fresh demo data in a dedicated cache', () => {
    render(<App />);

    expect(screen.getByText('Lokaler Modus')).toBeTruthy();

    const data = readDemoCache();

    expect(data).not.toBeNull();
    expect(data.freezerMeals.length).toBeGreaterThan(0);
    expect(data.catalog.length).toBeGreaterThan(0);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  test('does not import or overwrite legacy household data', () => {
    const legacy = JSON.stringify({
      stock: [stockItem]
    });

    localStorage.setItem(LEGACY_KEY, legacy);

    render(<App />);

    const data = readDemoCache();

    expect(data).not.toBeNull();
    expect(data.stock).toEqual([]);
    expect(localStorage.getItem(LEGACY_KEY)).toBe(legacy);
  });

  test('restores previously saved demo data', () => {
    localStorage.setItem(
      DEMO_KEY,
      JSON.stringify({
        stock: [stockItem]
      })
    );

    render(<App />);

    const data = readDemoCache();

    expect(data.stock[0]).toMatchObject(stockItem);
    expect(data.categories).toHaveLength(3);
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
  });

  test('recovers from invalid demo cache content', () => {
    localStorage.setItem(DEMO_KEY, '{invalid-json');

    render(<App />);

    expect(screen.getByText('Lokaler Modus')).toBeTruthy();

    const data = readDemoCache();

    expect(data).not.toBeNull();
    expect(data.stock).toEqual([]);
    expect(data.catalog.length).toBeGreaterThan(0);
    expect(data.freezerMeals.length).toBeGreaterThan(0);
  });
});