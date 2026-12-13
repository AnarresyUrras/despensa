import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { AppHeader, AppNavigation } from '../../src/components/layout/AppShell.jsx';

describe('UX-02 shell branding', () => {
  test('shows a single wordmark across header and navigation', () => {
    render(<>
      <AppHeader cloudEnabled={false} signedIn={false}/>
      <AppNavigation tab="home" onNavigate={() => {}}/>
    </>);
    expect(screen.getAllByText('despensa.')).toHaveLength(1);
    expect(screen.queryByText('Vorratsmanager')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Hauptnavigation' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Navigation einklappen' })).toBeTruthy();
  });
});
