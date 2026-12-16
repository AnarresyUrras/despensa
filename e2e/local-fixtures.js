import { test as base, expect } from '@playwright/test';

const localOrigin = 'http://127.0.0.1:4179';
const fontStylesheet = 'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@500;600;700;800&display=swap';

// Every local browser test uses a new context and an outbound network guard.
export const test = base.extend({
  localNetworkGuard: [async ({ context, baseURL }, use) => {
    expect(baseURL).toBe(localOrigin);
    const blockedOrigins = [];
    await context.route('**/*', async route => {
      const request = route.request();
      const origin = new URL(request.url()).origin;
      if (request.url() === fontStylesheet && request.method() === 'GET' && request.resourceType() === 'stylesheet') {
        // Use fallback fonts in deterministic offline tests. Never contact Google.
        await route.fulfill({ status: 200, contentType: 'text/css', body: '/* E2E: system font fallback */' });
      } else if (origin === localOrigin) {
        await route.continue();
      } else {
        blockedOrigins.push(origin);
        await route.abort('blockedbyclient');
      }
    });
    // A built local application requires no WebSocket connections.
    await context.routeWebSocket('**/*', async socket => {
      blockedOrigins.push(new URL(socket.url()).origin);
      await socket.close();
    });
    await use();
    expect(blockedOrigins, 'Unexpected outbound network connections').toEqual([]);
  }, { auto: true }]
});

export { expect };
