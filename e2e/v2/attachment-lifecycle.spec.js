import { createClient } from '@supabase/supabase-js';
import { readV2Environment } from './environment.mjs';
import { test, expect, signIn, nav, paceAuthAttempt } from './fixture.mjs';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const secondPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=', 'base64');
function pdf(label) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'];
  const offsets = [];
  let doc = '%PDF-1.4\n% ' + label + '\n';
  objects.forEach((value, i) => { offsets.push(doc.length); doc += `${i + 1} 0 obj\n${value}\nendobj\n`; });
  return Buffer.from(doc + 'xref\n0 4\n0000000000 65535 f \n' +
    offsets.map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${doc.length}\n%%EOF\n`);
}

test('replaces then detaches private recipe files; a freshly authenticated outsider cannot list or sign them', async ({ page, householdWithOutsider: households }) => {
  const name = 'E2E Rezept Dateiwechsel';
  const fetchRecipe = async () => {
    const { data, error } = await households.a.client.from('household_items').select('data')
      .eq('household_id', households.shared.id).eq('kind', 'meal').eq('data->>name', name).maybeSingle();
    expect(error).toBeNull();
    return data?.data;
  };
  const upload = async (label, image) => {
    await page.getByLabel('Foto (optional)', { exact: true }).setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: image });
    await page.getByLabel('PDF (optional)', { exact: true }).setInputFiles({ name: 'fixture.pdf', mimeType: 'application/pdf', buffer: pdf(label) });
    const skip = button(page, 'Ohne Übernahme fortfahren');
    if (await skip.isVisible()) await skip.click();
    await button(page, 'Speichern').click();
    await expect(page.getByRole('link', { name: 'Rezept (PDF)', exact: true })).toBeVisible({ timeout: 20000 });
  };
  const bytesOf = url => page.evaluate(async url => {
    const result = await fetch(url);
    if (!result.ok) throw new Error('Recipe attachment request failed: ' + result.status);
    return Array.from(new Uint8Array(await result.arrayBuffer()));
  }, url);

  await signIn(page, households.a);
  await nav(page, 'Rezepte');
  await button(page, 'Neues Rezept').click();
  await page.getByLabel('Name des Rezepts', { exact: true }).fill(name);
  await page.getByLabel('Neu / zum Ausprobieren', { exact: true }).check();
  await page.getByRole('combobox', { name: 'Einfrierbar', exact: true }).selectOption('no');
  await upload('original fixture', png);
  const old = await fetchRecipe();
  expect(old.photoPath).not.toBe('');
  expect(old.pdfPath).not.toBe('');
  await button(page, 'Rezept bearbeiten').click();
  await upload('replacement fixture', secondPng);
  await expect.poll(async () => {
    const row = await fetchRecipe();
    return Boolean(row?.photoPath && row.photoPath !== old.photoPath &&
      row.pdfPath && row.pdfPath !== old.pdfPath);
  }, { timeout: 20000 }).toBe(true);
  const replacement = await fetchRecipe();
  expect(replacement.id).toBe(old.id);
  expect(replacement).toMatchObject({recipeToTry:true,recipeFreezable:false});
  expect(replacement.photoPath).not.toBe(old.photoPath);
  expect(replacement.pdfPath).not.toBe(old.pdfPath);
  const photo = page.locator('.recipe-library-detail img');
  await expect(photo).toBeVisible();
  const pdfLink = page.getByRole('link', { name: 'Rezept (PDF)', exact: true });
  await expect.poll(async () => Buffer.from(await bytesOf(await photo.getAttribute('src'))),
    { timeout: 15000 }).toEqual(secondPng);
  await expect.poll(async () => Buffer.from(await bytesOf(await pdfLink.getAttribute('href'))),
    { timeout: 15000 }).toEqual(pdf('replacement fixture'));

  const { url, key } = readV2Environment(process.env, { fixtures: false });
  const outsider = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  await paceAuthAttempt();
  const login = await outsider.auth.signInWithPassword({ email: households.c.email, password: households.c.password });
  expect(login.error).toBeNull();
  expect(login.data.user.id).toBe(households.c.id);
  const directory = households.shared.id + '/recipes';
  const allowed = await households.a.client.storage.from('household-files').list(directory);
  expect(allowed.error).toBeNull();
  expect(allowed.data.map(entry => entry.name)).toEqual(expect.arrayContaining([
    replacement.photoPath.split('/').at(-1), replacement.pdfPath.split('/').at(-1)
  ]));
  const options = outsider.storage.from('household-files');
  const denied = await options.list(directory);
  expect(denied.data?.length ?? 0).toBe(0);
  for (const path of [replacement.photoPath, replacement.pdfPath]) {
    const signed = await options.createSignedUrl(path, 60);
    expect(signed.error).not.toBeNull();
    expect(signed.data).toBeNull();
  }
  await outsider.auth.signOut({ scope: 'local' });

  await button(page, 'Rezept bearbeiten').click();
  await page.getByLabel('Aktuelles Foto entfernen', { exact: true }).check();
  await page.getByLabel('Aktuelles PDF entfernen', { exact: true }).check();
  await button(page, 'Speichern').click();
  await expect.poll(fetchRecipe, { timeout: 15000 }).toMatchObject({ id: old.id, photoPath: '', pdfPath: '' });
  await expect(pdfLink).toHaveCount(0);
  await expect(photo).toHaveCount(0);
  await page.reload();
  await nav(page, 'Rezepte');
  await page.getByRole('button', { name: new RegExp(name, 'u') }).click();
  await expect(pdfLink).toHaveCount(0);
  await expect(photo).toHaveCount(0);
});
