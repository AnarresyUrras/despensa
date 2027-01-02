import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { benchmarkReviewedOfferCoverage } from '../../scripts/newsletter-coverage.mjs';
import { normalizeNormaPreviewCard } from '../../src/domain/newsletters/normaNewsletterPreview.js';

// Fictional data and edition only; no source template or actual offer.
const scope={retailer:'NORMA',channel:'store',region:'12345',validFrom:'2035-01-15',validUntil:'2035-01-20'};
const raw=(name, overrides={})=>({...scope,name,quantity:330,unit:'g',priceCents:217,condition:'unconditional',conditionText:'',...overrides});
const reviewed=(name, overrides={})=>({kind:'offer',reviewed:true,offer:raw(name,overrides)});
const sample=(rows, scopeOverride={})=>({reviewed:true,scope:{...scope,...scopeOverride},rows});
const input=(newsletter, flyer)=>({newsletter:sample(newsletter),flyer:sample(flyer)});
const benchmark=(newsletter, flyer)=>benchmarkReviewedOfferCoverage(input(newsletter,flyer));

function expectAccounting(report) {
  for(const name of ['newsletter','flyer']) {
    const source=report[name];
    expect(source.totalRows).toBe(source.comparableRows+source.linkOnly+source.preview+source.unreviewed+source.invalid);
    expect(source.invalid).toBe(Object.values(source.invalidReasons).reduce((sum,n)=>sum+n,0));
    if(report.comparison) {
      const c=report.comparison;
      expect(source.comparableRows).toBe(c.exactPairs.total+c.differingPairs.total+c.ambiguous[name+'Rows']+c[name+'Only']);
      expect(c.sameNameDifferentPackage[name+'Rows']).toBeLessThanOrEqual(c[name+'Only']);
      expect(c.exactPairs.total).toBe(c.exactPairs.unconditional+c.exactPairs.conditional);
    }
  }
}

test('pairs only exact reviewed variant/package identities with canonical units, keeping conditional agreement separate',()=>{
  const n=[
    reviewed('Fíxture   beans',{quantity:.33,unit:'kg'}),
    reviewed('Fixture drink',{quantity:1,unit:'l',condition:'conditional',conditionText:'Nur mit Testcoupon'}),
    reviewed('Fixture pieces',{quantity:6,unit:'pieces'})
  ];
  const f=[
    reviewed('Fi\u0301xture beans'),
    reviewed('fixture drink',{quantity:1000,unit:'ml',condition:'conditional',conditionText:'nur mit  TESTCOUPON'}),
    reviewed('Fixture pieces',{quantity:6,unit:'pieces'})
  ];
  const source=input(n,f), before=JSON.stringify(source);
  const report=benchmarkReviewedOfferCoverage(source);
  expect(report).toMatchObject({
    state:'offline-review-only',sourceVerified:false,scopeMatches:true,scopeDifferences:[],
    newsletter:{totalRows:3,comparableRows:3,invalid:0},
    flyer:{totalRows:3,comparableRows:3,invalid:0},
    comparison:{
      exactPairs:{total:3,unconditional:2,conditional:1},
      differingPairs:{total:0,price:0,condition:0,date:0},
      ambiguous:{groups:0,newsletterRows:0,flyerRows:0},newsletterOnly:0,flyerOnly:0
    }
  });
  expect(JSON.stringify(source)).toBe(before);
  expectAccounting(report);
});

test('counts differing actual prices, conditions and exact dates separately without claiming a discount/saving',()=>{
  const n=['Fixture price','Fixture condition','Fixture dates','Fixture all'].map(name=>reviewed(name));
  const f=[
    reviewed('Fixture price',{priceCents:218}),
    reviewed('Fixture condition',{condition:'conditional',conditionText:'Test coupon'}),
    reviewed('Fixture dates',{validFrom:'2035-01-16'}),
    reviewed('Fixture all',{priceCents:101,condition:'conditional',conditionText:'Test card',validUntil:'2035-01-19'})
  ];
  const report=benchmark(n,f);
  expect(report.comparison.exactPairs.total).toBe(0);
  expect(report.comparison.differingPairs).toEqual({total:4,price:2,condition:2,date:2});
  expectAccounting(report);
});

test('does not resolve different condition texts or pair different physical pack sizes, dimensions or near quantities',()=>{
  const n=[
    reviewed('Fixture card',{condition:'conditional',conditionText:'Test coupon A'}),
    reviewed('Fixture same name',{quantity:1,unit:'kg'}),
    reviewed('Fixture volume',{quantity:330,unit:'g'}),
    reviewed('Fixture precise',{quantity:330.00000000001}),
    reviewed('Fixture apples')
  ];
  const f=[
    reviewed('Fixture card',{condition:'conditional',conditionText:'Test coupon B'}),
    reviewed('Fixture same name',{quantity:500,unit:'g'}),
    reviewed('Fixture volume',{quantity:330,unit:'ml'}),
    reviewed('Fixture precise',{quantity:330}),
    reviewed('Fixture apple') // Do not guess equivalence by singular/plural.
  ];
  const report=benchmark(n,f);
  expect(report.comparison).toMatchObject({
    exactPairs:{total:0},differingPairs:{total:1,condition:1},
    newsletterOnly:4,flyerOnly:4,sameNameDifferentPackage:{newsletterRows:3,flyerRows:3}
  });
  expectAccounting(report);
});

