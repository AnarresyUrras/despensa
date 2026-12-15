import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import App from '../../src/App.jsx';

const DEMO_KEY = 'vorratsmanager:v2:demo';
const WARNING = 'Lokale Speicherung fehlgeschlagen. Bitte Browser-Speicher prüfen.';

const stock = {
  id: 'persistence-test-stock',
  name: 'Fictional persistence product',
  location: 'Schrank 1',
  unit: 'Packungen',
  closed: 3,
  opened: 0
};

const resetButton = () => screen.getByRole('button', {
  name: 'Ausgangsdaten wiederherstellen'
});

describe('ARCH-06: Persistence continuity', () => {
  test('a failed demo commit preserves confirmed data and permits retry', () => {
    localStorage.setItem(DEMO_KEY, JSON.stringify({
      stock: [stock]
    }));

    render(<App />);
    fireEvent.click(screen.getByRole('button', {
      name: 'Vorrat',
      exact: true
    }));
    fireEvent.click(screen.getByRole('button', { name: `Lagerort ${stock.location}`, exact: true }));

    const before = localStorage.getItem(DEMO_KEY);
    expect(screen.getAllByText(stock.name).length).toBeGreaterThan(0);

    const spy = vi.spyOn(Storage.prototype, 'setItem');

    try {
      spy.mockImplementationOnce(() => {
        throw new Error('Fictional storage failure');
      });

      fireEvent.click(resetButton());

      expect(localStorage.getItem(DEMO_KEY)).toBe(before);
      expect(screen.getAllByText(stock.name).length).toBeGreaterThan(0);
      expect(screen.getByText(WARNING)).toBeTruthy();
    } finally {
      spy.mockRestore();
    }

    fireEvent.click(resetButton());

    expect(JSON.parse(localStorage.getItem(DEMO_KEY)).stock).toEqual([]);
    expect(screen.queryByText(stock.name)).toBeNull();
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  test('recovers from an initial demo cache write failure', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem');

    try {
      spy.mockImplementationOnce(() => {
        throw new Error('Fictional initial storage failure');
      });

      render(<App />);

      expect(screen.getByText('Speicherfehler')).toBeTruthy();
      expect(screen.queryByText('Lokaler Modus')).toBeNull();
      expect(screen.getByText(WARNING)).toBeTruthy();
      expect(localStorage.getItem(DEMO_KEY)).toBeNull();
    } finally {
      spy.mockRestore();
    }

    fireEvent.click(resetButton());

    expect(localStorage.getItem(DEMO_KEY)).not.toBeNull();
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(screen.getByText('Lokaler Modus')).toBeTruthy();
  });
});
