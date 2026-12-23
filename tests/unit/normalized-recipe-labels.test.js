import { expect,test } from 'vitest';
import { isNormalizedRecipeMutation } from '../../src/domain/normalizedRecipeMutation.js';

test('recipe labels are optional, booleans and nullable freezability are validated without inventory writes',()=>{
  const base={ id:'fixture', expected:{id:'fixture',portions:2}, changes:{recipeToTry:true,recipeFreezable:null} };
  expect(isNormalizedRecipeMutation(base)).toBe(true);
  for(const value of [true,false,null]) expect(isNormalizedRecipeMutation({...base, changes:{recipeFreezable:value}})).toBe(true);
  for(const value of ['',0,'false',{},[]]) expect(isNormalizedRecipeMutation({...base,changes:{recipeFreezable:value}})).toBe(false);
  for(const value of ['',0,'false',null,{},[]]) expect(isNormalizedRecipeMutation({...base,changes:{recipeToTry:value}})).toBe(false);
  expect(isNormalizedRecipeMutation({...base,changes:{recipeToTry:true,portions:3}})).toBe(false);
  expect(isNormalizedRecipeMutation({...base,changes:{name:'Legacy edit'}})).toBe(true);
});
