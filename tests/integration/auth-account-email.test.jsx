import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { AccountEmailSettings } from '../../src/features/auth/AccountEmailSettings.jsx';

test('account settings disclose a guarded request and do not claim the email is changed', async () => {
  const request = vi.fn(async () => true);
  render(<AccountEmailSettings currentEmail="current@example.invalid" onRequestChange={request}/>);
  expect(screen.queryByLabelText('Neue E-Mail-Adresse')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'E-Mail-Adresse ändern' }));
  const input = screen.getByLabelText('Neue E-Mail-Adresse');
  const submit = screen.getByRole('button', { name: 'Änderung anfordern' });
  fireEvent.change(input, { target: { value: 'current@example.invalid' } });
  expect(submit.disabled).toBe(true);
  fireEvent.change(input, { target: { value: 'new@example.invalid' } });
  await act(async () => { fireEvent.click(submit); });
  expect(request).toHaveBeenCalledExactlyOnceWith('new@example.invalid');
  expect(screen.getByText('Die Änderung wurde angefordert. Prüfe beide E-Mail-Postfächer und bestätige beide Links.')).toBeTruthy();
  expect(screen.getByText('current@example.invalid')).toBeTruthy();
  expect(screen.queryByText('new@example.invalid')).toBeNull();
});

test('disabled account settings cannot initiate an email change', () => {
  const request = vi.fn();
  render(<AccountEmailSettings disabled currentEmail="current@example.invalid" onRequestChange={request}/>);
  expect(screen.getByRole('button', { name: 'E-Mail-Adresse ändern' }).disabled).toBe(true);
  expect(request).not.toHaveBeenCalled();
});
