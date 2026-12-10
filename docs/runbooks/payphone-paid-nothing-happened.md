# Payphone: "I paid but nothing happened"

## What you see

A company writes: it paid by card, Payphone took the money, but its plan, pack or change didn't apply. Or the return page said "Estamos confirmando tu pago".

## What's happening

A card payment is confirmed in two steps (ADR-033): when the payer comes back to `/plan/card-return`, Comprobify asks Payphone whether the charge was approved, and then applies the payment. If the payer closed the tab, lost the connection, or Payphone answered slowly, one of those steps didn't finish.

The sweep `payphone.reconcile` runs every 5 minutes and closes both gaps:

- An attempt still pending after 10 minutes: if Payphone's id was saved, it asks Payphone again and applies an approved charge. Without an id, the return page never reached us, and Payphone reverses such a charge on its own.
- An approved charge not yet applied is applied.

So most of these fix themselves within 15 minutes. Comprobify never applies a charge twice, and never trusts an amount different from the payment's.

## What to do

1. **Wait 15 minutes** from the payment, then ask the company to reload **Plan**. Most cases end here.
2. **Look in Payphone's dashboard** for the charge: the amount, the time, and its reference, which names the payment.
   - **Approved** in Payphone, and still not applied in Comprobify after 15 minutes: check that the worker runs ([Failed jobs](failed-jobs.md)), and the log for `payphone.reconcile_failed`, `payphone.apply_failed` or `payphone.unreachable`.
   - **Reversed or not approved** in Payphone: the money returns to the payer by itself. Tell the company, and ask it to pay again.
3. **Look at the payment** in **Pagos**. **Pagado** by card means it did apply: the company may be looking at another company or the test copy.
4. **Check Cobros con tarjeta.** It lists money taken that was not applied:
   - a second charge for a payment already paid (`payphone.duplicate`), for example two tabs or a card after a transfer;
   - an amount that differs from the payment's (`payphone.amount_mismatch`).

   Reverse each one in Payphone's dashboard (Payphone allows it the same day, until 20:00), then **Marcar resuelto** here with the reversal's reference. After 20:00, refund it by bank transfer.

## Escalate when

- An approved charge stays unapplied for more than an hour with the worker running: open an issue with the payment's code and the Payphone transaction id. Never send the Payphone token.
- `payphone.id_lost` appears: Payphone answered, but its transaction id couldn't be saved, so the sweep can't follow that charge. The log line has the id. Find the charge in Payphone's dashboard by it; if it was approved, reverse it there and ask the company to pay again. Open an issue with the time.
