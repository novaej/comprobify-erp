# ADR-072: Issuing through the API, as built

## Status
Accepted

## Date
2026-12-24

## Context

ADR-067 decided that the API issues asynchronously, with idempotency keys and RFC 7807 errors. ADR-068 decided that the activity log names the key that acted. Building the issuing endpoints raised questions those leave open:
- The app's invoice form sends ids: a client the person picked, an issue point from a list. Another system knows the buyer's data and maybe a point's code. How does one become the other?
- What does a key's act look like in the log?
- How does an idempotency key behave when two requests race, or when the first one fails?

This records the answers. ADR-067 and ADR-068 stand as written.

## Decision

**Endpoints added to `/v1`:**
- issuing: `POST /v1/invoices`, `POST /v1/credit-notes` and `POST /v1/delivery-guides`, which answer `202` with the document and a `Location`. These are the three types the app issues. A guía takes its invoice, if any, by id or access key, and the document it returns carries its transport (`transport`, null for the other types). A type joins the API when the app issues it, such as the retención, and joins the Integración plans: they carry every document type's module (Guías de remisión from now), held there by a test;
- on a document: `POST /v1/documents/{id}/void` and `POST /v1/documents/{id}/email`, and `GET /v1/documents/{id}/ride` and `GET /v1/documents/{id}/xml`;
- `GET /v1/catalogs/{tax-rates, payment-methods, id-types, document-types}`.

Each calls the function the app's screen calls: `createInvoice`, `createCreditNote`, `createGuide`, `voidDocument`, `resendDocumentEmail`, `documentRide`, `documentXml`. Every rule stays theirs: permissions, the plan's document types, quota, issue-point limits, the consumidor final ceiling, the XSD and the signature.

**The buyer is sent as data.** The invoice takes `buyer` (the client form's own fields, checked the same way), `clientId`, or neither for consumidor final.
- **Matching:** a `buyer` is matched to the company's client by identification.
- **Existing client:** if it exists, the invoice's name, emails, phone and address update it, as the app's form does (FR-MD-2).
- **New client:** if it doesn't exist, it is made.
- **Permissions:** making or changing a client needs `clients.manage`. A key without it can issue to a client that exists, and leaves the client unchanged. The client is made in its own transaction before the invoice's, so a refused invoice leaves the new client behind. Its retry finds that client and sends the same request, so the idempotency key still matches.

**The issue point:** given as `issuePointId`, as `issuePoint` (`001-001`), or left out when the key may use only one. It is checked against the key's active points, so a key's restriction holds before core checks it again.

**A document is found by id or by any access key it has had,** for every endpoint. A document of another company, or of an issue point the key can't use, is `404`, whether by id or by key. That includes the RIDE, whose own function doesn't check issue-point limits: the API checks them first.

**Idempotency:**
- **Invoices and credit notes** use the documents' own column and payload hash (FR-DOC-2), kept as long as the document. A replay answers `202` with the same document and `Idempotent-Replayed: true`.
- **Void and email** use `api_idempotency`, one row per company and key, kept 24 hours:
  - the first request claims the key before it runs, so a second one at the same time gets `409 IDEMPOTENCY_IN_PROGRESS` and never acts twice;
  - a refusal (a `4xx`) is kept and replayed like a success, because retrying wouldn't change it;
  - a failure on our side (`5xx`) frees the key for a retry;
  - the same key with another request is `409 IDEMPOTENCY_CONFLICT`.

The error code is the one the documents already raised (`IDEMPOTENCY_CONFLICT`), not ADR-067's `IDEMPOTENCY_MISMATCH`, so a client sees one code for one mistake.

**Bodies** are JSON up to 1 MB: larger is `413`, not declared as JSON `415`, not parseable `422 BODY_INVALID`. All of these are refused before the endpoint runs.

**The activity log names the key.**
- **The column:** `audit_events` has `actor_api_key_id`, and a CHECK keeps it and `actor_user_id` from both being set.
- **Writing it:** every core write passes `auditActor(ctx)`, so whatever a key does is recorded as the key.
- **Showing it:** the log shows «La clave "ERP Bodega" (creada por Ana)».
- **What it shows:** an invoice has no activity-log event of its own; it has its timeline, which shows no actor today, for people or keys. What a key's invoice changes in the log, such as a client it made, is in the log as the key.

**Catalogue names are in core** (`SRI_NAMES`), in Spanish, as SRI's tables give them. The app's message files keep them in each language, and a test holds the Spanish ones equal to core's.

## Consequences

- Webhooks (ADR-069) tell a client when SRI answers, instead of it polling `/v1/documents/{id}`.
- A document's timeline could name the key that issued it. `document_events` would need the same column; not done until it's asked for.
- **A company moving from an Integración plan to Negocio** keeps its data and its keys. Negocio has no **Integración API** module, so the API stops (`403 FEATURE_NOT_ENABLED`) until the company buys it as an add-on, which it can't do in advance while its plan includes the module. Carrying the old plan's modules over as add-ons in the change itself is for when the module goes on sale.
- The nightly `retention.prune` also deletes stored answers past 24 hours, through `app_prune_api_idempotency`.

## Alternatives considered

- **Requiring a `clientId`.** Every integrator would first look the client up, make it if missing, and then issue: three calls and a race for one invoice.
- **Not storing refusals.** A retry would run again and could succeed where the first was refused, such as a void retried after the document changed. That isn't what the key promised.
- **One idempotency table for documents too.** It would hold invoices' keys for 24 hours, while the documents' column already keeps them for as long as the document exists.
