import { describe, test, expect } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderApp, state, click, goTab, isoDay } from '../helpers.jsx';

const planBtns = () => screen.getAllByText('Essen planen');
const pick = name => click(screen.getByText(name, { selector: 'b' }).closest('button'));

describe('Dynamic meal plan', () => {
  test('shows one empty card when no meals are planned', () => {
    renderApp();
    expect(planBtns()).toHaveLength(1);
    expect(document.querySelectorAll('.plan-card')).toHaveLength(1);
    expect(document.querySelectorAll('.plan-card.today')).toHaveLength(1);
  });

  test('Gericht planen: ★ Vorschlag für die ältesten, Standard 2 Portionen', () => {
    renderApp();
    click(planBtns()[0]);
    expect(screen.getAllByText('★ Vorschlag', { selector: 'span' })).toHaveLength(2);
    pick('Linsen');
    click(screen.getByText('Speichern'));

    expect(screen.getByText('2 Portionen')).toBeTruthy();
    expect(planBtns()).toHaveLength(1);
    expect(document.querySelectorAll('.plan-card')).toHaveLength(2);
    expect(state().plan[0]).toMatchObject({
      id: 'plan:' + isoDay(0), mealId: 'm1', mealName: 'Linsen', portions: 2, done: false
    });
  });

  test('geplante Gerichte können geändert und entfernt werden (ein Gericht pro Tag, feste ID)', () => {
    renderApp();
    click(planBtns()[0]);
    pick('Linsen');
    click(screen.getByText('Speichern'));

    click(screen.getByText('Ändern'));
    pick('Gulasch');
    click(screen.getByText('Speichern'));
    expect(state().plan).toHaveLength(1);
    expect(state().plan[0].mealId).toBe('m2');

    click(screen.getByTitle('Entfernen'));
    expect(state().plan).toHaveLength(0);
  });

  test('can select a date beyond the former ten-day limit and never overwrites an occupied date', () => {
    renderApp({ plan: [{ id: 'plan:' + isoDay(1), date: isoDay(1), mealId: 'm2', mealName: 'Gulasch', portions: 1, done: false }] });
    click(planBtns()[0]);
    pick('Linsen');
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: isoDay(1) } });
    expect(screen.getByRole('button', { name: 'Speichern' }).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: isoDay(30) } });
    click(screen.getByRole('button', { name: 'Speichern' }));
    expect(state().plan).toHaveLength(2);
    expect(state().plan.find(entry => entry.date === isoDay(1)).mealId).toBe('m2');
    expect(state().plan.find(entry => entry.date === isoDay(30)).mealId).toBe('m1');
    expect(document.querySelectorAll('.plan-card')).toHaveLength(3);
  });

  test('Portionen sind begrenzt auf das, was noch frei ist (Reservierungen zählen)', () => {
    renderApp({
      plan: [{ id: 'plan:' + isoDay(1), date: isoDay(1), mealId: 'm1', mealName: 'Linsen', portions: 2, done: false }]
    });
    click(planBtns()[0]);
    // Linsen: 3 Portionen, 2 bereits reserviert -> 1 frei
    const row = [...document.querySelectorAll('button')].find(
      b => b.textContent.includes('Linsen') && b.textContent.includes('frei')
    );
    expect(row.textContent).toContain('1 frei');
  });

  test('Portionen geplant werden in der Gefrierschrank-Karte angezeigt', () => {
    renderApp({
      plan: [{ id: 'plan:' + isoDay(1), date: isoDay(1), mealId: 'm1', mealName: 'Linsen', portions: 2, done: false }]
    });
    goTab('Gefrierschrank');
    expect(screen.getByText('2 geplant')).toBeTruthy();
  });

  test('suggests one meal for the next unplanned day using the oldest available dish', () => {
    renderApp(); // Linsen 3, Gulasch 4
    click(screen.getByText('Vorschlag für nächsten freien Tag'));
    const plan = state().plan;
    expect(plan).toHaveLength(1);
    expect(plan[0].portions).toBe(2);
    expect(plan[0].mealName).toBe('Linsen'); // ältestes zuerst
    expect(new Set(plan.map(p => p.date)).size).toBe(1);
  });

  test('„Vorschläge“ überschreiben bereits geplante Tage nicht', () => {
    renderApp({
      plan: [{ id: 'plan:' + isoDay(0), date: isoDay(0), mealId: 'm2', mealName: 'Gulasch', portions: 1, done: false }]
    });
    click(screen.getByText('Vorschlag für nächsten freien Tag'));
    expect(state().plan.find(p => p.date === isoDay(0)).mealId).toBe('m2');
  });
});

