# SRI is down

## What you see

- Several companies' documents stay **Sin enviar**, and they get "No pudimos enviar un documento".
- **Respuestas del SRI** shows `Error de conexión` for recent documents.
- The logs have `sri.call` lines with `outcome` `UNREACHABLE` (or `HTTP_ERROR`) for many companies at once, each with its `host`: `cel.sri.gob.ec` is production, `celcer.sri.gob.ec` the test service.

## What's happening

When SRI doesn't answer, the document stays **Sin enviar** and the worker retries on its own calendar (FR-DOC-4): five quick tries about five minutes apart, then hourly, until the end of the issue day in Ecuador. Only transport errors are retried; a clean answer from SRI never is. Nothing is lost and no number is skipped.

The next day at 00:30 (Quito), `sri.reissue-sweep` takes each document from yesterday that SRI still doesn't have and re-issues it: it asks SRI first, then rebuilds it with today's date, a new access key and **the same sequential** (FR-DOC-6). Companies get "Un documento se emitió de nuevo". A document whose re-issue would cross into a new month is not re-issued automatically: the company gets "Un documento espera que lo emitas de nuevo" and re-issues it by hand with **Re-emitir**.

## What to do

1. **Confirm it's SRI, not us.**
   - `/health` answers. If it doesn't, this is our outage: see [Failed jobs](failed-jobs.md).
   - Try SRI's own portal (SRI en línea) or its web services from a browser. If they don't answer either, it's SRI.
   - Pick one document in **Respuestas del SRI**: `Error de conexión` on every call means we never got an answer.
2. **Don't resend by hand.** The retries are already scheduled, and a manual push can't make SRI answer sooner.
3. **Tell the companies**, if it lasts more than an hour: their invoices are signed and numbered, will go out when SRI answers, and the ones left at the end of the day are re-issued tomorrow with tomorrow's date. That date change is what SRI requires; their numbering doesn't change.
4. **The next morning**, check **Comprobantes** → **Pendientes** for a few companies, and the worker's log for `documents.reissued` and `documents.reissue_skipped_month`.

## Escalate when

- `/health` fails, or the worker isn't running: it's ours, not SRI's.
- `documents.sequential_taken` appears: SRI says it already holds that number (its error 45). The re-issue stopped for that document on purpose. Find the document by its access key in **Respuestas del SRI**, and tell the company; don't change its sequential by hand.
- SRI answers our calls with errors other than a timeout for every company: it may have changed something on its side.
