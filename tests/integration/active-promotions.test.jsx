import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { expect,test,vi } from 'vitest';
import { ActivePromotions } from '../../src/features/catalog/ActivePromotions.jsx';
import { promotionRows } from '../../src/features/catalog/activePromotions.js';
import { createLocaleFormatters, i18n } from '../../src/i18n/index.js';

const today='2026-03-29';
const product={id:'p1',name:'Fictional rice',categoryId:'cat1',targetPrice:2,normalizedProduct:{packSize:500,packUnit:'g'}};
const row={id:'00000000-0000-4000-8000-000000000001',revision:1,productId:'p1',shop:'Fixture market',source:'Fictional flyer',date:today,validFrom:today,validUntil:'2026-04-04',amountCents:300,size:1000,unit:'g',active:true};
const setup=(locale='de')=>{
  const products=[product],categories=[{id:'cat1',name:'Food'}];
  const promotions={ready:true,saving:false,save:vi.fn(async()=>true),retry:vi.fn()};
  const onAdd=vi.fn(async()=>true);
  const props={promotions,rows:promotionRows([row,{...row,id:'past',active:false,shop:'Other'}],products,[],[],today),products,categories,today,onAdd,busy:false,
    initialProductId:'p1',t:i18n.forLocale(locale).t,formats:createLocaleFormatters(locale)};
  render(<ActivePromotions {...props}/>);return {promotions,onAdd};
};

test('shows only current rows by default; filters historical retailer and adds explicit package quantities without purchase',async()=>{
  const {onAdd}=setup();
  expect(screen.getAllByRole('heading',{name:product.name})).toHaveLength(1);
  expect(screen.queryByText('Other',{selector:'b'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Packungen'),{target:{value:'2'}});
  fireEvent.click(screen.getByRole('button',{name:'Auf die Einkaufsliste'}));
  await waitFor(()=>expect(onAdd).toHaveBeenCalledWith({id:row.id,revision:1,packages:2}));
  expect(await screen.findByText('Auf der Einkaufsliste gespeichert')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Ansicht'),{target:{value:'past'}});
  expect(screen.getByText('Other',{selector:'b'})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Auf die Einkaufsliste'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Markt'),{target:{value:'Fixture market'}});
  expect(screen.getByText('Keine passenden Aktionen.')).toBeTruthy();
});

test('Spanish form captures date, validity and source for exact product without inventing target or changing history',async()=>{
  const {promotions}=setup('es');
  fireEvent.click(screen.getByRole('button',{name:'Registrar promoción'}));
  const form=screen.getByRole('heading',{name:'Registrar promoción'}).closest('form');
  const controls=within(form);
  fireEvent.change(controls.getByLabelText('Comercio'),{target:{value:'Prueba'}});
  fireEvent.change(controls.getByLabelText('Precio del paquete (€)'),{target:{value:'1,25'}});
  const size=controls.getByRole('spinbutton');
  fireEvent.change(size,{target:{value:'0.5'}});
  fireEvent.change(controls.getByLabelText('Unidad'),{target:{value:'kg'}});
  expect(controls.getByText(/Precio comparable: 2,50\s*€\/kg/u)).toBeTruthy();
  fireEvent.change(controls.getByLabelText('Válida hasta'),{target:{value:'2026-03-31'}});
  fireEvent.change(controls.getByLabelText('Fuente (p. ej. folleto o estantería)'),{target:{value:'Folleto ficticio'}});
  fireEvent.submit(form);
  await waitFor(()=>expect(promotions.save).toHaveBeenCalledWith(expect.objectContaining({productId:product.id,shop:'Prueba',size:500,unit:'g',amountCents:125,validUntil:'2026-03-31',source:'Folleto ficticio',revision:0})));
  await waitFor(()=>expect(screen.queryByRole('heading',{name:'Registrar promoción'})).toBeNull());
});
