import { test, expect } from './local-fixtures.js';

const button = (root, name) => root.getByRole('button', { name, exact: true });
const readDemo = page => page.evaluate(() => JSON.parse(localStorage.getItem('vorratsmanager:v2:demo')));
const savedDraft = page => page.evaluate(() => new Promise((resolve, reject) => {
  const request = indexedDB.open('squiroo-receipt-drafts-v1', 1);
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    if (!db.objectStoreNames.contains('drafts')) { db.close(); return resolve(null); }
    const tx = db.transaction('drafts', 'readonly');
    const get = tx.objectStore('drafts').get('local-demo');
    get.onsuccess = () => { const r = get.result; resolve(r ? { phase: r.draft.phase, snapshot: r.draft.snapshot } : null); };
    tx.oncomplete = () => db.close();
  };
}));


async function openCapture(page) {
  await page.goto('/');
  await expect(page.getByText('Lokaler Modus', { exact: true })).toBeVisible();
  await expect.poll(async () => await readDemo(page) !== null).toBe(true);
  const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
  if (!await button(nav, 'Ausgaben').isVisible()) await button(nav, 'Mehr').click();
  await button(nav, 'Ausgaben').click();
  await button(page, 'Kassenbon scannen').click();
  const dialog = page.getByRole('dialog', { name: 'Kassenbon scannen', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function fixturePhoto(page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 3072;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 145px monospace';
    for (const [i, line] of [
      'REWE', '16.03.2026  12:34', 'HAFERFLOCKEN    3,49',
      'SUMME EUR       3,49', 'BAR EUR         3,49'
    ].entries()) ctx.fillText(line, 160, 450 + 430 * i);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return { name: 'fictional-receipt.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}

test('camera capture replaces the video, stops its tracks, and canceling a retake restores the original', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 824 });
  // Synthetic camera, real browser video/capture and real UI. No permission
  // dialog, physical camera or receipt data is involved in this regression.
  await page.addInitScript(() => {
    const sessions = [];
    globalThis.receiptFixtureStreams = sessions;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 480;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 480);
      ctx.fillStyle = '#222'; ctx.font = 'bold 44px monospace';
      ctx.fillText('REWE 3,49', 30, 210);
      const stream = canvas.captureStream(10);
      sessions.push(stream);
      requestAnimationFrame(() => { ctx.fillText('SUMME 3,49', 30, 310); });
      return stream;
    }});
  });
  const capture = await openCapture(page);
  const before = await readDemo(page);
  await expect(button(capture, 'Foto aufnehmen')).toBeEnabled();
  await button(capture, 'Foto aufnehmen').click();
  await expect(capture.getByRole('heading', { name: 'Foto aufgenommen' })).toBeFocused();
  await expect(capture.locator('video')).toHaveCount(0);
  await expect(capture.getByAltText('Kassenbon Foto')).toBeVisible();
  await expect.poll(() => page.evaluate(() => globalThis.receiptFixtureStreams[0].getTracks().every(t => t.readyState === 'ended'))).toBe(true);
  await expect(button(capture, 'Foto übernehmen')).toBeInViewport();
  await expect(button(capture, 'Foto wiederholen')).toBeInViewport();
  await expect.poll(async () => (await savedDraft(page))?.phase).toBe('capture');
  await page.reload();
  await expect(capture.getByAltText('Kassenbon Foto')).toBeVisible();
  expect(await page.evaluate(() => globalThis.receiptFixtureStreams.length)).toBe(0);
  await button(capture, 'Foto wiederholen').click();
  await expect(button(capture, 'Ersatzfoto aufnehmen')).toBeEnabled();
  await expect(capture.locator('video')).toBeVisible();
  await expect(capture.getByAltText('Kassenbon Foto')).toHaveCount(0);
  await button(capture, 'Wiederholung abbrechen').click();
  await expect(capture.getByAltText('Kassenbon Foto')).toBeVisible();
  await expect(capture.locator('video')).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.receiptFixtureStreams.every(s => s.getTracks().every(t => t.readyState === 'ended')))).toBe(true);
  await button(capture, 'Abbrechen').click();
  await expect(capture).toHaveCount(0);
  await expect.poll(() => savedDraft(page)).toBeNull();
  expect(await readDemo(page)).toEqual(before);
});

