import { expect, test } from 'vitest';
import { matchingReceiptProducts, receiptPackageSuggestion } from '../../src/features/spending/receiptProductQuickEntry.js';
test('uses explicit trailing physical sizes but not multipacks, ambiguous units or inferred quantities',()=>{
  expect(receiptPackageSuggestion('Rice 500g')).toEqual({packSize:'500',packUnit:'g'});
  expect(receiptPackageSuggestion('Juice 1,5 L')).toEqual({packSize:'1500',packUnit:'ml'});
  expect(receiptPackageSuggestion('Rice 2 x 500 g')).toEqual({});
  expect(receiptPackageSuggestion('Rice 4x500g')).toEqual({});
  expect(receiptPackageSuggestion('Rice 150')).toEqual({});
  expect(receiptPackageSuggestion('Rice 500 g 1 kg')).toEqual({});
});
test('matches only normalized exact names or nonempty equal EANs',()=>{
  const milk={id:'a',name:'H Milch',ean:'123'};
  const other={id:'b',name:'Andere',ean:''};
  expect(matchingReceiptProducts({description:'  h   milch ',ean:''},[milk,other])).toEqual([milk]);
  expect(matchingReceiptProducts({description:'Milk',ean:'123'},[milk,other])).toEqual([milk]);
  expect(matchingReceiptProducts({description:'Milch',ean:''},[milk,other])).toEqual([]);
});
