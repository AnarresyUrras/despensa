import { expect,test } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeNewsletterOffer, newsletterOfferCandidates } from '../../src/domain/newsletterOffers.js';
import { parseNormaPackage,parseNormaPrice,parseNormaValidity,normalizeNormaPreviewCard } from '../../src/domain/newsletters/normaNewsletterPreview.js';
import { previewNormaHtml } from '../../scripts/newsletter-preview.mjs';

// Fictional fields/classes, not NORMA's source markup, names or prices.
const mapping={cardClass:'fixture-card',nameClass:'fixture-name',priceClass:'fixture-price',packageClass:'fixture-size',conditionClass:'fixture-condition',editionValidityClass:'fixture-edition'};
const card=(name,price,pack,condition='')=>`<div class="fixture-card"><span class="fixture-name">${name}</span><div class="fixture-price">${price}</div><span class="fixture-size">${pack}</span>${condition?`<span class="fixture-condition">${condition}</span>`:''}</div>`;
const syntheticHtml='<p class="fixture-edition">vom 15.01.2035 bis 20.01.2035</p>'+card('Fixture beans','2,<sup>17</sup> €','Je 3 × 110 g')+card('Fixture milk','1,43 €','1 l','Nur mit App-Coupon');
const input={html:syntheticHtml,mapping,region:'12345',channel:'store'};

