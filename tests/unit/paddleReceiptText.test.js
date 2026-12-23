import { describe,it,expect } from 'vitest';
import { paddleReceiptText } from '../../src/services/receipts/paddleReceiptText.js';
const box=(text,x,y,w)=>({text,poly:[[x,y],[x+w,y+w*.05],[x+w,y+w*.05+20],[x,y+20]]});
describe('Paddle receipt geometry',()=>{
 it('groups skewed price columns on the correct rows irrespective of detector order',()=>{
  expect(paddleReceiptText([box('2,99',250,112.5,50),box('Mix Max',10,100.5,120),box('3,96',250,62.5,50),box('Bier',10,50.5,100),{text:'invalid'}])).toBe('Bier 3,96\nMix Max 2,99');
 });
 it('does not make text up from malformed boxes',()=>expect(paddleReceiptText([{text:'bad',poly:[[1,2]]},null])).toBe(''));
});
