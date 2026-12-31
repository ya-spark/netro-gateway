import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

test('the pages load where there is no browser, also in a newer Node.js', async () => {
  // Node.js 26 has this without being a browser.
  vi.stubGlobal('sessionStorage', { getItem: () => null, removeItem: () => {} });
  await expect(import('./index.js')).resolves.toHaveProperty('GatewayPages');
});
