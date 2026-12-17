import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';

const read = (path) => readFileSync(path, 'utf8');
const manifest = JSON.parse(read('public/manifest.webmanifest'));

test('keeps the installed application identity and navigation scope', () => {
  assert.equal(manifest.name, 'Squiroo');
  assert.equal(manifest.short_name, 'Squiroo');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.id ?? manifest.start_url, '/');
});

test('provides separate PNG icons with the declared dimensions', () => {
  assert.equal(manifest.icons.length, 4);
  assert.equal(new Set(manifest.icons.map(icon => icon.src)).size, 4);
  for (const purpose of ['any', 'maskable']) {
    for (const size of [192, 512]) {
      const matches = manifest.icons.filter(icon => icon.purpose === purpose && icon.sizes === `${size}x${size}`);
      assert.equal(matches.length, 1);
      const [icon] = matches;
      assert.equal(icon.type, 'image/png');
      assert.match(icon.src, /^\/icons\/[\w-]+\.png$/);
      const png = readFileSync(`public${icon.src}`);
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(png.toString('ascii', 12, 16), 'IHDR');
      assert.equal(png.readUInt32BE(16), size);
      assert.equal(png.readUInt32BE(20), size);
    }
  }
});

test('uses consistent browser metadata and retains service worker registration', () => {
  const html = read('index.html');
  assert.match(html, /<title>Squiroo<\/title>/);
  assert.match(html, /name="apple-mobile-web-app-title" content="Squiroo"/);
  assert.ok(html.includes(`name="theme-color" content="${manifest.theme_color}"`));
  assert.match(html, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(html, /rel="icon"[^>]*href="\/favicon\.svg"/);
  assert.match(read('public/favicon.svg'), /<svg\b/);
  assert.match(html, /rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
  const apple = readFileSync('public/apple-touch-icon.png');
  assert.equal(apple.readUInt32BE(16), 180);
  assert.equal(apple.readUInt32BE(20), 180);
  assert.match(html, /navigator\.serviceWorker\.register\('\/sw\.js'\)/);
  assert.ok(read('public/sw.js').length > 0);
});