test('normalizes only explicit German unit and price amounts',()=>{
  expect(parseNormaPackage('Je 3 × 110 g')).toEqual({quantity:330,unit:'g'});
  expect(parseNormaPackage('0,35 l')).toEqual({quantity:350,unit:'ml'});
  expect(parseNormaPackage('1 kg + 75 g gratis')).toEqual({quantity:1075,unit:'g'});
  expect(parseNormaPackage('2 x 0,25 Liter')).toEqual({quantity:500,unit:'ml'});
  expect(parseNormaPackage('150-g-Becher')).toEqual({quantity:150,unit:'g'});
  expect(parseNormaPackage('3 Stück')).toEqual({quantity:3,unit:'pieces'});
  expect(parseNormaPrice('2,17 €')).toBe(217);
  expect(parseNormaPrice('€ 3.08')).toBe(308);
});
test('ambiguous and compound amounts never become a guessed candidate price or quantity',()=>{
  for(const s of ['ab 2,17 €','3,08 € 2,17 €','2,17 €*','1,30 €/kg','1,50 € zzgl. Pfand','-2,17 €','2,17','2,17 € €','0,00 €'])expect(parseNormaPrice(s)).toBeNull();
  for(const s of ['125–150 g','verschiedene Sorten 100/200 g','ca. 250 ml','500 g oder 1 kg','1 kg = 4,21 €','250 g + 100 ml gratis','0 g','1,5 Stück','3er','0,1 g','1000 × 1000 kg'])expect(parseNormaPackage(s)).toBeNull();
});
test('no guessed validity end, year, dates, source or unconditional price',()=>{
  expect(parseNormaValidity('vom 15.01.2035 bis 20.01.2035')).toEqual({validFrom:'2035-01-15',validUntil:'2035-01-20'});
  expect(parseNormaValidity('ab Montag, 15.01.2035')).toEqual({validFrom:'2035-01-15',validUntil:null});
  for(const s of ['15.01.2035','15.01.–20.01.','vom 31.02.2035 bis 03.03.2035','20.01.2035–15.01.2035','ab 15.01.','ab Dienstag, 15.01.2035'])expect(parseNormaValidity(s)).toBeNull();
  expect(normalizeNormaPreviewCard({name:'Fixture',price:'2,17 €',package:'125 g',validity:'ab 15.01.2035'})).toMatchObject({state:'review-required',validFrom:'2035-01-15',validUntil:null,condition:'unknown',sourceUrl:null,region:null,channel:null});
});
test('isolated HTML entry point decodes text only inside mapped synthetic card fields',()=>{
  const preview=previewNormaHtml(input);
  expect(preview).toMatchObject({state:'review-required',layoutVerified:false,sourceVerified:false,selectedCards:2,usableFields:{names:2,prices:2,quantities:2,completeDates:2},rejected:[]});
  expect(preview.candidates[0]).toMatchObject({name:'Fixture beans',quantity:330,unit:'g',priceCents:217,validFrom:'2035-01-15',validUntil:'2035-01-20',condition:'unknown',sourceUrl:null});
  expect(preview.candidates[1]).toMatchObject({name:'Fixture milk',quantity:1000,unit:'ml',priceCents:143,condition:'conditional',conditionText:'Nur mit App-Coupon'});
  const reference={products:[{id:'p1',name:'Fixture beans',packUnit:'g'}],timeline:[],today:'2035-01-15',region:'12345',channel:'store',purchaseChannels:new Map()};
  for(const row of preview.candidates)expect(normalizeNewsletterOffer(row)).toBeNull();
  expect(newsletterOfferCandidates(preview.candidates,reference)).toEqual({alerts:[],review:[]});
});
test('never merges neighbors, selects nested cards, or guesses an edition versus card date conflict',()=>{
  const nested=`<div class="fixture-card">${card('Fixture hidden neighbor','2,17 €','110 g')}</div>`;
  const ambiguous=`<div class="fixture-card"><span class="fixture-name">Fixture</span><span class="fixture-size">250 g</span><span class="fixture-price">2,17 €</span><span class="fixture-price">3,08 €</span><span class="fixture-date">vom 22.01.2035 bis 28.01.2035</span></div>`;
  const overlap=`<div class="fixture-card"><div class="fixture-name">Fixture<span class="fixture-price">2,17 €</span></div><span class="fixture-size">250 g</span></div>`;
  const preview=previewNormaHtml({...input,html:syntheticHtml+ambiguous+nested+overlap,mapping:{...mapping,validityClass:'fixture-date'}});
  expect(preview.rejected).toEqual([{cardNumber:4,reason:'nested-card'},{cardNumber:5,reason:'nested-card'}]);
  expect(preview.candidates[2]).toMatchObject({cardNumber:3,priceCents:null,validFrom:null,validUntil:null,fieldIssues:expect.arrayContaining([{field:'price',reason:'multiple-fields'},{field:'validity',reason:'edition-card-conflict'}])});
  expect(preview.candidates[3]).toMatchObject({cardNumber:6,name:null,fieldIssues:expect.arrayContaining([{field:'name',reason:'overlapping-fields'}])});
  // No fallback to a date range for a card whose explicitly mapped date is missing.
  expect(preview.candidates[0].validFrom).toBeNull();
});
test('suppressed nodes, executable content and private URLs/addresses never become extracted field evidence',()=>{
  const adversarial=`<script>throw new Error('THIS_SHOULD_NOT_RUN')</script><link rel="stylesheet" href="https://invalid.example/private-tracking"/><iframe src="https://invalid.example/private-tracking"></iframe>
   <div hidden>${card('Fixture hidden','0,01 €','1 kg')}</div>
   <div class="fixture-card"><span class="fixture-name">Fixture <span aria-hidden="true">hidden text</span><img src="https://invalid.example/private-tracking" alt="private address"/><script>throw new Error('THIS_SHOULD_NOT_RUN')</script>drink</span><span class="fixture-price">1,<span style="display: none !important">00</span>43 €</span><span class="fixture-size">1 l</span><span class="fixture-condition">foo@example.invalid</span><a href="https://invalid.example/private-tracking">Not a selected field</a></div>`;
  const preview=previewNormaHtml({...input,html:adversarial});
  expect(preview.rejected).toEqual([{cardNumber:1,reason:'suppressed-card'}]);
  expect(preview.candidates[0]).toMatchObject({name:'Fixture drink',priceCents:143,condition:'unknown',conditionText:''});
  const serialized=JSON.stringify(preview);
  for(const text of ['https://','foo@','private-tracking','hidden text','THIS_SHOULD_NOT_RUN','private address','Not a selected field'])expect(serialized).not.toContain(text);
});
test('bounds data and mapping; allows no selector injection; zero matches is a review result',()=>{
  expect(()=>previewNormaHtml({...input,html:'X'.repeat(513*1024)})).toThrow('NEWSLETTER_HTML');
  expect(()=>previewNormaHtml({...input,mapping:{...mapping,cardClass:'fixture-card, body'}})).toThrow('NEWSLETTER_MAPPING');
  expect(()=>previewNormaHtml({...input,mapping:{...mapping,nameClass:mapping.priceClass}})).toThrow('NEWSLETTER_MAPPING');
  expect(()=>previewNormaHtml({...input,html:card('x','2,17 €','1 g').repeat(201)})).toThrow('NEWSLETTER_LIMIT');
  expect(previewNormaHtml({...input,html:'<a href="https://invalid.example/track">Folletos</a>'})).toMatchObject({selectedCards:0,candidates:[],sourceVerified:false});
});
test('CLI review-only proof reads synthetic JSON via stdin and never echoes malformed input',()=>{
  const script=fileURLToPath(new URL('../../scripts/newsletter-preview.mjs',import.meta.url));
  const cli=spawnSync(process.execPath,[script],{input:JSON.stringify(input),encoding:'utf8'});
  expect(cli.status).toBe(0);
  expect(JSON.parse(cli.stdout)).toEqual(previewNormaHtml(input));
  expect(cli.stderr).toBe('');
  const bad=spawnSync(process.execPath,[script],{input:'{bad private-marker@example.invalid',encoding:'utf8'});
  expect(bad.status).toBe(1);expect(bad.stdout).toBe('');expect(bad.stderr).toBe('NEWSLETTER_INPUT\n');
});