test('a repeated exact identity on either side is ambiguous instead of picking a row by price/date or silent deduplication',()=>{
  const n=[
    reviewed('Fixture ambiguous'),
    reviewed('Fixture ambiguous',{priceCents:777}),
    reviewed('Fixture identical duplicated'),
    reviewed('Fixture identical duplicated'),
    reviewed('Fixture single')
  ];
  const f=[reviewed('Fixture ambiguous'),reviewed('Fixture single'),reviewed('Fixture single',{validUntil:'2035-01-19'})];
  const report=benchmark(n,f);
  expect(report.comparison).toMatchObject({
    exactPairs:{total:0},differingPairs:{total:0},
    ambiguous:{groups:3,newsletterRows:5,flyerRows:3},
    newsletterOnly:0,flyerOnly:0
  });
  expectAccounting(report);
});

test('strict edition scope refuses cross-retailer/channel/region/date comparisons even for identical names/prices',()=>{
  const make=diff=>({
    newsletter:sample([reviewed('Fixture')]),
    flyer:sample([reviewed('Fixture',diff)],diff)
  });
  for(const [changes,fields] of [
    [{retailer:'REWE'},['retailer']],
    [{retailer:'REWE',channel:'delivery'},['retailer','channel']],
    [{region:'DE'},['region']],
    [{region:'54321'},['region']],
    [{validFrom:'2035-01-16'},['validFrom']],
    [{validUntil:'2035-01-19'},['validUntil']]
  ]) {
    const report=benchmarkReviewedOfferCoverage(make(changes));
    expect(report.scopeMatches).toBe(false);
    expect(report.scopeDifferences).toEqual(fields);
    expect(report.comparison).toBeNull();
    expect(report.newsletter.comparableRows).toBe(1);
    expect(report.flyer.comparableRows).toBe(1);
    expectAccounting(report);
  }
  const reweScope={retailer:'REWE'};
  const delivery={retailer:'REWE',channel:'delivery'};
  const separate=benchmarkReviewedOfferCoverage({
    newsletter:sample([reviewed('Fixture',reweScope)],reweScope),
    flyer:sample([reviewed('Fixture',delivery)],delivery)
  });
  expect(separate.scopeDifferences).toEqual(['channel']);
  expect(separate.comparison).toBeNull();
});

test('counts invalid, unknown-term, unreviewed, preview and link-only entries without promoting them',()=>{
  const preview=normalizeNormaPreviewCard({name:'Fixture unreviewed',price:'2,17 €',package:'330 g',validity:'vom 15.01.2035 bis 20.01.2035'});
  const valid=reviewed('Fixture reviewed');
  const n=[
    valid,
    {kind:'link-only',reviewed:true},
    {kind:'preview',reviewed:true},
    {kind:'offer',reviewed:false},
    {kind:'offer',reviewed:true,offer:preview},
    reviewed('Fixture bad price',{priceCents:0}),
    reviewed('Fixture bad measure',{unit:'pack'}),
    reviewed('Fixture term missing',{condition:'unknown'}),
    reviewed('Fixture wrong region',{region:'DE'}),
    reviewed('Fixture date outside',{validUntil:'2035-01-22'}),
    {kind:'offer',reviewed:false,offer:raw('UNREVIEWED-DO-NOT-READ')},
    {kind:'link-only',reviewed:true,offer:'PRIVATE-LINK'},
    reviewed('Fixture tracking',{sourceUrl:'https://www.norma-online.de/fixture?track=PRIVATE-TRACK'}),
    reviewed('PRIVATE@example.invalid'),
    reviewed('Fixture bogus state',{state:'review-required'})
  ];
  const report=benchmark(n,[valid,reviewed('Fixture wrong region')]);
  expect(report.newsletter).toEqual({
    totalRows:15,comparableRows:1,linkOnly:1,preview:1,unreviewed:1,invalid:11,
    invalidReasons:{shape:4,fields:4,outsideScope:2,conditionUnknown:1}
  });
  expect(report.comparison.exactPairs.total).toBe(1);
  expect(report.comparison.flyerOnly).toBe(1);
  expectAccounting(report);
  const serialized=JSON.stringify(report);
  for(const marker of ['Fixture','PRIVATE','UNREVIEWED','12345','2035-01','https://','217','330','sourceUrl','alert','saving']) {
    expect(serialized).not.toContain(marker);
  }
});

