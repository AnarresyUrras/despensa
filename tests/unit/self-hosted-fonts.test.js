import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const assets = [
  ['dm-sans-latin.woff2', '9fea608a947e67020c33cad9a6fe3d60c54119dfb8cff87768a8117a15ed7543'],
  ['dm-sans-latin-ext.woff2', 'a5d38fe99f930275684999b462c7123faa063d9e44e73b4b241723d884aa0f49'],
  ['manrope-latin.woff2', '8c2def024c1bf31aacf3624ae3c4d701269b4ec3dc765c04830839f0d36b2d9e'],
  ['manrope-latin-ext.woff2', '2f7335119075b2079f1d882530bbc18728461612bf90743203d73a74a48f4d9b']
];

test('the app imports only local font styles and retains the original weight ranges with swap', () => {
  const main = readFileSync('src/styles.css', 'utf8');
  const css = readFileSync('src/styles/fonts.css', 'utf8');
  expect(main).toMatch(/^@import ['"]\.\/styles\/fonts\.css['"];/);
  expect(main + css).not.toMatch(/https?:\/\/|fonts\.googleapis\.com|fonts\.gstatic\.com/);
  const declarations = [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(([, body]) => body);
  expect(declarations).toHaveLength(4);
  for (const declaration of declarations) {
    expect(declaration).toMatch(/font-display:\s*swap;/);
    expect(declaration).toMatch(/font-style:\s*normal;/);
    expect(declaration).toMatch(/unicode-range:\s*U\+/);
    const family = declaration.includes("font-family: 'DM Sans';") ? 'DM Sans' : 'Manrope';
    expect(declaration).toContain(`font-family: '${family}';`);
    expect(declaration).toContain(`font-weight: ${family === 'DM Sans' ? '400 700' : '500 800'};`);
    expect(declaration).toMatch(/src:\s*url\('\/fonts\/[\w-]+\.woff2'\)\s*format\('woff2'\);/);
  }
  expect([...css.matchAll(/url\('\/fonts\/([\w-]+\.woff2)'\)/g)].map(match => match[1]).sort())
    .toEqual(assets.map(([name]) => name).sort());
});

test.each(assets)('%s is the pinned WOFF2 font file', (name, sha256) => {
  const font = readFileSync('public/fonts/' + name);
  expect(font.subarray(0, 4).toString('ascii')).toBe('wOF2');
  expect(createHash('sha256').update(font).digest('hex')).toBe(sha256);
});

test.each([
  ['dm-sans-OFL.txt', 'The DM Sans Project Authors'],
  ['manrope-OFL.txt', 'The Manrope Project Authors']
])('%s contains the bundled upstream attribution and OFL license', (name, authors) => {
  const license = readFileSync('public/fonts/' + name, 'utf8');
  expect(license).toContain(authors);
  expect(license).toContain('SIL OPEN FONT LICENSE');
  expect(license).toContain('Version 1.1');
});
