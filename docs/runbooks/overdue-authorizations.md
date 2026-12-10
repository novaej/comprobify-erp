# Overdue authorizations

## What you see

- **Trabajos** → **Comprobantes sin respuesta del SRI** lists documents received by SRI more than 24 hours ago and still not authorized.
- The companies got "El SRI no responde", one notice per company with the count (ADR-055).
- The log has `documents.authorization_overdue`.

## What's happening

**Recibido por el SRI** means SRI holds the document: it answered reception with RECIBIDA, or with its codes 43 or 70 (CLAUDE.md, SRI). SRI's maximum processing time is 24 hours. The worker keeps asking (`sri.authorize`): a few quick checks, then hourly for three days, then daily, **never capped** (FR-DOC-5). It never sends the document again: SRI already has it.

## What to do

1. **Look at one document's calls**: copy its access key from **Trabajos**, paste it in **Respuestas del SRI**. You'll see every reception and authorization call, with SRI's answer.
   - Checks with the outcome **Pendiente**: SRI answered but hasn't decided. It is slow; wait.
   - `Error de conexión` on every check: our calls aren't reaching SRI. See [SRI is down](sri-outage.md).
2. **Check one in SRI's portal** with the company's consent, by access key, if a company is worried. If SRI shows it authorized there, our next check will pick it up.
3. **Tell the company**: SRI has the invoice but hasn't authorized it yet, and Comprobify will mark it authorized and send the buyer's copy as soon as SRI answers. **They must not issue it again**: a second invoice would be a duplicate sale.

## Escalate when

- A document has been overdue for more than three days and SRI's portal shows it authorized: our checks are failing for that one. Open an issue with its access key.
- **Trabajos** shows `sri.authorize` jobs failing: see [Failed jobs](failed-jobs.md).
