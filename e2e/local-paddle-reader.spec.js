import { test,expect } from './local-fixtures.js';
import { requirePaddleAssets } from '../scripts/prepare-paddle-ocr-assets.mjs';
import { syntheticPhoto, hardSyntheticPhoto } from './fixtures/paddle-receipt.mjs';
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const readDemo=page=>page.evaluate(()=>JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')));
for(const entry of ['Ausgaben','Einkaufsliste'])test(`default local Paddle OCR from ${entry} preserves the original and never writes a purchase`,async({page,request})=>{
 test.setTimeout(150000);
 const manifest=await request.get('/paddle-ocr/manifest.json'),available=manifest.ok()&&(await manifest.json()).available;
 if(requirePaddleAssets(process.env))expect(available,'Verified Paddle assets required for this run').toBe(true);
 test.skip(!available,'Experimental assets unavailable in this build; default OCR unaffected');
 const modelRequests=[],tesseractRequests=[];page.context().on('request',req=>{const path=new URL(req.url()).pathname;if(path.includes('/paddle-ocr/0.4.2/'))modelRequests.push(req.url());if(path.startsWith('/ocr/'))tesseractRequests.push(req.url());});
 await page.goto('/');await expect(page.getByText('Lokaler Modus',{exact:true})).toBeVisible();await expect.poll(async()=>await readDemo(page)!==null).toBe(true);
 const before=await readDemo(page),nav=page.getByRole('navigation',{name:'Hauptnavigation'});
 if(!await button(nav,entry).isVisible())await button(nav,'Mehr').click();
 await button(nav,entry).click();await button(page,'Kassenbon scannen').click();
 const capture=page.getByRole('dialog',{name:'Kassenbon scannen',exact:true});await capture.getByLabel('Kassenbon aus Galerie auswählen').setInputFiles(await syntheticPhoto(page));await button(capture,'Foto übernehmen').click();
 const review=page.getByRole('dialog',{name:'Kassenbon vorbereitet',exact:true}),alternate=button(review,'Tesseract ausprobieren');
 await expect(alternate).toBeEnabled({timeout:90000});await expect(review.getByText('Hauptleser: PaddleOCR')).toBeVisible();
 await expect(review.getByRole('status').filter({hasText:/Positionen: 6.*13,83/u})).toBeVisible();
 expect(modelRequests.length).toBeGreaterThan(0);expect(tesseractRequests).toEqual([]);
 const description=review.getByLabel('Bezeichnung',{exact:true}).first();await description.fill('Fiktive Korrektur vor Alternativerkennung');
 await alternate.click();const preview=review.getByRole('region',{name:'Vorschau des alternativen Lesers (Tesseract)'});
 await expect(preview).toBeVisible({timeout:90000});await expect(preview).toContainText('13,83');await expect(preview).toContainText('NORMA');await expect(preview).toContainText('nicht erkannt');await expect(preview.getByRole('listitem')).toHaveCount(6);
 await expect(preview).toContainText('3,96');await expect(preview).toContainText('1,18');await expect(preview).toContainText('0,32');expect(tesseractRequests.length).toBeGreaterThan(0);expect(await readDemo(page)).toEqual(before);
 await button(preview,'Diese Lesung zur Prüfung verwenden').click();await button(review,'Vorherige Lesung und Änderungen wiederherstellen').click();await expect(alternate).toBeVisible();await expect(description).toHaveValue('Fiktive Korrektur vor Alternativerkennung');expect(await readDemo(page)).toEqual(before);
 await button(review,'Foto verwerfen').click();await expect(review).toHaveCount(0);expect(await readDemo(page)).toEqual(before);
});


test('hard small-print receipt can recover six rows and show local-only diagnostics',async({page,request})=>{
 test.setTimeout(180000);
 const manifest=await request.get('/paddle-ocr/manifest.json'),available=manifest.ok()&&(await manifest.json()).available;
 if(requirePaddleAssets(process.env))expect(available).toBe(true);
 test.skip(!available,'Experimental assets unavailable in this build');
 await page.goto('/');await expect(page.getByText('Lokaler Modus',{exact:true})).toBeVisible();await expect.poll(async()=>await readDemo(page)!==null).toBe(true);
 const before=await readDemo(page),nav=page.getByRole('navigation',{name:'Hauptnavigation'});
 if(!await button(nav,'Ausgaben').isVisible())await button(nav,'Mehr').click();
 await button(nav,'Ausgaben').click();await button(page,'Kassenbon scannen').click();
 const capture=page.getByRole('dialog',{name:'Kassenbon scannen',exact:true});await capture.getByLabel('Kassenbon aus Galerie auswählen').setInputFiles(await hardSyntheticPhoto(page));await button(capture,'Foto übernehmen').click();
 const review=page.getByRole('dialog',{name:'Kassenbon vorbereitet',exact:true});
 await expect(review.getByText('Hauptleser: PaddleOCR')).toBeVisible({timeout:90000});
 await expect(review.getByRole('status').filter({hasText:/Positionen: 6.*13,83/u})).toBeVisible();
 const preview=review;
 await preview.getByText('PaddleOCR-Diagnose',{exact:true}).click();
 const report=JSON.parse(await preview.locator('details.receipt-ocr-advanced').filter({hasText:'PaddleOCR-Diagnose'}).locator('pre').innerText({timeout:15000}));expect(report.engine).toBe('paddle-tiny');expect(report.stages.some(stage=>stage.reconciled&&stage.lineCount===6)).toBe(true);
 expect(JSON.stringify(report)).not.toContain('BUDWEISER');
 await preview.getByText('Erkannter Text (zum Kopieren)',{exact:true}).click();
 await expect(preview.getByRole('textbox',{name:'Erkannter Text (zum Kopieren)'})).toHaveValue(/BUDWEISER/i);
 await expect(preview).toContainText('personenbezogene Daten');expect(await readDemo(page)).toEqual(before);
 await button(review,'Foto verwerfen').click();await expect(review).toHaveCount(0);expect(await readDemo(page)).toEqual(before);
});

test('Paddle worker failure uses Tesseract once and preserves the local receipt draft',async({page,request})=>{
 test.setTimeout(180000);
 const manifest=await request.get('/paddle-ocr/manifest.json'),available=manifest.ok()&&(await manifest.json()).available;
 if(requirePaddleAssets(process.env))expect(available).toBe(true);
 test.skip(!available,'Paddle worker unavailable in this build');
 const workerRequests=[];await page.route('**/paddle-ocr/0.4.2/worker.js',route=>{workerRequests.push(route.request().url());return route.fulfill({status:503,body:'Fictional worker outage'});});
 await page.goto('/');await expect(page.getByText('Lokaler Modus',{exact:true})).toBeVisible();await expect.poll(async()=>await readDemo(page)!==null).toBe(true);
 const before=await readDemo(page),nav=page.getByRole('navigation',{name:'Hauptnavigation'});if(!await button(nav,'Ausgaben').isVisible())await button(nav,'Mehr').click();await button(nav,'Ausgaben').click();await button(page,'Kassenbon scannen').click();
 const capture=page.getByRole('dialog',{name:'Kassenbon scannen',exact:true});await capture.getByLabel('Kassenbon aus Galerie auswählen').setInputFiles(await syntheticPhoto(page));await button(capture,'Foto übernehmen').click();
 const review=page.getByRole('dialog',{name:'Kassenbon vorbereitet',exact:true});await expect(review.getByText('Leser: Tesseract')).toBeVisible({timeout:120000});await expect(review.getByText('PaddleOCR war nicht verfügbar. Tesseract wird als Ersatz verwendet.')).toBeVisible();
 await expect(review.getByRole('status').filter({hasText:/Positionen: 6.*13,83/u})).toBeVisible();expect(workerRequests).toHaveLength(1);const description=review.getByLabel('Bezeichnung',{exact:true}).first();await description.fill('Fiktive Korrektur nach Ersatzlesung');
 await expect(description).toHaveValue('Fiktive Korrektur nach Ersatzlesung');await button(review,'Foto verwerfen').click();await expect(review).toHaveCount(0);expect(await readDemo(page)).toEqual(before);
});
