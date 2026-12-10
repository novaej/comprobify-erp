# Payment review

## What you see

- The bell in the admin area: "Hay un pago por revisar", with the company and the amount; the same by email.
- **Pagos** lists transfers to review first.

## What's happening

A company chose a plan, a change, seats, an add-on or a pack, transferred the amount to the operator's account (`BANK_TRANSFER_*`), and sent the reference and a proof. The payment is **En revisión**. Until you decide, the company's billing cycle waits: a transfer in review is never made past due or moved to Gratis (ADR-032).

## What to do

1. **Open the payment** in **Pagos**: the company, what it pays for, the base, IVA and total, the reference, and the proof shown inline.
2. **Find the transfer in the bank**: the amount, the date, and the reference or the payer's name.
3. **Decide.**
   - It's there, for the total, into the right account: **Verificar**. The plan, change or pack applies at once (`applyVerifiedPayment`); the company gets "Pago confirmado".
   - Something's wrong: **Rechazar**, with the reason the company will read:

     | Reason | When |
     |---|---|
     | el valor no coincide | The amount differs from the total |
     | no encontramos la transferencia | Nothing with that reference or amount arrived |
     | se transfirió a otra cuenta | It went to another account |
     | el comprobante no se lee | The proof can't be read |
     | ese comprobante ya se usó | The same proof was sent for another payment |
     | escríbenos para saber más | Anything else; then write to the company |

     The company can send another proof for the same payment, or pay it by card.
4. **Invoice it.** A verified payment appears in **Por facturar** until its invoice is recorded. Issue the invoice from the operator's own company in Comprobify, to the company's RUC for the payment's total, then **Registrar factura** with its access key. A payment that needs no invoice (the operator's own company, a test) is closed with **Sin factura** and a reason.

## If it was a mistake

**Devolver** on a verified payment restores the subscription to what it was just before that payment applied (ADR-029). It moves no money: return the transfer from the bank by hand. Refunds go latest first: one that a later payment built on is refused until that later one is refunded. Suspending the company is a separate decision, in **Empresas**.

## Escalate when

- A company says it paid but there's no payment in **Pagos**: it may have transferred without choosing a plan first. Ask it to choose the plan in **Plan** and send the proof there.