test('real OCR works after a deployment invalidates the previously loaded app shell assets', async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 320, height: 824 });
  const capture = await openCapture(page);
  const before = await readDemo(page);
  // Reproduce the stale-tab failure: after the shell has loaded, no later
  // hashed JavaScript file from that deployment is available. The old lazy
  // Tesseract import produced OCR_INIT/worker-import/type in this condition.
  // Stable same-origin OCR worker/core/language assets are still served.
  // Isolate the stable Tesseract fallback path when Paddle is unavailable.
  await page.route('**/paddle-ocr/manifest.json', route => route.fulfill({ json: { available:false, version:'0.4.2' } }));
  const missingAppAssets = [];
  await page.route('**/assets/**', route => {
    const url = new URL(route.request().url());
    if (/\.(?:m?js)$/.test(url.pathname)) {
      missingAppAssets.push(url.pathname);
      return route.fulfill({ status: 404, body: 'Old deployment asset removed' });
    }
    return route.continue();
  });
  await capture.getByLabel('Kassenbon aus Galerie auswählen').setInputFiles(await fixturePhoto(page));
  await expect(capture.getByAltText('Kassenbon Foto')).toBeVisible();
  await expect(capture.locator('video')).toHaveCount(0);
  await expect(button(capture, 'Foto übernehmen')).toBeInViewport();
  await button(capture, 'Foto übernehmen').click();
  const review = page.getByRole('dialog', { name: 'Kassenbon vorbereitet', exact: true });
  await expect(review.getByText('PaddleOCR war nicht verfügbar. Tesseract wird als Ersatz verwendet.')).toBeVisible({timeout:90000});
  const advanced = review.getByText('Erweiterte OCR-Werkzeuge', { exact: true });
  await expect(advanced).toBeVisible({ timeout: 90000 });
  await expect(review.getByRole('region', { name: 'OCR-Diagnose' })).toBeHidden();
  await advanced.click();
  const diagnostics = review.getByRole('region', { name: 'OCR-Diagnose' });
  await expect(diagnostics).toBeVisible({ timeout: 90000 });
  await diagnostics.getByText('JSON anzeigen', { exact: true }).click();
  const report = JSON.parse(await diagnostics.locator('pre').innerText());
  expect(report).toMatchObject({ status: 'success', originalSize: { width: 3072, height: 3072 },
    inputSize: { width: 2000, height: 2000 } });
  expect(report.passCount).toBeGreaterThan(0);
  await expect(review.getByLabel('Bezeichnung', { exact: true }).first()).toHaveValue(/HAFERFLOCKEN/iu);
  await expect(review.getByLabel('Kassenbonsumme (€)', { exact: true })).toHaveValue('3,49');
  expect(report.stages.find(stage => stage.stage === 'worker-import')?.status).toBe('ok');
  expect(missingAppAssets).toEqual([]);
  const edited = 'Fiktive Haferflocken korrigiert';
  await review.getByLabel('Bezeichnung', { exact: true }).first().fill(edited);
  await expect.poll(async () => (await savedDraft(page))?.snapshot?.legacyReviewDraft?.review?.items?.[0]?.description).toBe(edited);
  await page.unroute('**/assets/**');
  const lateWorkerRequests = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/ocr/')) lateWorkerRequests.push(request.url()); });
  await page.reload();
  await expect(review.getByLabel('Bezeichnung', { exact: true }).first()).toHaveValue(edited);
  await expect(review.getByLabel('Kassenbonsumme (€)', { exact: true })).toHaveValue('3,49');
  expect(lateWorkerRequests).toEqual([]);
  await button(review, 'Foto verwerfen').click();
  await expect(review).toHaveCount(0);
  await expect.poll(() => savedDraft(page)).toBeNull();
  expect(await readDemo(page)).toEqual(before);
});

test('Spanish and English previews show the primary controls at narrow mobile widths', async ({ page }) => {
  await page.goto('/');
  const variants = [
    { locale: 'es', more: 'Más', spending: 'Gastos', scan: 'Escanear ticket',
      gallery: 'Elegir un ticket de la galería', captured: 'Foto hecha', apply: 'Usar foto', retake: 'Repetir foto', cancel: 'Cancelar' },
    { locale: 'en', more: 'More', spending: 'Spending', scan: 'Scan receipt',
      gallery: 'Choose a receipt from the gallery', captured: 'Photo captured', apply: 'Use photo', retake: 'Retake photo', cancel: 'Cancel' }
  ];
  for (const v of variants) {
    await page.evaluate(locale => localStorage.setItem('squiroo:locale:v1:guest', locale), v.locale);
    await page.setViewportSize({ width: 390, height: 824 });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', v.locale);
    const nav = page.getByRole('navigation');
    await button(nav, v.more).click();
    await button(nav, v.spending).click();
    await button(page, v.scan).click();
    const capture = page.getByRole('dialog', { name: v.scan, exact: true });
    await capture.getByLabel(v.gallery, { exact: true }).setInputFiles(await fixturePhoto(page));
    await expect(capture.getByRole('heading', { name: v.captured, exact: true })).toBeVisible();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 824 });
      await expect(button(capture, v.apply)).toBeInViewport();
      await expect(button(capture, v.retake)).toBeInViewport();
      expect(await capture.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(width + 1);
    }
    await button(capture, v.cancel).click();
    await expect(capture).toHaveCount(0);
    await expect.poll(() => savedDraft(page)).toBeNull();
  }
});
