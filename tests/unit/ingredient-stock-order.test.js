import { expect,test } from 'vitest';
import { ingredientStockOrder } from '../../src/features/recipes/ingredientStockOrder.js';

test('uses the account locale, numeric sorting, accent and case insensitivity',()=>{
  const values=['Oregano','ñame','Nuez','áloe','arroz 10','Arroz 2'].map((name,index)=>({id:String(index),name}));
  expect([...values].sort(ingredientStockOrder('es')).map(row=>row.name)).toEqual(['áloe','Arroz 2','arroz 10','Nuez','ñame','Oregano']);
  expect([...values].sort(ingredientStockOrder('de')).map(row=>row.name)).toEqual(['áloe','Arroz 2','arroz 10','ñame','Nuez','Oregano']);
});
