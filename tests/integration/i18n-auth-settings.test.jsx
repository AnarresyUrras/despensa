import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { AuthView } from '../../src/features/auth/AuthView.jsx';
import { HouseholdSetup } from '../../src/features/household/HouseholdSetup.jsx';
import { HouseholdSettings } from '../../src/features/household/HouseholdSettings.jsx';
import { createI18n, i18n } from '../../src/i18n/index.js';
import { AppLocale } from '../../src/i18n/appLocale.js';
import { de } from '../../src/i18n/locales/de.js';

const es = {
  auth: { login: 'Iniciar sesión', createAccount: 'Crear cuenta', email: 'Correo electrónico' },
  household: { 'setup.invite': 'Código de invitación', 'setup.joinButton': 'Unirse',
    'settings.heading': 'Ajustes', 'settings.show': 'Mostrar código' }
};
const t = createI18n({ de, es }, { strict: true }).forLocale('es').t;

test('auth labels and German fallback do not affect input values or mode', () => {
  const changeMode = vi.fn();
  const auth = vi.fn();
  render(<AuthView t={t} authMode="login" auth={auth} setAuthMode={changeMode}
    email="fictional@example.test" password="fictional-password" />);
  expect(screen.getByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy();
  expect(screen.getByLabelText('Correo electrónico').value).toBe('fictional@example.test');
  expect(screen.getByLabelText('Passwort').value).toBe('fictional-password');
  fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
  expect(auth).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Crear cuenta' }));
  expect(changeMode).toHaveBeenCalledExactlyOnceWith('signup');
});

test('the setup keeps the entered invitation code literal and invokes the original action', () => {
  const join = vi.fn();
  const change = vi.fn();
  render(<HouseholdSetup t={t} joinCode=" fictional-code " houseName="Unser Zuhause" joinHome={join} setJoinCode={change}/>);
  const field = screen.getByRole('textbox', { name: 'Código de invitación' });
  expect(field.value).toBe(' fictional-code ');
  fireEvent.change(field, { target: { value: 'anotherCode' } });
  expect(change).toHaveBeenCalledExactlyOnceWith('anotherCode');
  fireEvent.click(screen.getByRole('button', { name: 'Unirse' }));
  expect(join).toHaveBeenCalledOnce();
});

test('household settings preserve the invitation reveal guard and user-entered name', async () => {
  const home = Object.freeze({ id: 'fictional-home', name: 'User home {name}', join_code: 'FICTIONAL-123' });
  const client = { rpc: vi.fn(async name => ({ data: name === 'get_household_invitation'
    ? { role: 'owner', code: home.join_code, revision: '00000000-0000-4000-8000-000000000001' }
    : { enabled: false, verified: true } })) };
  render(<HouseholdSettings t={t} cloudEnabled signedIn household={home} client={client}/>);
  expect(screen.getByRole('heading', { name: 'Ajustes' })).toBeTruthy();
  expect(screen.getByText(home.name)).toBeTruthy();
  expect(screen.queryByText(home.join_code)).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Mostrar código' }));
  expect(screen.getByText(home.join_code)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Einladungscode verbergen' }));
  expect(screen.queryByText(home.join_code)).toBeNull();
});

test.each([
  ['de', 'Mehr über Squiroo'],
  ['es', 'Más sobre Squiroo'],
  ['en', 'About Squiroo']
])('auth information link uses active %s locale without changing auth state', (locale, label) => {
  const updateLocale = vi.fn();
  const auth = vi.fn();
  const props = { authMode: 'login', auth, email: 'fictional@example.test', password: 'fictional-password' };
  const localeValue = { ...i18n.forLocale(locale), locales: i18n.locales, updateLocale };
  const { rerender } = render(<AppLocale.Provider value={localeValue}><AuthView {...props}/></AppLocale.Provider>);
  expect(screen.getByRole('link', { name: label }).getAttribute('href')).toBe('/welcome/' + locale + '.html');
  rerender(<AppLocale.Provider value={localeValue}><AuthView {...props} authMode="recoveryRequest"/></AppLocale.Provider>);
  expect(screen.queryByRole('link', { name: label })).toBeNull();
  expect(auth).not.toHaveBeenCalled();
  expect(updateLocale).not.toHaveBeenCalled();
});
