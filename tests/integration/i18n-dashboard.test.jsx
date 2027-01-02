import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DashboardAlerts } from '../../src/features/dashboard/DashboardAlerts.jsx';
import { DashboardView } from '../../src/features/dashboard/DashboardView.jsx';
import { ShoppingPreview } from '../../src/features/dashboard/ShoppingPreview.jsx';
import { TodayMeal } from '../../src/features/dashboard/TodayMeal.jsx';
import { createI18n, createLocaleFormatters } from '../../src/i18n/index.js';
import { de } from '../../src/i18n/locales/de.js';
import { dayLabel } from '../../src/utils/dates.js';
import { isoDay } from '../helpers.jsx';

const es = { dashboard: {
  'header.title': '¿Qué tenemos en casa?',
  'summary.pantryTitle': 'Productos registrados',
  'summary.pantryWithLow': 'Unidades aprox.: {units} · {low} por debajo',
  'planning.label': 'Plan de comidas y cocina',
  'today.heading': 'Hoy en la mesa',
  'today.portions': 'Raciones previstas: {count}',
  'today.change': 'Cambiar el plan de hoy',
  'alerts.heading': 'Caduca pronto',
  'alerts.viewStock': 'Ver despensa',
  'alerts.expired': 'Caducado ({days} d.)',
  'alerts.today': 'Caduca hoy',
  'alerts.remaining': 'Quedan {days} d.',
  'alerts.itemDetails': 'Fecha {date} · {amount} {unit}',
  'alerts.lowStock': { one: '{formattedCount} producto bajo mínimo', other: '{formattedCount} productos bajo mínimo' },
  'shopping.heading': 'Compra pendiente',
  'shopping.openCount': '{count} pendientes',
  'shopping.itemQuantity': '{name} × {count}',
  'shopping.remaining': { one: '{formattedCount} artículo más', other: '{formattedCount} artículos más' },
  'shopping.openList': 'Abrir lista de la compra'
} };
const localeProps = () => ({
  t: createI18n({ de, es }, { strict: true }).forLocale('es-ES').t,
  formats: createLocaleFormatters('es-ES')
});
const date = '2026-01-03';

