import { test as base, expect } from '@playwright/test';

const localOrigin = 'http://127.0.0.1:4179';

// Every local browser test uses a new context and an outbound network guard.
export const test = base.extend({
  localNetworkGuard: [async ({ context, baseURL }, use) => {
    expect(baseURL).toBe(localOrigin);
    const blockedOrigins = [];
    await context.route('**/*', async route => {
      const request = route.request();
      const origin = new URL(request.url()).origin;
      if (origin === localOrigin) {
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
