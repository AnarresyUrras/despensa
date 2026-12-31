import {expect,test} from 'vitest';
import {compareReviewedFlyer,confirmLocalFlyerRow,flyerReferenceEvidence,parseFlyerPageSelection} from '../../src/domain/flyers/flyerReview.js';
import {normalizeNewsletterOffer,newsletterOfferCandidates,verifiedFlyerMetadata,verifiedManualFlyerMetadata} from '../../src/domain/newsletterOffers.js';
import {extractFlyerPage,confirmFlyerPromotion} from '../../src/domain/flyers/flyerEvidence.js';
import {selectFlyerPdfPages,pdfFlyerBoxes,readLocalFlyers} from '../../src/services/flyers/flyerReader.js';
import {productPriceTimeline} from '../../src/domain/productPriceTimeline.js';
const meta={retailer:'Lidl',channel:'store',region:'12345',validFrom:'2027-01-04',validUntil:'2027-01-09',sourceUrl:'https://www.lidl.de/fictional'};
const candidate={...meta,page:1,name:'Fixture milk',quantity:500,unit:'ml',priceCents:99,type:'promotion',condition:'unknown',conditionText:'',reasons:['review-required']};
const form={name:candidate.name,price:'0,99',quantity:'500',unit:'ml',condition:'unconditional',conditionText:'',validFrom:meta.validFrom,validUntil:meta.validUntil,verified:true};
const products=[{id:'p1',name:'Fixture milk',packUnit:'ml'}];
const makeRow=(id,source='purchase',extra={})=>({key:JSON.stringify([source,id,'l1']),date:'2027-01-02',productId:'p1',source,
  comparableQuantity:.5,unit:'l',unitCents:400,amountCents:200,retailer:{label:'Fixture shop'},...extra});
const unclassified=makeRow('p1'),delivery=makeRow('p2'),observed=makeRow('p3','catalog');
const context={confirmed:{storageVersion:2,products,purchases:[{id:'p1',lines:[{id:'l1'}]},{id:'p2',invoice:{source:'rewe-delivery'},lines:[{id:'l1'}]}]},
  today:'2027-01-05',region:'12345',timeline:[unclassified,delivery,observed,makeRow('other','purchase',{productId:'p2'}),makeRow('old','purchase',{date:'2025-01-01'})]};
