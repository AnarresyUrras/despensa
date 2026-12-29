import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { expect,test,vi } from 'vitest';
import { ShoppingForecast } from '../../src/features/shopping/ShoppingForecast.jsx';
import { consumptionCalendarDate } from '../../src/domain/inventory/consumptionRules.js';
import { i18n,createLocaleFormatters } from '../../src/i18n/index.js';

const today=consumptionCalendarDate();
const store='Fixture market';
const product={id:'rice',name:'Fixture rice',categoryId:'food',packSize:500,packUnit:'g'};
const data={storageVersion:2,householdId:'home',products:[product],categories:[{id:'food'}],stock:[],purchases:[],shopping:[],retailers:[]};
const item={id:'item',name:product.name,productId:product.id,qty:750,unit:'g'};
const promotion={id:'promotion',productId:product.id,shop:store,date:today,validFrom:today,validUntil:today,active:true,source:'Fixture flyer',amountCents:125,size:500,unit:'g'};
const settings={monthly:{[today.slice(0,7)]:1000},basket:[],waste:[],mealCents:null,classification:{categories:{food:'food'},expenses:{}}};
function setup(lang='de'){
  const read=vi.fn(async()=>({data:{revision:1,settings},error:null}));
  const eq=vi.fn(()=>({maybeSingle:read}));
  const client={from:vi.fn(()=>({select:()=>({eq})})),rpc:vi.fn()};
  const onNavigate=vi.fn();
  const context={enabled:true,pricingReady:true,voidsReady:true,promotionReady:true,householdId:'home',userId:'owner',client,pricing:new Map(),voided:new Set(),promotions:[promotion]};
  const props={data,items:[item],context,purchases:[],onNavigate,t:i18n.forLocale(lang).t,formats:createLocaleFormatters(lang)};
  return {props,client,onNavigate,eq};
}
test('shows rounded current offer and projected food budget, without writing or charging already checked items',async()=>{
  const {props,client,onNavigate,eq}=setup();
  const {rerender}=render(<ShoppingForecast {...props}/>);
  const panel=screen.getByRole('region',{name:'Nächster Einkauf'});
  await waitFor(()=>expect(panel.textContent).toMatch(/Voraussichtlich verbleibend:\s*7,50\s*€/u));
  expect(eq).toHaveBeenCalledWith('household_id','home');
  fireEvent.click(within(panel).getByText('Geschäfte und Preisquellen'));
  expect(panel.textContent).toMatch(/Gültiges Angebot bis/u);
  expect(panel.textContent).toMatch(/2 × 500 g/u);
  fireEvent.click(within(panel).getByRole('button',{name:'Zu den Ausgaben'}));
  expect(onNavigate).toHaveBeenCalledOnce();
  rerender(<ShoppingForecast {...props} items={[{...item,checked:true}]}/>);
  await waitFor(()=>expect(panel.textContent).toMatch(/Voraussichtlich verbleibend:\s*10,00\s*€/u));
  expect(client.rpc).not.toHaveBeenCalled();
});
test('does not expose a budget or offer from a mismatched household and supports Spanish',async()=>{
  const {props,client}=setup('es');
  const {rerender}=render(<ShoppingForecast {...props} data={{...data,householdId:'different'}}/>);
  const panel=screen.getByRole('region',{name:'Próxima compra'});
  expect(panel.textContent).toMatch('no están disponibles');
  expect(client.from).not.toHaveBeenCalled();
  rerender(<ShoppingForecast {...props}/>);
  await waitFor(()=>expect(panel.textContent).toMatch(/Saldo restante estimado:\s*7,50\s*€/u));
  rerender(<ShoppingForecast {...props} budgetMonth='2025-01'/>);
  expect(panel.textContent).toMatch('La previsión solo se calcula para el mes actual.');
});