describe('Essensplan: Abbuchung um Mitternacht', () => {
  const plan = (date, over = {}) => ({
    id: 'plan:' + date, date, mealId: 'm1', mealName: 'Linsen', portions: 2, done: false, ...over
  });

  test('vergangene Tage werden abgebucht und protokolliert', () => {
    renderApp({ plan: [plan(isoDay(-1))] });
    const m = state().freezerMeals.find(x => x.id === 'm1');
    expect(m.portions).toBe(1);
    expect(state().plan[0].done).toBe(true);
    expect(state().freezerLog.some(l => l.note.startsWith('Geplant:') && l.qty === 2)).toBe(true);
  });

  test('der heutige Tag wird noch NICHT abgebucht (erst wenn er vorbei ist)', () => {
    renderApp({ plan: [plan(isoDay(0))] });
    expect(state().freezerMeals.find(x => x.id === 'm1').portions).toBe(3);
    expect(state().plan[0].done).toBe(false);
  });

  test('zukünftige Tage werden nicht abgebucht', () => {
    renderApp({ plan: [plan(isoDay(3))] });
    expect(state().freezerMeals.find(x => x.id === 'm1').portions).toBe(3);
  });

  test('bereits erledigte Einträge werden nicht erneut abgebucht', () => {
    renderApp({ plan: [plan(isoDay(-1), { done: true })] });
    expect(state().freezerMeals.find(x => x.id === 'm1').portions).toBe(3);
  });

  test('mehrere verpasste Tage werden alle nachgeholt', () => {
    renderApp({ plan: [plan(isoDay(-3), { portions: 1 }), plan(isoDay(-2), { portions: 1 })] });
    expect(state().freezerMeals.find(x => x.id === 'm1').portions).toBe(1);
    expect(state().plan.every(p => p.done)).toBe(true);
  });

  test('es wird nie mehr abgebucht, als vorhanden ist', () => {
    renderApp({ plan: [plan(isoDay(-1), { portions: 10 })] });
    expect(state().freezerMeals.find(x => x.id === 'm1').portions).toBe(0);
    expect(state().freezerLog.find(l => l.note.startsWith('Geplant:')).qty).toBe(3);
  });

  test('gelöschtes Gericht: Eintrag wird trotzdem als erledigt markiert, ohne Fehler', () => {
    renderApp({ plan: [plan(isoDay(-1), { mealId: 'weg', mealName: 'Weg' })] });
    expect(state().plan[0].done).toBe(true);
  });

  test('zuerst werden M-Portionen abgebucht, dann S-Portionen', () => {
    renderApp({
      freezerMeals: [{ id: 'm1', name: 'Linsen', date: '2026-01-01', portions: 3, small: 2, location: 'Großer Gefrierschrank' }],
      plan: [plan(isoDay(-1), { portions: 2 })]
    });
    const m = state().freezerMeals[0];
    expect([m.portions, m.small]).toEqual([1, 1]); // 1 M + 1 S abgebucht
  });

  test('sehr alte erledigte Einträge (> 60 Tage) werden aufgeräumt', () => {
    renderApp({ plan: [plan(isoDay(-90), { done: true }), plan(isoDay(-5), { done: true })] });
    expect(state().plan.map(p => p.date)).toEqual([isoDay(-5)]);
  });
});