test('reuses fail-closed quantity, price, condition and official source validation gates, with no fabricated URL',()=>{
  const invalid=[
    reviewed('Fixture invalid',{quantity:0}),
    reviewed('Fixture invalid',{quantity:1.2,unit:'pieces'}),
    reviewed('Fixture invalid',{priceCents:1.5}),
    reviewed('Fixture invalid',{priceCents:-217}),
    reviewed('Fixture invalid',{validFrom:'2035-02-31'}),
    reviewed('Fixture invalid',{condition:'unconditional',conditionText:'Test card'}),
    reviewed('Fixture invalid',{condition:'conditional',conditionText:''}),
    reviewed('Fixture invalid',{sourceUrl:'http://www.norma-online.de/fixture'}),
    reviewed('Fixture invalid',{sourceUrl:'https://unknown.example/fixture'}),
    reviewed('Fixture invalid',{sourceUrl:'https://www.norma-online.de/fixture#tracked'}),
    reviewed('Fixture invalid',{condition:'conditional',conditionText:'https://unknown.example/private'})
  ];
  const report=benchmark([reviewed('Fixture valid'),...invalid],[reviewed('Fixture valid',{sourceUrl:'https://www.norma-online.de/fictional'})]);
  expect(report.newsletter.invalidReasons.fields).toBe(invalid.length);
  expect(report.comparison.exactPairs.total).toBe(1);
  expectAccounting(report);
});

test('scope must be explicitly reviewed and valid; zero reviewed cards is not invented coverage',()=>{
  expect(()=>benchmarkReviewedOfferCoverage({newsletter:{...sample([]),reviewed:false},flyer:sample([])})).toThrow('COVERAGE_REVIEW_REQUIRED');
  expect(()=>benchmarkReviewedOfferCoverage({newsletter:sample([],{channel:'delivery'}),flyer:sample([])})).toThrow('COVERAGE_SCOPE');
  expect(()=>benchmarkReviewedOfferCoverage({newsletter:sample([],{region:''}),flyer:sample([])})).toThrow('COVERAGE_SCOPE');
  expect(()=>benchmarkReviewedOfferCoverage({newsletter:sample([],{validFrom:'2035-02-31'}),flyer:sample([])})).toThrow('COVERAGE_SCOPE');
  expect(()=>benchmarkReviewedOfferCoverage({newsletter:sample([],{validUntil:'2035-01-01'}),flyer:sample([])})).toThrow('COVERAGE_SCOPE');
  expect(()=>benchmarkReviewedOfferCoverage({newsletter:sample(Array(1001).fill({kind:'offer',reviewed:false})),flyer:sample([])})).toThrow('COVERAGE_LIMIT');
  expect(()=>benchmarkReviewedOfferCoverage({...input([],[]),rawMessage:'never read'})).toThrow('COVERAGE_INPUT');
  const empty=benchmark([],[]);
  expect(empty.comparison.exactPairs.total).toBe(0);
  expect(empty.newsletter.totalRows).toBe(0);
  expectAccounting(empty);
});

test('offline CLI reports only counts, rejects bad/oversized input with fixed errors and never echoes content',()=>{
  const script=fileURLToPath(new URL('../../scripts/newsletter-coverage.mjs',import.meta.url));
  const payload=input([reviewed('PRIVATE-FIXTURE-NAME')],[reviewed('PRIVATE-FIXTURE-NAME')]);
  const successful=spawnSync(process.execPath,[script],{input:JSON.stringify(payload),encoding:'utf8'});
  expect(successful.status).toBe(0);
  expect(successful.stderr).toBe('');
  expect(JSON.parse(successful.stdout)).toEqual(benchmarkReviewedOfferCoverage(payload));
  expect(successful.stdout).not.toContain('PRIVATE-FIXTURE-NAME');
  expect(successful.stdout).not.toContain('12345');
  const malformed=spawnSync(process.execPath,[script],{input:'{PRIVATE@example.invalid',encoding:'utf8'});
  expect(malformed.status).toBe(1);
  expect(malformed.stdout).toBe('');
  expect(malformed.stderr).toBe('COVERAGE_INPUT\n');
  const privileged=spawnSync(process.execPath,[script,'PRIVATE-ARGUMENT'],{input:'',encoding:'utf8'});
  expect(privileged.status).toBe(1);
  expect(privileged.stderr).toBe('COVERAGE_INPUT\n');
  expect(privileged.stdout).toBe('');
  const oversized=spawnSync(process.execPath,[script],{input:'P'.repeat(2*1024*1024+1),encoding:'utf8'});
  expect(oversized.status).toBe(1);
  expect(oversized.stdout).toBe('');
  expect(oversized.stderr).toBe('COVERAGE_LIMIT\n');
});
