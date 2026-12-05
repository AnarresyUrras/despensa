import React from 'react';
import { describe, test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from '../../src/App.jsx';

describe('Lokaler Modus (Sicherheitsnetz für alle Tests)', () => {
  test('die App startet ohne Supabase – nie mit der echten Datenbank', () => {
    render(<App />);
    expect(screen.queryByText('Anmelden')).toBeNull();
    expect(screen.getByText('Lokaler Modus')).toBeTruthy();
  });

  test('Smoke-Test mit den Ausgangsdaten: Übersicht wird angezeigt', () => {
    render(<App />); // kein seed -> data/initial-data.json
    expect(screen.getByText('Was haben wir zu Hause?')).toBeTruthy();
    expect(screen.getAllByText('Essen planen')).toHaveLength(10);
  });

  test('speichert Änderungen im Browser (localStorage)', () => {
    render(<App />);
    expect(localStorage.getItem('vorratsmanager-v1')).toBeTruthy();
  });
});
