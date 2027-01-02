import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { runBundle } from '../../scripts/backup-bundle.mjs';

const roots = [];
const filePath = 'fictional/recipes/test.pdf';
const fileData = Buffer.from('fake');
const object = {
  path: filePath, bytes: 4, sourceId: '00000000-0000-0000-0000-000000000001',
  updatedAt: '2027-01-02T10:00:00.000000Z'
};
const snapshot = {
  schemaVersion: 1, capturedAt: '2027-01-02T11:00:00.000000Z',
  counts: {users: 1, identities: 1, households: 1, members: 1,
    legacyData: 0, items: 1, storageBuckets: 1, storageObjects: 1},
  privateBucketPresent: true, objects: [object]
};

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'squiroo-fictional-backup-'));
  roots.push(root);
  await mkdir(join(root, 'household-files', 'fictional', 'recipes'), {recursive:true});
  await writeFile(join(root, 'household-files', ...filePath.split('/')), fileData);
  await writeFile(join(root, 'database.dump'), 'PGDMP fictional stub: real pg_restore is tested in the native rehearsal');
  await writeFile(join(root, 'source-before.json'), JSON.stringify(snapshot));
  await writeFile(join(root, 'source-after.json'), JSON.stringify({...snapshot, capturedAt:'2027-01-02T11:01:00Z'}));
  const checkArchive = vi.fn(async () => {});
  return {root, checkArchive, attachment: join(root, 'household-files', ...filePath.split('/'))};
}

afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, {recursive:true, force:true});
});

describe('offline backup integrity, not a hosted restore', () => {
  it('seals only a complete bundle and verifies it without modifying bytes or seal', async () => {
    const {root, checkArchive} = await fixture();
    const opts = {checkArchive};
    expect(await runBundle('seal', root, opts)).toEqual({objects:1,bytes:4});
    const manifest = await readFile(join(root, 'manifest.json'));
    expect(await runBundle('verify',root,opts)).toEqual({objects:1,bytes:4});
    expect(await readFile(join(root, 'manifest.json'))).toEqual(manifest);
    expect(checkArchive).toHaveBeenCalledTimes(2);
    await expect(runBundle('seal',root,opts)).rejects.toThrow('already sealed');
  });

  it.each([
    ['missing', root => rm(join(root,'household-files',...filePath.split('/')))],
    ['unexpected', root => writeFile(join(root,'household-files','extra.pdf'),'x')],
    ['wrong size', root => writeFile(join(root,'household-files',...filePath.split('/')),'wrong')]
  ])('refuses %s Storage objects before sealing', async (_label, damage) => {
    const {root,checkArchive} = await fixture();
    await damage(root);
    await expect(runBundle('seal',root,{checkArchive})).rejects.toThrow(/Storage object|Storage file/);
    await expect(readFile(join(root,'manifest.json'))).rejects.toThrow();
    expect(checkArchive).not.toHaveBeenCalled();
  });

  it.each([
    ['changed count', {...snapshot.counts,items:2}, [object]],
    ['changed object version', snapshot.counts, [{...object,updatedAt:'2027-01-02T10:00:01Z'}]]
  ])('refuses %s during copying', async (_label, counts, objects) => {
    const {root,checkArchive} = await fixture();
    await writeFile(join(root,'source-after.json'),JSON.stringify({...snapshot,counts,objects}));
    await expect(runBundle('seal',root,{checkArchive})).rejects.toThrow('Source inventories changed');
  });

  it.each(['../escape.pdf','fictional/CON.pdf','fictional/a\\b.pdf','fictional/a.','/absolute.pdf'])(
    'rejects unsafe or nonportable source object path %s', async path => {
      const {root,checkArchive} = await fixture();
      await writeFile(join(root,'source-before.json'),JSON.stringify({...snapshot,objects:[{...object,path}]}));
      await expect(runBundle('seal',root,{checkArchive})).rejects.toThrow('nonportable');
    }
  );

  it('rejects duplicate paths, including Windows case collisions', async () => {
    const {root,checkArchive} = await fixture();
    await writeFile(join(root,'source-before.json'),JSON.stringify({
      ...snapshot, counts:{...snapshot.counts,storageObjects:2},
      objects:[object,{...object,path:object.path.toUpperCase()}]
    }));
    await expect(runBundle('seal',root,{checkArchive})).rejects.toThrow('case-colliding');
  });

  it('rejects unknown buckets or incomplete inventory', async () => {
    const {root,checkArchive} = await fixture();
    await writeFile(join(root,'source-before.json'),JSON.stringify({...snapshot,counts:{...snapshot.counts,storageBuckets:2}}));
    await expect(runBundle('seal',root,{checkArchive})).rejects.toThrow('scope is incomplete');
  });

  it('checks archived byte hash and same-length object replacements after sealing', async () => {
    const {root,checkArchive,attachment} = await fixture();
    await runBundle('seal',root,{checkArchive});
    await writeFile(attachment,'evil');
    await expect(runBundle('verify',root,{checkArchive})).rejects.toThrow('manifest does not match');
    await writeFile(attachment,fileData);
    await writeFile(join(root,'database.dump'),'PGDMP changed');
    await expect(runBundle('verify',root,{checkArchive})).rejects.toThrow('manifest does not match');
  });

  it('does not trust a source file that changes while catalog is checked', async () => {
    const {root} = await fixture();
    await expect(runBundle('seal',root,{checkArchive:async()=>{
      await writeFile(join(root,'source-before.json'),JSON.stringify({...snapshot,capturedAt:'2027-01-02T11:00:01Z'}));
    }})).rejects.toThrow('inventory files changed');
  });

  it.skipIf(process.platform === 'win32')('does not follow a symlink during object checking', async () => {
    const {root,attachment,checkArchive} = await fixture();
    await rm(attachment);
    await symlink(join(root,'database.dump'),attachment);
    await expect(runBundle('seal',root,{checkArchive})).rejects.toThrow('not a link');
  });

  it('accepts a positively verified empty Storage bucket', async () => {
    const {root,attachment,checkArchive} = await fixture();
    await rm(attachment);
    const empty = {...snapshot,objects:[],counts:{...snapshot.counts,storageObjects:0}};
    for (const name of ['source-before.json','source-after.json'])
      await writeFile(join(root,name),JSON.stringify(empty));
    expect(await runBundle('seal',root,{checkArchive})).toEqual({objects:0,bytes:0});
  });

  it('real CLI fails nonzero if the native archive check fails, without reporting local identifiers', async () => {
    const {root} = await fixture();
    const result = spawnSync(process.execPath,[resolve('scripts/backup-bundle.mjs'),'seal',root,join(root,'nonexistent-pg-restore')],{encoding:'utf8'});
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/FAIL: pg_restore --list failed/);
    expect(result.stderr).not.toContain(root);
    expect(result.stderr).not.toContain(filePath);
    await expect(readFile(join(root,'manifest.json'))).rejects.toThrow();
  });
});
