import { describe, expect, it } from 'vitest';
import { checkWebhookUrl, isBlockedAddress } from './address';

// ADR-069: a webhook never reaches inside our network or the cloud's metadata service.
describe('webhook addresses', () => {
  it('refuses every address that is not the public internet', () => {
    for (const ip of [
      '0.0.0.0',
      '10.1.2.3',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      '::ffff:a9fe:a9fe',
      '64:ff9b::10.0.0.1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'ff02::1',
      '2001:db8::1',
      'not-an-ip',
    ])
      expect(isBlockedAddress(ip), ip).toBe(true);
  });

  it('lets public addresses through', () => {
    for (const ip of [
      '8.8.8.8',
      '1.1.1.1',
      '172.32.0.1',
      '100.128.0.1',
      '2606:4700:4700::1111',
      '::ffff:8.8.8.8',
      '2800:bf0::1',
    ])
      expect(isBlockedAddress(ip), ip).toBe(false);
  });

  it('keeps a valid URL, query and all', () => {
    expect(checkWebhookUrl('https://erp.example.com:443/hooks?x=1').toString()).toBe(
      'https://erp.example.com/hooks?x=1',
    );
  });

  it('refuses a URL by its shape', () => {
    for (const [url, reason] of [
      ['http://erp.example.com', 'HTTPS_ONLY'],
      ['https://erp.example.com:8443', 'PORT'],
      ['https://a:b@erp.example.com', 'CREDENTIALS'],
      ['https://intranet', 'PRIVATE_HOST'],
      ['https://printer.local', 'PRIVATE_HOST'],
      ['https://127.0.0.1', 'PRIVATE_HOST'],
      ['https://[fd00::1]', 'PRIVATE_HOST'],
      ['https://erp.example.com/#x', 'FRAGMENT'],
    ] as const)
      expect(() => checkWebhookUrl(url), url).toThrow(
        expect.objectContaining({ code: 'WEBHOOK_URL_INVALID', details: { reason } }),
      );
    expect(() => checkWebhookUrl('no es una url')).toThrow(
      expect.objectContaining({ code: 'WEBHOOK_URL_INVALID' }),
    );
  });
});