test('page selection is explicit and bounded, retaining original numbers',()=>{
  expect(parseFlyerPageSelection('1-3, 5, 102')).toEqual([1,2,3,5,102]);expect(parseFlyerPageSelection('')).toBeUndefined();
  for(const s of ['1-81','0','201','4-2','1, 1','1-2,2','1,','foo'])expect(parseFlyerPageSelection(s)).toBeNull();
  expect(selectFlyerPdfPages(102,[1,5,102])).toEqual([1,5,102]);expect(()=>selectFlyerPdfPages(102)).toThrow();expect(()=>selectFlyerPdfPages(201,[1])).toThrow();
  for(const pages of [[1,1],[0],[103],Array.from({length:81},(_,i)=>i+1)])expect(()=>selectFlyerPdfPages(102,pages)).toThrow();
});
test('refuses unverified, ordinary, starting-price-only, malformed and out-of-scope evidence',()=>{
  expect(confirmLocalFlyerRow(candidate,meta,form)).toMatchObject({unitCents:198,condition:'unconditional'});
  for(const extra of [{verified:false},{verified:'false'},{quantity:''},{quantity:'1/2'},{price:'0.999'},{price:'-0.99'},{validFrom:'2027-01-01'},{validUntil:'2027-01-10'},{condition:''}])expect(confirmLocalFlyerRow(candidate,meta,{...form,...extra})).toBeNull();
  expect(confirmLocalFlyerRow({...candidate,type:'ordinary'},meta,form)).toBeNull();
  expect(confirmLocalFlyerRow({...candidate,reasons:['starting-price-only']},meta,form)).toBeNull();
  expect(confirmLocalFlyerRow({...candidate,region:'99999'},meta,form)).toBeNull();
  for(const sourceUrl of ['https://www.lidl.de/fictional?tracking=foo','http://www.lidl.de/','https://lidl.de.evil.test/','https://a@lidl.de/','https://www.lidl.de/#secret'])expect(verifiedFlyerMetadata({...meta,sourceUrl})).toBeNull();
  expect(verifiedFlyerMetadata({...meta,validFrom:'2027-02-31'})).toBeNull();
});
test('preserves and discloses a printed loyalty condition, never downgrades it',()=>{
  const loyalty={...candidate,condition:'conditional',conditionText:'Lidl Plus'};
  expect(confirmLocalFlyerRow(loyalty,meta,form)).toBeNull();
  const row=confirmLocalFlyerRow(loyalty,meta,{...form,condition:'conditional',conditionText:'Coupon'});
  expect(row.conditionText).toBe('Lidl Plus; Coupon');
  expect(compareReviewedFlyer(row,context,new Set([unclassified.key])).reason).toBe('condition');
});
test('only reviewer-confirmed matching-channel paid references; known delivery cannot become store',()=>{
  const row=confirmLocalFlyerRow(candidate,meta,form);
  expect(flyerReferenceEvidence(row,context).map(p=>[p.key,p.knownChannel])).toEqual([[unclassified.key,null],[delivery.key,'delivery']]);
  expect(compareReviewedFlyer(row,context,new Set()).reason).toBe('no-confirmed-price');
  expect(compareReviewedFlyer(row,context,new Set([delivery.key,observed.key])).reason).toBe('no-confirmed-price');
  expect(compareReviewedFlyer(row,context,new Set([unclassified.key,delivery.key])).alert).toMatchObject({unitCents:198,referenceUnitCents:400,referenceCount:1});
  expect(compareReviewedFlyer(row,{...context,confirmed:null},new Set([unclassified.key])).state).toBe('unavailable');
  expect(compareReviewedFlyer(row,{...context,region:'99999'},new Set([unclassified.key])).reason).toBe('region');
});
test('a verified delivery invoice can compare delivery offers without inference from retailer name',()=>{
  const deliveryMetadata={...meta,retailer:'REWE',channel:'delivery',sourceUrl:'https://www.rewe.de/fictional'};
  const row=confirmLocalFlyerRow({...candidate,...deliveryMetadata},deliveryMetadata,form);
  expect(compareReviewedFlyer(row,context,new Set()).alert).toMatchObject({referenceCount:1,referenceUnitCents:400});
});
test('deduplicates equivalent package units; blocks invalid region, channel, dates, ambiguous products and nonpositive amounts',()=>{
  const row=confirmLocalFlyerRow(candidate,meta,form);
  const input={products,timeline:context.timeline,today:context.today,region:context.region,channel:'store',purchaseChannels:new Map([[unclassified.key,'store']])};
  expect(newsletterOfferCandidates([row,{...row,quantity:.5,unit:'l'}],input).alerts).toHaveLength(1);
  expect(newsletterOfferCandidates([row],{...input,alertedKeys:new Set([row.key])}).alerts).toEqual([]);
  expect(newsletterOfferCandidates([row],{...input,today:'2027-01-10'}).review[0].reason).toBe('inactive');
  expect(newsletterOfferCandidates([row],{...input,products:[...products,{id:'p2',name:'Fixture milk'}]}).review[0].reason).toBe('ambiguous');
  for(const change of [{amountCents:0},{comparableQuantity:0}])expect(newsletterOfferCandidates([row],{...input,timeline:[{...unclassified,...change}]}).alerts).toEqual([]);
  expect(normalizeNewsletterOffer({...row,quantity:0})).toBeNull();
  expect(normalizeNewsletterOffer({...row,priceCents:1.5})).toBeNull();
});
const b=(text,x,y,w=100,h=20,score=.98)=>({text,score,poly:[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]});
const read=(items,metadata=meta,nativeItems=[])=>extractFlyerPage({items,nativeItems,width:1000,height:1500,page:1,metadata});
test('groups visual price anchors independently, uses same-card printed measures and keeps loyalty separate',()=>{
  const rows=read([b('Fixture beans',30,250,180),b('Je 2 × 250 g; 1 kg = 4,00',30,273,240),b('-20%',30,300),b('2,00',90,330,120,65),b('2,50',250,334,70,20),
    b('Fixture oil',620,250,130),b('Je 1 l',620,273,70),b('Mit Lidl Plus',620,300,150),b('-30%',620,320),b('3,50*',670,350,120,65)]);
  expect(rows).toHaveLength(2);expect(rows[0]).toMatchObject({name:'Fixture beans',quantity:500,unit:'g',priceCents:200,printedRateMatches:true,condition:'unknown'});
  expect(rows[1]).toMatchObject({name:'Fixture oil',quantity:1,unit:'l',priceCents:350,condition:'conditional',conditionText:'Mit Lidl Plus'});
  expect(confirmFlyerPromotion(rows[0],{condition:'unconditional',conditionText:''},'pending')).toBeNull();
});
test('native PDF hidden price ignored and conflicting ranges are review-only; XTRA never public',()=>{
 const md={...meta,retailer:'Kaufland',sourceUrl:'https://filiale.kaufland.de/prospekte.html'};
 const range=read([b('Fixture spread',80,160),b('Je 125–150 g',80,185),b('-20%',80,207),b('1,19',80,240,100,60)],md,[b('0,99',80,240,100,60)])[0];
 expect(range).toMatchObject({priceCents:119,quantity:null});expect(range.reasons).toContain('conflicting-package');
 expect(confirmLocalFlyerRow(range,md,{...form,name:'Fixture spread',price:'1,19',quantity:'',unit:'g'})).toBeNull();
 const xtra=read([b('Fixture spread',80,160),b('Je 125–150 g',80,185),b('Mit Kaufland Card XTRA',80,207,220),b('0,99',80,240,100,60)],md)[0];
 expect(xtra).toMatchObject({condition:'conditional',quantity:null,conditionText:'Mit Kaufland Card XTRA'});
 expect(confirmFlyerPromotion(xtra,{condition:'unconditional',quantity:150,unit:'g',conditionText:''},'confirmed-promotion')).toBeNull();
});
test('reads wrapped unit rates; flags ordinary headings, starting price and unknown package',()=>{
 const r=read([b('Fixture cans',80,160),b('Je 3 x 200 g; 1 kg =',80,185,170),b('5,00; Standard-',80,207,150),b('3,00',80,240,100,60)])[0];expect(r).toMatchObject({quantity:600,unit:'g',printedRateMatches:true});
 const unknown=read([b('Fixture drink',80,160),b('Je 11',80,185),b('-30%',80,212),b('1,00',80,240,100,60)])[0];expect(unknown.reasons).toContain('unknown-quantity');
 const ordinary=read([b('Dauerhaft im Sortiment',250,30,500,40),b('Fixture fruit',20,420,150),b('Je 500 g',20,515),b('1,50',240,500,120,60)])[0];expect(ordinary.type).toBe('ordinary');
 const starting=read([b('Fixture variety',80,160),b('Je 250 g',80,185),b('ab',55,240,25,25),b('1,00',80,240,100,60)])[0];expect(starting.reasons).toContain('starting-price-only');
});
test('normalizes native positions, skips rotated or invalid spans and cancels input before processing',async()=>{
 const v={convertToViewportPoint:(x,y)=>[x,700-y]};
 const rows=pdfFlyerBoxes([{str:'Fixture',width:100,height:20,transform:[20,0,0,20,50,600]},{str:'rotated',width:100,height:20,transform:[0,20,20,0,50,600]}],v);
 expect(rows).toHaveLength(1);expect(rows[0].poly[0]).toEqual([50,80]);
 const controller=new AbortController();controller.abort();
 await expect(readLocalFlyers([],{metadata:meta,signal:controller.signal})).rejects.toMatchObject({code:'FLYER_ABORT'});
 await expect(readLocalFlyers([new Blob(['x'],{type:'text/html'})],{metadata:meta})).rejects.toMatchObject({code:'FLYER_FILE'});
});
test('historical corrected exact package quantity changes flyer comparison without changing spend',()=>{
 const product={id:'p1',name:'Fixture milk',packUnit:'ml',packSize:500};
 const data={storageVersion:2,products:[product],retailers:[],purchases:[{id:'p1',date:'2027-01-02',store:'Fixture shop',retailerId:null,currency:'EUR',totalCents:396,couponCents:0,lines:[{id:'l1',productId:'p1',packUnit:'ml',packSize:1000,packageCount:4,amountCents:396,onOffer:false}]}]};
 const next=structuredClone(data);next.purchases[0].lines[0].packSize=500;
 const build=confirmed=>({confirmed,today:context.today,region:context.region,timeline:productPriceTimeline({data:confirmed,pricing:new Map(),voided:new Set(),today:context.today})});
 const offer=confirmLocalFlyerRow(candidate,meta,{...form,quantity:'1000',price:'1,49'});
 const before=build(data),after=build(next);
 expect(compareReviewedFlyer(offer,before,new Set([before.timeline[0].key])).state).toBe('not-cheaper');
 expect(compareReviewedFlyer(offer,after,new Set([after.timeline[0].key])).alert).toMatchObject({referenceUnitCents:198,unitCents:149});
 expect(before.timeline[0].amountCents).toBe(after.timeline[0].amountCents);
});

