import { describe, test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from '../../src/App.jsx';

describe('Lokaler Modus (Sicherheitsnetz für alle Tests)', () => {
  test('die App startet ohne Supabase – nie mit der echten Datenbank', () => {
    render(<App />);
    expect(screen.queryByText('Anmelden')).toBeNull();
    expect(screen.getByText('Lokaler Modus')).toBeTruthy();
  });

  test('Smoke test with fictional demo data', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'Heute', exact: true })).toBeTruthy();
    expect(screen.getAllByText('Essen planen')).toHaveLength(1);
  });

  test('speichert Änderungen im Browser (localStorage)', () => {
    render(<App />);
    expect(localStorage.getItem('vorratsmanager:v2:demo')).toBeTruthy();
  });
});