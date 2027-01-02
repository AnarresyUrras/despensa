import { expect,test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseKauflandPackage, parseKauflandPriceEvidence, parseKauflandValidity } from '../../src/domain/newsletters/kauflandNewsletterPreview.js';
import { previewKauflandCards } from '../../scripts/kaufland-newsletter-preview.mjs';
import { normalizeNewsletterOffer, newsletterOfferCandidates } from '../../src/domain/newsletterOffers.js';

const input={currency:'EUR',region:'12345',channel:'store',cards:[
  {name:'Fixture drink',package:'je 750-ml-PET-Fl.',price:'-25%\n2,40\n1,80',deposit:'(+ 0,15 Pfand)',validity:'Gültig am 15.01.2035'},
  {name:'Fixture beans',package:'je 1,2-kg-Großpackg.',price:'AKTION\nnur\n3.49*',validity:'Gültig am 15.01.2035'},
  {name:'Fixture cheese',package:'je 140-g-Packg.',price:'für 2.19 Euro**; ohne Kaufland Card Xtra: 2.69 Euro',validity:'Gültig am 15.01.2035'},
  {name:'Fixture mixed product',package:'je 300 - 450-g-Packg.',price:'-25% 2.40 1.80',validity:'Gültig am 15.01.2035'},
]};
test('price roles distinguish payable price, previous and conditional ordinary price',()=>{
  const p=previewKauflandCards(input);
  expect(p).toMatchObject({sourceVerified:false,layoutVerified:false,selectedCards:4,usableFields:{names:4,prices:4,quantities:3,completeDates:4}});
  expect(p.candidates[0]).toMatchObject({priceCents:180,previousCents:240,percentage:25,quantity:750,unit:'ml',depositCents:15,condition:'unknown'});
  expect(p.candidates[1]).toMatchObject({priceCents:349,previousCents:null,quantity:1200,unit:'g',limitedStock:true});
  expect(p.candidates[2]).toMatchObject({priceCents:219,ordinaryCents:269,previousCents:null,condition:'conditional'});
  expect(p.candidates[3]).toMatchObject({quantity:null,unit:null});
  for(const c of p.candidates)expect(normalizeNewsletterOffer(c)).toBeNull();
  expect(newsletterOfferCandidates(p.candidates,{products:[],timeline:[],today:'2035-01-15',region:'12345',channel:'store'})).toEqual({alerts:[],review:[]});
});
test('rejects reversed prices, percentages, unlabelled prices, coupon and ranges',()=>{
  for(const text of ['-25% 1.80 2.40','-20% 2.40 1.80','-25%','2.40 1.80','nur 3.49 2.20','-7.00','7 Euro Rabatt','nur 1.39€/kg','für 2.19 Euro; ohne Kaufland Card XTRA: 2.69 Euro','mit Kaufland Card XTRA: 3.69; ohne Kaufland Card XTRA: 2.69','nur 0.00','nur 1.39 https://invalid.example'])expect(parseKauflandPriceEvidence(text,'EUR')).toBeNull();
  expect(parseKauflandPriceEvidence('nur 2.19','USD')).toBeNull();
  for(const text of ['je 125 - 150-g-Packg.','je 200-g-Becher oder 250-ml-Fl.','je 10 Stück = 180 - 200-g-Netz','1 kg = 2.19','ca. 2 kg'])expect(parseKauflandPackage(text)).toBeNull();
  expect(parseKauflandPackage('je Stück')).toEqual({quantity:1,unit:'pieces'});
  expect(parseKauflandValidity('Gültig am 31.02.2035')).toBeNull();
  expect(parseKauflandValidity('15.01.2035')).toBeNull();
  expect(parseKauflandValidity('Gültig am 15.01.2035')).toEqual({validFrom:'2035-01-15',validUntil:'2035-01-15'});
});
test('unknown fields and unsafe input cannot introduce source links or verify offers',()=>{
  const p=previewKauflandCards({currency:'EUR',cards:[{...input.cards[0],name:'https://invalid.example/private-token',deposit:'(+ 0.15 Pfand) tracking@example.invalid'},{...input.cards[0],sourceUrl:'https://invalid.example'}]});
  expect(p.candidates[0]).toMatchObject({name:null,depositCents:null,sourceUrl:null,region:null,channel:null});
  expect(p.rejected).toEqual([{cardNumber:2,reason:'invalid-fields'}]);
  expect(JSON.stringify(p)).not.toContain('invalid.example');
  expect(()=>previewKauflandCards({cards:Array(201).fill({})})).toThrow('KAUFLAND_PREVIEW_INPUT');
});
test('bounded offline CLI returns only review fields and generic errors',()=>{
  const script=fileURLToPath(new URL('../../scripts/kaufland-newsletter-preview.mjs',import.meta.url));
  const ok=spawnSync(process.execPath,[script],{input:JSON.stringify(input),encoding:'utf8'});
  expect(ok.status).toBe(0);expect(JSON.parse(ok.stdout)).toEqual(previewKauflandCards(input));
  const bad=spawnSync(process.execPath,[script],{input:'{bad tracking@example.invalid',encoding:'utf8'});
  expect(bad.status).toBe(1);expect(bad.stdout).toBe('');expect(bad.stderr).toBe('KAUFLAND_PREVIEW_INPUT\n');
});
