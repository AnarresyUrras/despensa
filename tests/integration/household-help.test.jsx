import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HouseholdSettings } from '../../src/features/household/HouseholdSettings.jsx';
import { i18n } from '../../src/i18n/index.js';
import { goTab, renderApp, state } from '../helpers.jsx';

const defaults = { cloudEnabled: true, signedIn: true, household: {
  id: 'TEST-HOUSEHOLD-ID', name: 'Fictional home', join_code: 'FICTIONAL-SECRET'
}};
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
function mockClipboard(writeText) {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: writeText ? { writeText } : undefined });
}

afterEach(() => {
  cleanup();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
  localStorage.clear();
});

describe('Help and feedback in existing Settings (#327)', () => {
  test.each([
    ['de', 'Hilfe und Feedback', 'Feedback vorbereiten', 'Leere Feedback-Vorlage', 'Vorlage kopieren',
      'Bereich oder Funktion:', 'Vorlage kopiert. Es wurde nichts gesendet.'],
    ['es', 'Ayuda y comentarios', 'Preparar comentarios', 'Plantilla de comentarios vacía', 'Copiar plantilla',
      'Pantalla o función:', 'Plantilla copiada. No se ha enviado nada.'],
    ['en', 'Help and feedback', 'Prepare feedback', 'Blank feedback template', 'Copy template',
      'Screen or feature:', 'Template copied. Nothing has been sent.']
  ])('renders fixed localized feedback and copies only explicitly in %s',
    async (locale, title, disclosure, label, copyLabel, firstLine, copied) => {
      const t = i18n.forLocale(locale).t;
      const writeText = vi.fn().mockResolvedValue(undefined);
      mockClipboard(writeText);
      render(<HouseholdSettings {...defaults} t={t}/>);
      const help = within(screen.getByRole('region', { name: title }));
      const summary = help.getByText(disclosure);
      expect(summary.closest('details').open).toBe(false);
      fireEvent.click(summary);
      expect(summary.closest('details').open).toBe(true);
      const area = help.getByLabelText(label);
      expect(area.readOnly).toBe(true);
      expect(area.value).toBe(t('support.feedbackTemplate'));
      expect(area.value.startsWith(firstLine)).toBe(true);
      expect(area.value).not.toContain(defaults.household.name);
      expect(area.value).not.toContain(defaults.household.id);
      expect(area.value).not.toContain(defaults.household.join_code);
      expect(help.queryByRole('link')).toBeNull();
      expect(writeText).not.toHaveBeenCalled();
      fireEvent.click(help.getByRole('button', { name: copyLabel }));
      await waitFor(() => expect(help.getByRole('status').textContent).toBe(copied));
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith(t('support.feedbackTemplate'));
    });

  test.each(['rejected', 'unavailable'])('offers manual copying when clipboard is %s', async mode => {
    mockClipboard(mode === 'rejected' ? vi.fn().mockRejectedValue(new Error('Denied')) : undefined);
    render(<HouseholdSettings {...defaults}/>);
    const help = within(screen.getByRole('region', { name: 'Hilfe und Feedback' }));
    fireEvent.click(help.getByText('Feedback vorbereiten'));
    fireEvent.click(help.getByRole('button', { name: 'Vorlage kopieren' }));
    await waitFor(() => expect(help.getByRole('status').textContent).toContain('Kopieren nicht möglich'));
    const area = help.getByLabelText('Leere Feedback-Vorlage');
    expect(document.activeElement).toBe(area);
    expect(area.selectionStart).toBe(0);
    expect(area.selectionEnd).toBe(area.value.length);
  });

  test('the actual local app Settings entry keeps stock and guide data intact', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    renderApp({}, 'Übersicht');
    const before = state();
    goTab('Einstellungen');
    const help = within(screen.getByRole('region', { name: 'Hilfe und Feedback' }));
    fireEvent.click(help.getByText('Tipps bei Problemen'));
    expect(help.getByText(/Kassenbon: Prüfe Produkte/)).toBeTruthy();
    fireEvent.click(help.getByText('Feedback vorbereiten'));
    fireEvent.click(help.getByRole('button', { name: 'Vorlage kopieren' }));
    await waitFor(() => expect(help.getByRole('status').textContent).toContain('nichts gesendet'));
    expect(state()).toEqual(before);
    expect(Object.keys(localStorage).filter(key => key.startsWith('squiroo:onboarding:'))).toEqual([]);
    expect(help.queryByRole('link')).toBeNull();
    goTab('Vorrat');
    expect(screen.getByRole('heading', { name: 'Vorrat', level: 1 })).toBeTruthy();
    expect(state()).toEqual(before);
  });
});
