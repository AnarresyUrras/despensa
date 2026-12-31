import { createClient } from '@supabase/supabase-js';
import { readV2Environment, isEphemeralCi } from './environment.mjs';
import { randomUUID } from 'node:crypto';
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
  if (isEphemeralCi(process.env)) {
    const { data: member, error } = await households.a.client.from('household_members').select('membership_id')
      .eq('household_id',households.shared.id).eq('user_id',households.a.id).single();
    expect(error).toBeNull();
    const prefix=households.shared.id+'/recipes/member-'+member.membership_id+'-';
    expect(old.photoPath.startsWith(prefix)).toBe(true);
    expect(old.pdfPath.startsWith(prefix)).toBe(true);
  }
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

test('scoped Storage API rejects foreign and malformed upload names, preserves shared reads and immutable bytes', async ({ households }) => {
  test.skip(!isEphemeralCi(process.env), 'Membership guard is not deployed to hosted environments');
  const { a, b, c, shared, isolated } = households;
  async function member(actor, home) {
    const { data,error }=await actor.client.from('household_members').select('membership_id')
      .eq('household_id',home).eq('user_id',actor.id).single();
    expect(error).toBeNull(); return data.membership_id;
  }
  const [ownerId,peerId,outsideId]=await Promise.all([member(a,shared.id),member(b,shared.id),member(c,isolated.id)]);
  const name=(hid,pin)=>hid+'/recipes/member-'+pin+'-'+randomUUID()+'.png';
  const bucket=actor=>actor.client.storage.from('household-files');
  const options={contentType:'image/png',upsert:false};
  for (const [actor,path] of [[a,name(shared.id,peerId)],[a,name(shared.id,randomUUID())],
    [b,name(shared.id,ownerId)],[c,name(shared.id,outsideId)],[a,shared.id+'/recipes/member-invalid.png']]) {
    expect((await bucket(actor).upload(path,png,options)).error).not.toBeNull();
    expect((await bucket(actor).createSignedUploadUrl(path)).error).not.toBeNull();
  }
  const good=name(shared.id,ownerId);
  expect((await bucket(a).upload(good,png,options)).error).toBeNull();
  expect((await bucket(a).upload(good,secondPng,{...options,upsert:true})).error).not.toBeNull();
  expect((await bucket(a).update(good,secondPng,options)).error).not.toBeNull();
  const original=await bucket(b).download(good);
  expect(original.error).toBeNull();
  expect(Buffer.from(await original.data.arrayBuffer())).toEqual(png);
  expect((await bucket(c).download(good)).error).not.toBeNull();
  // Existing unscoped clients and shared read access remain compatible.
  const legacy=shared.id+'/recipes/'+randomUUID()+'.png';
  expect((await bucket(a).upload(legacy,secondPng,options)).error).toBeNull();
  const legacyRead=await bucket(b).download(legacy);
  expect(legacyRead.error).toBeNull();
  expect(Buffer.from(await legacyRead.data.arrayBuffer())).toEqual(secondPng);
  // Neither copying a legacy object into another instance namespace nor
  // moving a scoped object over a legacy name should bypass the guard.
  expect((await bucket(a).copy(legacy,name(shared.id,peerId))).error).not.toBeNull();
  expect((await bucket(a).move(good,shared.id+'/recipes/'+randomUUID()+'.png')).error).not.toBeNull();
  const after=await bucket(a).download(good);
  expect(after.error).toBeNull();
  expect(Buffer.from(await after.data.arrayBuffer())).toEqual(png);
});
