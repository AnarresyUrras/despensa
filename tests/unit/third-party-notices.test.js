import { afterEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { stageThirdPartyNotices } from '../../scripts/prepare-third-party-notices.mjs';

const cleanup = [];
afterEach(async () => { await Promise.all(cleanup.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

async function fixture(packages) {
  const projectRoot = await mkdtemp(join(tmpdir(), 'squiroo-notice-test-'));
  cleanup.push(projectRoot);
  const outputDir = join(projectRoot, 'public/third-party-notices');
  await writeFile(join(projectRoot, 'package-lock.json'), JSON.stringify({ packages }));
  return { projectRoot, outputDir };
}

async function install(project, folder, version, files = {}) {
  const dir = join(project.projectRoot, folder);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({ version }));
  for (const [file, contents] of Object.entries(files)) await writeFile(join(dir, file), contents);
}

describe('Third-party notice staging (#326)', () => {
  it('passes through exact notice bytes, inventories transitive and optional packages, and never copies source files', async () => {
    const project = await fixture({
      '': { name: 'fixture' },
      'node_modules/wrapped': { version: '1.0.0', license: 'MIT' },
      'node_modules/wrapped/node_modules/nested': { version: '2.0.0', license: 'BSD-3-Clause' },
      'node_modules/unresolved': { version: '3.0.0', license: '<script>untrusted</script>' },
      'node_modules/optional': { version: '4.0.0', optional: true },
      'node_modules/dev-only': { version: '5.0.0', dev: true }
    });
    const exact = Buffer.from('Copyright Synthetic Fixture\r\nLicense text\n', 'utf8');
    await install(project, 'node_modules/wrapped', '1.0.0', { LICENSE: exact, 'private-fixture.txt': 'never copy' });
    await install(project, 'node_modules/wrapped/node_modules/nested', '2.0.0', { 'NOTICE.txt': 'Nested notice' });
    await install(project, 'node_modules/unresolved', '3.0.0');
    await install(project, 'node_modules/dev-only', '5.0.0', { LICENSE: 'Dev only' });
    await mkdir(project.outputDir, { recursive: true });
    await writeFile(join(project.outputDir, 'stale.txt'), 'stale');
    const entries = await stageThirdPartyNotices(project);
    expect(entries.map(entry => entry.status)).toEqual([
      'notice-present', 'notice-present', 'notice-not-found-in-package', 'optional-not-installed'
    ]);
    expect(await readFile(join(project.outputDir, entries[0].notices[0]))).toEqual(exact);
    expect(await readFile(join(project.outputDir, entries[1].notices[0]), 'utf8')).toBe('Nested notice');
    expect(await readdir(project.outputDir)).not.toContain('stale.txt');
    const html = await readFile(join(project.outputDir, 'index.html'), 'utf8');
    expect(html).toContain('&lt;script&gt;untrusted&lt;/script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain(project.projectRoot);
    expect(JSON.parse(await readFile(join(project.outputDir, 'manifest.json'), 'utf8')).packages).toEqual(entries);
    await expect(readFile(join(project.outputDir, 'packages/wrapped/private-fixture.txt'))).rejects.toMatchObject({code:'ENOENT'});
    await expect(readFile(join(project.outputDir, 'packages/dev-only/LICENSE.txt'))).rejects.toMatchObject({code:'ENOENT'});
  });

  it('rejects installed version drift without replacing previously staged notices', async () => {
    const project = await fixture({'node_modules/wrapped': { version: '1.0.0', license: 'MIT' }});
    await install(project, 'node_modules/wrapped', '9.0.0', { LICENSE: 'Synthetic notice' });
    await mkdir(project.outputDir, { recursive: true });
    await writeFile(join(project.outputDir, 'before.txt'), 'untouched');
    await expect(stageThirdPartyNotices(project)).rejects.toThrow('Installed runtime version mismatch');
    expect(await readFile(join(project.outputDir, 'before.txt'), 'utf8')).toBe('untouched');
  });

  it('rejects traversal-shaped lock entries', async () => {
    const project = await fixture({'node_modules/..': { version: '1.0.0' }});
    await expect(stageThirdPartyNotices(project)).rejects.toThrow('Unexpected lockfile package path');
  });
});
