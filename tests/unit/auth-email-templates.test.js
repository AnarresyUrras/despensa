import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const directory = 'supabase/auth-email/';
const config = JSON.parse(readFileSync(directory + 'config.json', 'utf8'));

describe('EMAIL-02: Auth email contract', () => {
  test('allows only the approved production origin and keeps confirmation and tracking guards', () => {
    expect(config.siteUrl).toBe('https://www.squiroo.app');
    expect(config.productionRedirectUrls).toEqual(['https://www.squiroo.app/']);
    expect(config).toMatchObject({
      senderName: 'Squiroo',
      senderEmail: 'noreply@squiroo.app',
      smtpHost: 'smtp.resend.com',
      smtpPort: 465,
      smtpUsername: 'resend',
      confirmEmail: true,
      secureEmailChange: true,
      clickTracking: false,
      openTracking: false
    });
    expect(Object.keys(config).filter(key => /pass|secret|key/i.test(key))).toEqual([]);
  });

  test('contains exactly the three account templates with unique subjects', () => {
    expect(Object.keys(config.templates)).toEqual(['confirmation', 'recovery', 'emailChange']);
    expect(new Set(Object.values(config.templates).map(entry => entry.subject)).size).toBe(3);
  });

  test.each(Object.entries(config.templates))('%s uses only the Supabase-generated confirmation URL and readable responsive markup', (_name, entry) => {
    const source = readFileSync(directory + entry.file, 'utf8');
    // Simulate the URL substitutions without real credentials, links or recipient data.
    const fixture = 'https://auth.example.invalid/verify?token=fictional&amp;type=email';
    const html = source.replace('{{ .ConfirmationURL }}', fixture);
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    expect(source.match(/{{[^}]+}}/g)).toEqual(['{{ .ConfirmationURL }}']);
    expect(parsed.documentElement.lang).toBe('de');
    expect(parsed.querySelector('meta[name="viewport"]')).not.toBeNull();
    expect(parsed.querySelectorAll('h1')).toHaveLength(1);
    expect(parsed.querySelectorAll('a')).toHaveLength(1);
    expect(parsed.querySelector('a').getAttribute('href')).toBe('https://auth.example.invalid/verify?token=fictional&type=email');
    expect(parsed.querySelector('a').textContent.trim().length).toBeGreaterThan(10);
    expect(parsed.querySelectorAll('img, script, iframe, form, link')).toHaveLength(0);
    expect([...parsed.querySelectorAll('table')].every(table => table.getAttribute('role') === 'presentation')).toBe(true);
    expect(source).toContain('max-width:560px');
    expect(source).toContain('width="100%"');
    expect(source).toContain('#103E2C');
    expect(source).not.toMatch(/https?:\/\//i);
  });

  test('the same email change template explains confirmations at both addresses', () => {
    const source = readFileSync(directory + config.templates.emailChange.file, 'utf8');
    expect(source).toContain('andere Adresse bestätigen');
    expect(source).toContain('beiden Bestätigungen');
  });
});
