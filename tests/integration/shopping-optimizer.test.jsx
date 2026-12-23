import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ShoppingOptimizer, ShoppingRecommendationNote } from '../../src/features/shopping/ShoppingOptimizer.jsx';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';
import { consumptionCalendarDate } from '../../src/domain/inventory/consumptionRules.js';

const day = consumptionCalendarDate();
const rice = { id:'rice', name:'Reis', qty: 1, unit: null, done:false, auto:false };
const beans = { id:'beans', name:'Bohnen', qty: 1, unit: null, done:false, auto:false };
const data = { storageVersion: 2, householdId:'home', stock:[], retailers:[], purchases:[],
  shopping:[rice,beans], products:[{ id:'p-rice', name:'Reis', packSize:500,packUnit:'g',stockUnit:'packages' },
    { id:'p-beans', name:'Bohnen', packSize:500,packUnit:'g',stockUnit:'packages' }] };
const obs = (id,shop,amountCents) => ({ id, shop, amountCents, size:500, unit:'g', date:day });
const pricing = new Map([['p-rice',{ usualCents:500,targetCents:200,observations:[obs('a','A',100),obs('b','B',300)] }],
  ['p-beans',{ usualCents:400,targetCents:200,observations:[obs('c','A',400),obs('d','B',100)] }]]);
const t = i18n.forLocale('de').t;
const formats = createLocaleFormatters('de');
const button = name => screen.getByRole('button',{name,exact:true});

it('compares historical baskets, filters stores, confirms a selected item and retains original quantities', async () => {
  const refresh = vi.fn();
  const onApply = vi.fn((_payload, callback) => { callback(); return true; });
  const context = { pricing, pricingReady:true, voidsReady:true, voided:new Set(), enabled:false, onApply };
  const props = { data, items:data.shopping, context, recommendationRead:{ ready:true, plans:new Map(),refresh }, t, formats };
  const { container } = render(<ShoppingOptimizer {...props}/>);
  const disclosure = container.querySelector('details');
  disclosure.open = true;
  fireEvent(disclosure,new Event('toggle'));
  await waitFor(() => expect(screen.getByRole('region',{name:'Mehrere Geschäfte'})).toBeTruthy());
  fireEvent.change(screen.getByLabelText('Kosten je zusätzlichem Geschäft (€)'), {target:{value:'1.00'}});
  const multi = screen.getByRole('region',{name:'Mehrere Geschäfte'});
  expect(multi.textContent).toMatch(/3,00\s*€/u);
  expect(multi.textContent).toContain('Preisnotiz');
  fireEvent.click(screen.getByLabelText('A'));
  expect(multi.textContent).toContain('Keine passende Auswahl');
  fireEvent.click(screen.getByLabelText('A'));
  fireEvent.click(within(multi).getByRole('button',{name:'Vorgeschlagene Zuordnung prüfen'}));
  expect(onApply).not.toHaveBeenCalled();
  const confirmation = screen.getByRole('region',{name:'Einkaufsplan bestätigen'});
  fireEvent.click(within(confirmation).getByRole('checkbox',{name:/Bohnen/u}));
  fireEvent.click(button('Auswahl auf Liste übernehmen'));
  await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
  expect(onApply.mock.calls[0][0]).toMatchObject({ entries:[{ id:'rice', expected:rice,
    plan:{ shop:'A', packages:1, estimatedCents:100, shopping:rice } }] });
  expect(refresh).toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toContain('Kein Kauf erfasst');
  expect(data.shopping).toEqual([rice,beans]);
});

it('marks missing requirements and refuses a stale confirmation when a peer changes the list', async () => {
  const onApply = vi.fn();
  const context = { pricing,pricingReady:true,voidsReady:true,voided:new Set(),enabled:false,onApply };
  const props = { data,items:data.shopping,context,recommendationRead:{ready:true,plans:new Map(),refresh:vi.fn()},t,formats };
  const {container,rerender} = render(<ShoppingOptimizer {...props}/>);
  const disclosure = container.querySelector('details');
  disclosure.open=true;
  fireEvent(disclosure,new Event('toggle'));
  await waitFor(()=>expect(screen.getByRole('region',{name:'Ein Geschäft'})).toBeTruthy());
  fireEvent.click(within(screen.getByRole('region',{name:'Ein Geschäft'})).getByRole('button',{name:'Vorgeschlagene Zuordnung prüfen'}));
  const changedRice={...rice,qty:2};
  rerender(<ShoppingOptimizer {...props} data={{...data,shopping:[changedRice,beans]}} items={[changedRice,beans,
    {id:'unknown',name:'Unbekannt',qty:1,done:false}]}/>);
  expect(screen.getByText('Kein passendes Katalogprodukt.')).toBeTruthy();
  expect(button('Auswahl auf Liste übernehmen').disabled).toBe(true);
  expect(onApply).not.toHaveBeenCalled();
});

it('labels persisted estimates as historical and allows removing only the advice', () => {
  const remove=vi.fn();
  render(<ShoppingRecommendationNote plan={{shop:'A',packages:2,packageSize:500,unit:'g',estimatedCents:200,observedOn:day}}
    t={t} formats={formats} onRemove={remove}/>);
  expect(screen.getByText(/Historische Schätzung/u)).toBeTruthy();
  fireEvent.click(button('Einkaufsvorschlag entfernen'));
  expect(remove).toHaveBeenCalledOnce();
});
