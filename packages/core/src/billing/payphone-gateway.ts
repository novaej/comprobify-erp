import type { Logger } from '@comprobify/config/logger';
// FR-BILL-3 (ADR-033): Payphone's confirm call, the one that captures the money. Payphone
// reverses any charge not confirmed within 5 minutes.

export const PAYPHONE_APPROVED = 3;

// Payphone echoes the payer's email, phone and id. Nothing here needs them: keep money, status
// and card fields only, so a new personal field on their side is dropped by default.
const KEPT_FIELDS = [
  'transactionId',
  'clientTransactionId',
  'statusCode',
  'transactionStatus',
  'authorizationCode',
  'message',
  'messages',
  'errorCode',
  'errors',
  'amount',
  'amountWithTax',
  'amountWithoutTax',
  'tax',
  'service',
  'tip',
  'currency',
  'cardBrand',
  'cardType',
  'lastDigits',
  'storeName',
  'reference',
  'date',
  'transactionDate',
  'deferredCode',
  'deferredMessage',
  'deferredType',
  'regionalReference',
] as const;

export type ConfirmBody = Partial<{
  transactionId: number;
  statusCode: number;
  authorizationCode: string;
  amount: number;
  cardBrand: string;
  lastDigits: string;
  errorCode: number;
  message: string;
}> &
  Record<string, unknown>;

// An answer, whatever it says, or a transport failure: the charge's state is then unknown and
// must never be read as a decline, which would strand real money.
export type ConfirmResult =
  | { reached: true; httpStatus: number; body: ConfirmBody | null }
  | { reached: false; error: string };

export type PayphoneGateway = {
  // Never throws.
  confirm(input: { id: number; clientTxId: string }): Promise<ConfirmResult>;
};

export function keepFields(body: unknown): ConfirmBody | null {
  if (!body || typeof body !== 'object') return null;
  const kept: Record<string, unknown> = {};
  for (const key of KEPT_FIELDS)
    if ((body as Record<string, unknown>)[key] !== undefined)
      kept[key] = (body as Record<string, unknown>)[key];
  return kept;
}

// How a confirm ended, for its log line: never the card or the payer (ADR-060).
function outcomeOf(result: ConfirmResult): string {
  if (!result.reached) return 'UNREACHABLE';
  const status = result.body?.statusCode;
  if (status === PAYPHONE_APPROVED) return 'APPROVED';
  return status === undefined ? `HTTP_${result.httpStatus}` : `STATUS_${status}`;
}

export function createPayphoneGateway(options: {
  token: string;
  baseUrl: string;
  timeoutMs: number;
  fetch?: typeof fetch;
  // One line per call (ADR-060).
  logger?: Pick<Logger, 'info' | 'warn'>;
}): PayphoneGateway {
  const send = options.fetch ?? fetch;
  const host = new URL(options.baseUrl).host;
  return {
    async confirm(input) {
      const started = performance.now();
      const result = await confirmOnce(input);
      const outcome = outcomeOf(result);
      const fields = {
        event: 'payphone.call' as const,
        operation: 'confirm',
        outcome,
        host,
        durationMs: Math.round(performance.now() - started),
        ...(result.reached ? { httpStatus: result.httpStatus } : {}),
      };
      if (!result.reached || result.httpStatus >= 500)
        options.logger?.warn(`Payphone confirm: ${outcome}`, fields);
      else options.logger?.info(`Payphone confirm: ${outcome}`, fields);
      return result;
    },
  };

  async function confirmOnce({
    id,
    clientTxId,
  }: {
    id: number;
    clientTxId: string;
  }): Promise<ConfirmResult> {
    try {
      const response = await send(`${options.baseUrl}/api/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${options.token}`,
          'User-Agent': 'Comprobify/1.0',
        },
        body: JSON.stringify({ id, clientTxId }),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
      // JSON on success and on error alike; "not found" is a 404 with a body, a real answer.
      const text = await response.text().catch(() => '');
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      return { reached: true, httpStatus: response.status, body: keepFields(body) };
    } catch (error) {
      // Timeout, DNS, a reset connection: nothing was learned.
      return { reached: false, error: String(error).slice(0, 200) };
    }
  }
}
