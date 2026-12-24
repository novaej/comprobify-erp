import { describe, expect, it } from 'vitest';
import { signWebhook, verifyWebhook, webhookHeaders } from './signing';

// ADR-069: Standard Webhooks' scheme, checked against its published example.
describe('webhook signing', () => {
  it('matches the Standard Webhooks example', () => {
    // standardwebhooks.com, the specification's own test vector.
    expect(
      signWebhook(
        'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
        'msg_p5jXN8AQM9LWM0D4loKWxJek',
        1614265330,
        '{"test": 2432232314}',
      ),
    ).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
  });

  it('verifies within five minutes, with either secret after a rotation', () => {
    const now = new Date('2026-12-24T15:00:00Z');
    const timestamp = Math.floor(now.getTime() / 1000);
    const [current, previous] = ['whsec_' + 'a'.repeat(44), 'whsec_' + 'b'.repeat(44)];
    const headers = webhookHeaders([current, previous], 'evt_1', timestamp, '{}');
    expect(headers['webhook-signature']!.split(' ')).toHaveLength(2);
    expect(verifyWebhook(current, headers, '{}', now)).toBe(true);
    expect(verifyWebhook(previous, headers, '{}', now)).toBe(true);
    expect(verifyWebhook(current, headers, '{"x":1}', now)).toBe(false);
    expect(verifyWebhook(current, headers, '{}', new Date(now.getTime() + 301_000))).toBe(false);
    expect(verifyWebhook('whsec_' + 'c'.repeat(44), headers, '{}', now)).toBe(false);
  });
});
