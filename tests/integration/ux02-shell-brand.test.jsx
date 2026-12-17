import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { AuthView } from '../../src/features/auth/AuthView.jsx';
import { AppHeader, AppNavigation } from '../../src/components/layout/AppShell.jsx';

describe('UX-02 shell branding', () => {
  test('shows a single wordmark across header and navigation', () => {
    render(<>
      <AppHeader cloudEnabled={false} signedIn={false}/>
      <AppNavigation tab="home" onNavigate={() => {}}/>
    </>);
    expect(screen.getAllByRole('img', { name: 'Squiroo' })).toHaveLength(1);
    expect(screen.queryByText('Vorratsmanager')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Hauptnavigation' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Navigation einklappen' })).toBeTruthy();
  });

  test.each(['login', 'signup'])('shows the approved brand in %s', authMode => {
    render(<AuthView authMode={authMode} email="" password=""/>);
    expect(screen.getAllByRole('img', { name: 'Squiroo' })).toHaveLength(1);
    expect(screen.queryByText('Vorratsmanager')).toBeNull();
  });
});
