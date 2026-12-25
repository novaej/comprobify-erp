import { describe, expect, it, vi } from 'vitest';
import { createWebhookClient } from './client';

// ADR-069: the name is resolved once and every address checked before anything connects.
describe('webhook client', () => {
  const logger = { info: vi.fn(), warn: vi.fn() };
  const request = (url: string) => ({ url, headers: {}, body: '{}' });

  it('refuses a name that resolves inside, without connecting', async () => {
    for (const addresses of [
      [{ address: '10.0.0.7', family: 4 }],
      [{ address: '169.254.169.254', family: 4 }],
      // One private address among public ones is enough to refuse.
      [
        { address: '8.8.8.8', family: 4 },
        { address: '::1', family: 6 },
      ],
      [],
    ]) {
      const client = createWebhookClient({ logger, resolve: () => Promise.resolve(addresses) });
      await expect(client.send(request('https://erp.example.com/hooks'))).resolves.toMatchObject({
        outcome: 'ADDRESS_REFUSED',
        httpStatus: null,
      });
    }
  });

  it('refuses a literal private address, and logs the host alone', async () => {
    const resolve = vi.fn();
    const client = createWebhookClient({ logger, resolve });
    await expect(client.send(request('https://127.0.0.1/hooks?token=x'))).resolves.toMatchObject({
      outcome: 'ADDRESS_REFUSED',
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenLastCalledWith(
      'Webhook not delivered: address_refused',
      expect.objectContaining({ event: 'webhook.delivery', host: '127.0.0.1' }),
    );
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('token');
  });

  it('calls a failed lookup a network error', async () => {
    const client = createWebhookClient({
      logger,
      resolve: () => Promise.reject(Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })),
    });
    await expect(client.send(request('https://nowhere.example.com'))).resolves.toMatchObject({
      outcome: 'NETWORK_ERROR',
    });
  });
});
