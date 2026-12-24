import { promises as dns } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { request } from 'node:https';
import type { Logger } from '@comprobify/config/logger';
import type { WebhookAttemptOutcome } from '@comprobify/db';
import { isBlockedAddress } from './address';

// ADR-069: one try to deliver an event. 10 seconds for an answer; only a 2xx counts. Redirects
// aren't followed, and the response's body is never read or kept.
export const WEBHOOK_TIMEOUT_MS = 10_000;

export type WebhookRequest = {
  url: string;
  headers: Record<string, string>;
  body: string;
  // For the log line only.
  tenantId?: string;
};
export type WebhookResult = {
  outcome: WebhookAttemptOutcome;
  httpStatus: number | null;
  durationMs: number;
};
export type WebhookClient = { send: (request: WebhookRequest) => Promise<WebhookResult> };

type Address = { address: string; family: number };
export type Resolve = (host: string) => Promise<Address[]>;

const systemResolve: Resolve = (host) => dns.lookup(host, { all: true, verbatim: true });

class AddressRefused extends Error {}

// The name is resolved once, every address checked, and the connection made to one of those:
// no second lookup a DNS change could point elsewhere (rebinding).
function guardedLookup(resolve: Resolve): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a.address))) {
          callback(new AddressRefused(hostname), '', 0);
          return;
        }
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0]!.address, addresses[0]!.family);
      },
      (error: NodeJS.ErrnoException) => callback(error, '', 0),
    );
  };
}

export function createWebhookClient(deps: {
  logger: Pick<Logger, 'info' | 'warn'>;
  resolve?: Resolve;
  // Tests point it at a local server; never in the app.
  port?: number;
}): WebhookClient {
  const resolve = deps.resolve ?? systemResolve;
  return {
    send: async ({ url, headers, body, tenantId }) => {
      const target = new URL(url);
      const host = target.hostname.replace(/^\[|\]$/g, '');
      const started = performance.now();
      const finish = (outcome: WebhookAttemptOutcome, httpStatus: number | null) => {
        const result = { outcome, httpStatus, durationMs: Math.round(performance.now() - started) };
        // The host, never the path or query, which can hold the receiver's token.
        const fields = {
          event: 'webhook.delivery' as const,
          operation: 'deliver',
          host,
          ...(tenantId ? { tenantId } : {}),
          outcome,
          durationMs: result.durationMs,
          ...(httpStatus === null ? {} : { httpStatus }),
        };
        if (outcome === 'DELIVERED') deps.logger.info('Webhook delivered', fields);
        else deps.logger.warn(`Webhook not delivered: ${outcome.toLowerCase()}`, fields);
        return result;
      };
      // A literal address skips the lookup, so it is checked here.
      if (isIP(host) && isBlockedAddress(host)) return finish('ADDRESS_REFUSED', null);

      return new Promise<WebhookResult>((done) => {
        let settled = false;
        const settle = (outcome: WebhookAttemptOutcome, status: number | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          done(finish(outcome, status));
        };
        const req = request(
          {
            host,
            port: deps.port ?? 443,
            servername: isIP(host) ? undefined : host,
            path: `${target.pathname}${target.search}`,
            method: 'POST',
            headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) },
            lookup: guardedLookup(resolve),
            agent: false,
          },
          (res) => {
            const status = res.statusCode ?? 0;
            // Only the status matters: drop the body unread.
            res.destroy();
            settle(status >= 200 && status < 300 ? 'DELIVERED' : 'HTTP_ERROR', status);
          },
        );
        const timer = setTimeout(() => {
          settle('TIMEOUT', null);
          req.destroy();
        }, WEBHOOK_TIMEOUT_MS);
        req.on('error', (error) =>
          settle(error instanceof AddressRefused ? 'ADDRESS_REFUSED' : 'NETWORK_ERROR', null),
        );
        req.end(body);
      });
    },
  };
}