test('local manual review needs no URL; automated offers still require the verified official link',()=>{
 const manual={...meta,sourceUrl:null};
 expect(verifiedManualFlyerMetadata(manual)).toEqual(manual);
 expect(verifiedFlyerMetadata(manual)).toBeNull();
 expect(verifiedManualFlyerMetadata({...manual,sourceUrl:'https://evil.example/'})).toBeNull();
 const reviewed=confirmLocalFlyerRow({...candidate,sourceUrl:null},manual,form);
 expect(reviewed.sourceUrl).toBeNull();
 expect(normalizeNewsletterOffer(reviewed)).toBeNull();
 expect(compareReviewedFlyer(reviewed,context,new Set([unclassified.key])).state).toBe('cheaper');
 expect(confirmLocalFlyerRow({...candidate,sourceUrl:null}, {...manual,region:'wrong'},form)).toBeNull();
});

test('discount magnitudes and previous prices do not split the product away from its displayed current price',()=>{
 const items=[b('Fixture vinegar',80,270,120),b('Je 500 ml',80,296,90),b('(1 l = 2,98)',80,319,105),
   b('0,20€',85,350,145,55),b('1,69',138,412,50,24),b('1,49',106,440,92,55),
   b('Fixture oil',620,590,125),b('Je 500 ml',620,620,92),b('(1 l = 7,98)',620,643,105),
   b('−1,00 €',600,675,220,82),b('4,99',700,755,100,50),b('3,99',580,801,268,95)];
 const native=[b('-0,20€',83,347,148,55),b('-1,00€',600,675,220,82)];
 const rows=read(items,meta,native);
 expect(rows).toHaveLength(2);
 expect(rows[0]).toMatchObject({name:'Fixture vinegar',priceCents:149,quantity:500,unit:'ml',printedRateMatches:true});
 expect(rows[0].priceBox.y).toBeCloseTo(440/1500);
 expect(rows[1]).toMatchObject({name:'Fixture oil',priceCents:399,quantity:500,unit:'ml',printedRateMatches:true});
 expect(rows[1].priceBox.y).toBeCloseTo(801/1500);
});
test('nearby fragmented minus sign suppresses a monetary discount without inventing a missing current price',()=>{
 const onlyDiscount=read([b('Fixture tea',100,200,125),b('Je 250 g',100,223,80),b('−',102,260,18,42),b('0,50 €',126,260,120,56),b('3,99',140,320,58,18)]);
 expect(onlyDiscount.map(row=>row.priceCents)).not.toContain(50);
 expect(onlyDiscount.map(row=>row.priceCents)).not.toContain(349);
 const current=read([b('Fixture tea',100,200,125),b('Je 250 g',100,223,80),b('- ',102,260,18,42),b('0,50 €',126,260,120,56),b('3,99',140,320,58,18),b('3,49',110,345,110,56)]);
 expect(current).toHaveLength(1);
 expect(current[0]).toMatchObject({name:'Fixture tea',quantity:250,priceCents:349});
});

test('labels distinguish a previous price from the current amount and preserve an ambiguous pair for explicit review',()=>{
 const labelled=read([b('Fixture juice',80,270,120),b('Je 1 l',80,296,90),b('statt',85,350,55,24),b('2,99',150,340,105,55),b('jetzt',85,425,55,24),b('2,49',150,413,110,55)]);
 expect(labelled.map(row=>row.priceCents)).toEqual([249]);
 const ambiguous=read([b('Fixture tea',100,200,125),b('Je 250 g',100,223,80),b('-0,50€',100,250,180,60),b('3,99',135,315,120,54),b('3,49',110,375,130,54),b('3,49',150,380,130,54)]);
 expect(ambiguous.map(row=>row.priceCents)).not.toContain(50);
 expect(ambiguous.map(row=>row.priceCents)).toContain(399);
 expect(ambiguous.every(row=>row.reasons.includes('nearby-ambiguous-evidence'))).toBe(true);
 expect(read([b('Fixture tea',100,200,125),b('Je 250 g',100,223,80),b('-,99',110,300,120,60)]).map(row=>row.priceCents)).toEqual([99]);
});
