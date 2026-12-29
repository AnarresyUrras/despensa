import { describe, expect, test } from 'vitest';
import { isActivePromotion, promotionRows, validPromotion, promotionUnitPrice } from '../../src/features/catalog/activePromotions.js';
import { deriveNotifications } from '../../src/features/notifications/notificationRules.js';
import { isPromotionShoppingAdd } from '../../src/domain/promotionShopping.js';

const today = '2026-03-29';
const product = { id:'p1', name:'Rice', targetPrice:2, normalizedProduct:{ packSize:500,packUnit:'g' },
  priceHistory:[{id:'historical',date:today,shop:'Market',size:500,price:1,unit:'g'}] };
const promo = { id:'00000000-0000-4000-8000-000000000001',revision:1,productId:'p1',shop:'Market',source:'Fictional flyer',
  date:today,validFrom:today,validUntil:'2026-04-04',size:1000,unit:'g',amountCents:300,active:true };
const stock = { id:'s1',productId:'p1',name:'Rice',closed:1,opened:0,min:2 };
const rows = (items=[promo], stocks=[stock], shopping=[], products=[product])=>promotionRows(items,products,stocks,shopping,today);

describe('active promotions',()=>{
  test('requires explicit valid dates, source and observed date; validates physical units and boundaries',()=>{
    expect(isActivePromotion(promo,today)).toBe(true);
    expect(isActivePromotion(promo,promo.validUntil)).toBe(true);
    expect(isActivePromotion(promo,'2026-04-05')).toBe(false);
    expect(isActivePromotion({...promo,validFrom:'2026-03-30'},today)).toBe(false);
    expect(isActivePromotion({...promo,date:'2026-03-30'},today)).toBe(false);
    for(const patch of [{date:'2026-02-29'},{validUntil:''},{source:' '},{active:false},{amountCents:0},{unit:'kg'},{size:0},{unit:'pieces',size:1.2}]) {
      expect(isActivePromotion({...promo,...patch},today)).toBe(false);
    }
    expect(validPromotion({...promo,validUntil:'2026-03-28'})).toBe(false);
    expect(promotionUnitPrice(promo)).toBe(300);
  });
  test('ranks actual need and target ahead of other or historical rows without assuming a missing stock',()=>{
    const second = {...product,id:'p2',name:'Flour'};
    const unrelated = {...promo,id:'2',productId:'p2',amountCents:100};
    const incompatible = {...promo,id:'3',unit:'ml'};
    const expired = {...promo,id:'4',active:false};
    const result = rows([unrelated,expired,incompatible,promo], [stock], [], [product,second]);
    expect(result.map(r=>r.id)).toEqual([promo.id,'3','2','4']);
    expect(result[0]).toMatchObject({listed:false,stockCount:1,stockAmount:500,stockAmountUnit:'g',stockAmountKind:'known',low:true,need:true,belowTarget:true,compatible:true});
    expect(rows([promo],[{...stock,opened:1}])[0]).toMatchObject({stockAmount:500,stockAmountKind:'partial'});
    expect(rows([promo],[{...stock,opened:1,openedRemaining:250,remainingEstimated:true}])[0]).toMatchObject({stockAmount:750,stockAmountKind:'estimated'});
    expect(result[1]).toMatchObject({compatible:false,belowTarget:false});
    expect(result[2]).toMatchObject({stockCount:null,need:false});
    expect(rows([promo],[],[{id:'manual-shopping:fixture',name:'  RICE ',done:true}])[0].listed).toBe(true);
    expect(rows([promo],[],[{id:'recipe',stockId:'s1',name:'different',done:false}])[0].listed).toBe(false);
    expect(rows([promo],[stock],[{id:'recipe',stockId:'s1',name:'different',done:false}])[0].listed).toBe(true);
  });
  test('alerts only current needed below-target compatible promotions, one per product/market, with preferences and stable evidence',()=>{
    const derive = (activePromotions, preferences) => deriveNotifications({today,offers:[product],activePromotions,preferences});
    expect(derive([])).toEqual([]);
    const duplicates=rows([promo,{...promo,id:'duplicate',shop:'MARKET',amountCents:350}]);
    const [alert] = derive(duplicates);
    expect(derive(duplicates)).toHaveLength(1);
    expect(alert).toMatchObject({category:'offer',entityId:'p1',promotionId:promo.id,promotion:true,validUntil:promo.validUntil});
    expect(derive(rows([promo]))[0].id).toBe(alert.id);
    expect(derive(rows([promo]),{offer:false})).toEqual([]);
    expect(derive(rows([promo],[]))).toEqual([]);
    expect(derive(rows([{...promo,date:'2026-03-01'}]),{offerDays:7})).toEqual([]);
    expect(derive(rows([{...promo,active:false}]))).toEqual([]);
    expect(derive(rows([promo],[stock],[],[product,{...product,id:'other'}]))).toEqual([]);
  });
  test('shopping command has exact promotion id, revision and confirmed package count only',()=>{
    expect(isPromotionShoppingAdd({id:promo.id,revision:1,packages:2})).toBe(true);
    for (const patch of [{packages:0},{packages:1.1},{revision:0},{id:'bad'},{qty:500}])
      expect(isPromotionShoppingAdd({id:promo.id,revision:1,packages:2,...patch})).toBe(false);
  });
});
