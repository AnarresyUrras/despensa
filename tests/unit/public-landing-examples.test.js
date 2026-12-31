import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { PUBLIC_LANDING_LOCALES, publicLandingPath } from '../../src/constants/publicLanding.js';
import { landingCopy } from '../../scripts/public-landing.mjs';

test.each(PUBLIC_LANDING_LOCALES)('the %s public product page includes accessible localized examples and install guidance', locale => {
  const html = readFileSync('public' + publicLandingPath(locale), 'utf8');
  const { document } = new JSDOM(html).window;
  const copy = landingCopy[locale];
  // Actual localized screen captures, explicit fictional-data captions, and
  // no native app-store, rating, or price promises in the installation copy.
  const figures = [...document.querySelectorAll('figure')];
  expect(figures.map(figure => figure.querySelector('figcaption').textContent)).toEqual([`${copy.exampleCaption} ${copy.fullKitchenImage}`, `${copy.exampleCaption} ${copy.fullShoppingImage}`]);
  expect(figures.map(figure => figure.querySelector('img').alt)).toEqual([copy.kitchenAlt, copy.shoppingAlt]);
  for (const [index, kind, width, height] of [[0, 'kitchen', 1440, 880], [1, 'shopping', 390, 900]]) {
    const image = figures[index].querySelector('img');
    expect(image.getAttribute('src')).toBe(`/welcome/example-${kind}-${locale}.jpg`);
    expect(figures[index].querySelector('a').getAttribute('href')).toBe(image.getAttribute('src'));
    expect(image.width).toBe(width);
    expect(image.height).toBe(height);
    const jpeg = readFileSync('public' + image.getAttribute('src'));
    expect(jpeg.subarray(0, 2).toString('hex')).toBe('ffd8');
    expect(jpeg.subarray(-2).toString('hex')).toBe('ffd9');
    expect(jpeg.length).toBeLessThan(160_000);
  }
  expect(figures[1].querySelector('img').getAttribute('loading')).toBe('lazy');
  expect([...document.querySelectorAll('.steps h3')].map(heading => heading.textContent)).toEqual(copy.steps.map(([title]) => title));
  expect([...document.querySelectorAll('.install-card h3')].map(heading => heading.textContent)).toEqual(copy.install.map(([title]) => title));
  expect(document.querySelector('#installation-heading').textContent).toBe(copy.installHeading);
  expect(document.querySelector('.privacy p').textContent).toBe(copy.privacy);

});
