// How long what the system keeps is kept: each period once, read by the pruning jobs and written
// out in docs/legal/retention.md. The document, its signed and authorized XML, its timeline and
// one summary row per SRI exchange are kept for the tax period and never pruned; only what is
// below is.
export const RETENTION = {
  // The raw copy of what SRI answered (`sri_exchanges.raw`), kept for support only.
  sriRawDays: 90,
  // In-app notifications, company and platform alike, with who read them (ADR-064).
  notificationDays: 180,
  // The activity log by category (ADR-041, ADR-064): who the company is and who can do what,
  // and what the business did, which backs its documents for the tax period.
  auditYears: { account: 2, operations: 7 },
  // The email log (ADR-065): what an email said is cleared sooner than the row that says it went.
  emailBodyDays: 90,
  emailLogYears: 2,
  // Each API key's requests a day (ADR-067).
  apiUsageYears: 2,
  // What a POST with an Idempotency-Key answered (ADR-067).
  apiIdempotencyHours: 24,
  // The webhook delivery log: events, their deliveries and each try (ADR-069).
  webhookDays: 30,
  // An assistant's previews and their confirmations, with the input they held (ADR-074).
  assistantConfirmationDays: 30,
} as const;