describe('I18N-04 dashboard presentation', () => {
  test('translates summary labels and numbers without redirecting canonical navigation or changing child features', () => {
    const onNavigate = vi.fn();
    render(<DashboardView {...localeProps()} editingDisabled onNavigate={onNavigate}
      stockCount={2} totalStockUnits={12.5} lowCount={1} totalPortions={0}
      availableMealCount={0} mealCount={0} catalogCount={0} shopping={[]} expiring={[]}
      days={[date]} planByDate={{}} meals={[]} fileUrls={{}} cookBySlot={{}}
      needs={{ byStock: new Map() }} fillPlan={vi.fn()} setPickerDay={vi.fn()} setCookPicker={vi.fn()} />);
    expect(screen.getByRole('heading', { name: '¿Qué tenemos en casa?' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Kochplan für die Woche' }).disabled).toBe(true);
    expect(screen.getByRole('group', { name: 'Essensplan' }).disabled).toBe(true);
    expect(screen.getByRole('heading', { name: 'Kochplan für die Woche' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Essensplan' })).toBeTruthy();
    expect(screen.getByText('Spartipp')).toBeTruthy();
    const card = screen.getByRole('button', { name: /Productos registrados.*12,5.*1 por debajo/ });
    fireEvent.click(card);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('stock');
  });

  test('localizes today without changing the date passed to planning or the stored meal name', () => {
    const meal = { id: 'm1', name: 'Casa {count} <b>' };
    const plan = Object.freeze({ mealId: meal.id, portions: 2.5 });
    const onPlan = vi.fn();
    const { rerender } = render(<TodayMeal {...localeProps()} date={date} entry={plan}
      meals={[meal]} fileUrls={{}} onPlan={onPlan} />);
    const section = within(screen.getByRole('region', { name: 'Hoy en la mesa' }));
    expect(section.getByText('sáb, 03/01')).toBeTruthy();
    expect(section.getByRole('heading', { name: meal.name })).toBeTruthy();
    expect(section.getByText('Raciones previstas: 2,5')).toBeTruthy();
    fireEvent.click(section.getByRole('button', { name: 'Cambiar el plan de hoy' }));
    expect(onPlan).toHaveBeenCalledExactlyOnceWith(date);
    expect(plan).toEqual({ mealId: 'm1', portions: 2.5 });

    rerender(<TodayMeal date={date} entry={plan} meals={[]} fileUrls={{}} onPlan={onPlan} />);
    expect(screen.getByText(dayLabel(date))).toBeTruthy();
    expect(screen.getByText('Das geplante Gericht ist nicht mehr verfügbar.')).toBeTruthy();
  });

  test('translates expiry text without changing its thresholds, quantities or user content', () => {
    const make = (offset, id) => ({ id, name: 'Name ' + id, expiry: isoDay(offset),
      closed: 1, opened: 0.5, unit: 'User unit' });
    const onNavigate = vi.fn();
    const { rerender } = render(<DashboardAlerts {...localeProps()}
      expiring={[make(-1, 'a'), make(0, 'b'), make(3, 'c'), make(4, 'd'), make(14, 'e'), make(15, 'f')]}
      lowCount={1} onNavigate={onNavigate} />);
    const region = within(screen.getByRole('region', { name: 'Caduca pronto' }));
    const rows = region.getAllByRole('listitem');
    expect(rows.map(row => row.dataset.severity)).toEqual(['danger', 'danger', 'danger', 'warning', 'warning', 'warning']);
    expect(within(rows[0]).getByText('Caducado (1 d.)')).toBeTruthy();
    expect(within(rows[1]).getByText('Caduca hoy')).toBeTruthy();
    expect(within(rows[2]).getByText('Quedan 3 d.')).toBeTruthy();
    expect(within(rows[3]).getByText('Quedan 4 d.')).toBeTruthy();
    expect(within(rows[4]).getByText('Quedan 14 d.')).toBeTruthy();
    expect(within(rows[5]).queryByText(/Quedan/)).toBeNull();
    expect(within(rows[0]).getByText(/Fecha .* · 1,5 User unit/)).toBeTruthy();
    expect(region.getByText('1 producto bajo mínimo')).toBeTruthy();
    fireEvent.click(region.getByRole('button', { name: 'Ver despensa' }));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('stock');
    rerender(<DashboardAlerts {...localeProps()} expiring={[]} lowCount={2} onNavigate={onNavigate} />);
    expect(region.getByText('2 productos bajo mínimo')).toBeTruthy();
  });

  test('preserves shopping names and counts only open items when translating the preview', () => {
    const onNavigate = vi.fn();
    const items = Object.freeze(Array.from({ length: 8 }, (_, i) =>
      Object.freeze({ id: String(i), name: 'User {count} ' + i, qty: i === 0 ? 2 : 1, done: i === 7 })));
    const { rerender } = render(<ShoppingPreview {...localeProps()} shopping={items} onNavigate={onNavigate} />);
    const region = within(screen.getByRole('region', { name: 'Compra pendiente' }));
    expect(region.getByText('7 pendientes')).toBeTruthy();
    expect(region.getAllByRole('listitem')).toHaveLength(5);
    expect(region.getByText('User {count} 0 × 2')).toBeTruthy();
    expect(region.getByText('2 artículos más')).toBeTruthy();
    expect(region.queryByText('User {count} 7')).toBeNull();
    fireEvent.click(region.getByRole('button', { name: 'Abrir lista de la compra' }));
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith('shopping');
    rerender(<ShoppingPreview {...localeProps()} shopping={items.slice(0, 6)} onNavigate={onNavigate} />);
    expect(region.getByText('1 artículo más')).toBeTruthy();
  });
});
