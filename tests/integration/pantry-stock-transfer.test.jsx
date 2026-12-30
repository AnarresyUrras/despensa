import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StockPantryTransfer } from '../../src/features/inventory/StockPantryTransfer.jsx';
import { observePantryTransfer } from '../../src/domain/pantryStockTransfer.js';

const loc=i=>'loc-10000000-0000-4000-8000-00000000000'+i;
const product={id:'product-a',name:'Fixture rice',stockUnit:'packages',packSize:400,packUnit:'g'};
const source={id:'source',productId:product.id,locationId:loc(1),closed:3,opened:2,openedRemaining:500,remainingEstimated:true,min:0,expiry:'',notes:''};
const locations=[{id:loc(1),name:'A',customName:'A'},{id:loc(2),name:'B',customName:'B'},{id:loc(3),name:'C',customName:'C'}];
const data={stock:[source],products:[product],locations};
const kitchenLayout={walls:[{name:'West',furniture:[{name:'Unterschrank 4',locationId:loc(2)}]},{name:'East',furniture:[{name:'Obstschale',locationId:loc(3)}]}]};
afterEach(cleanup);

it('offers ordered destinations, requires explicit moved contents, and makes no write on cancel',async()=>{
  const move=vi.fn().mockResolvedValue(true);
  render(<StockPantryTransfer product={{...source,name:product.name}} locations={locations} kitchenLayout={kitchenLayout}
    observe={id=>observePantryTransfer(data,id)} onMove={move}/>);
  const clickMove=()=>fireEvent.click(screen.getByRole('button',{name:'Fixture rice umlagern'}));
  clickMove();
  const select=screen.getByLabelText('Ziel-Lagerort');
  expect([...select.querySelectorAll('optgroup')].map(g=>g.label)).toEqual(['East','West']);
  expect(screen.getByRole('option',{name:'West – Unterschrank 4'}).value).toBe(loc(2));
  expect(screen.getByRole('option',{name:'East – Obstschale'}).value).toBe(loc(3));
  fireEvent.change(select,{target:{value:loc(2)}});
  fireEvent.change(screen.getByLabelText('Geöffnete Verpackungen (max. 2)'),{target:{value:'1'}});
  expect(screen.getByRole('button',{name:'Umlagerung bestätigen'}).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Abbrechen'}));
  expect(move).not.toHaveBeenCalled();
  clickMove();
  fireEvent.change(screen.getByLabelText('Ziel-Lagerort'),{target:{value:loc(2)}});
  fireEvent.change(screen.getByLabelText('Geschlossene Verpackungen (max. 3)'),{target:{value:'1'}});
  fireEvent.change(screen.getByLabelText('Geöffnete Verpackungen (max. 2)'),{target:{value:'1'}});
  fireEvent.change(screen.getByLabelText('Mitgenommener Inhalt (max. 500 g)'),{target:{value:'200'}});
  fireEvent.click(screen.getByRole('button',{name:'Umlagerung bestätigen'}));
  await waitFor(()=>expect(move).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    stockId:source.id,locationId:loc(2),destination:null,closed:1,opened:1,openedRemaining:200
  })));
});
