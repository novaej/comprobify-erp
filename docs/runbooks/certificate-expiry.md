# Certificate expiry

## What you see

- A company writes that it can't issue, or its documents are refused for its signature.
- The company itself got "Tu firma electrónica vence pronto" or "Tu firma electrónica venció", in the app and by email, and a banner on its dashboard.

## What's happening

Each company signs with its own electronic signature (`.p12`), stored with its private key encrypted (ADR-052). `certificates.watch` runs every day at 07:00 (Quito) and reminds the company's owner and admins as the expiry nears, once per step, and again when it has expired. An expired signature can't sign: new documents, corrections and re-issues all need a valid one.

Only the company can replace it: the operator never holds a company's certificate or its password.

## What to do

1. **Confirm the date**: ask the company what its **Empresa** → **Firma electrónica** card says. The admin area doesn't show a company's certificate.
2. **Tell the company how to renew**: get a new signature from its certification entity, then **Empresa** → **Firma electrónica**, upload the new `.p12` with its password. It must be for the same RUC. The new signature covers the real company and its test copy, and the banner goes away.
3. **Documents left waiting** while it was expired: once the new signature is in, the company corrects or re-issues them from **Comprobantes** → **Pendientes**; they keep their numbers.

Common upload refusals the company may report:

| Message | Meaning |
|---|---|
| La contraseña de la firma no es correcta. | The password doesn't open that file |
| La firma no pertenece al RUC de esta empresa. | The certificate is for another RUC, often the owner's personal one |

## Escalate when

- A valid certificate for the right RUC is refused: open an issue with the company's RUC and the message. Never ask for or send the `.p12` file or its password.
- Every company's signing fails at once: it's not their certificates. `CERT_ENCRYPTION_KEY` may be wrong after a change to `RUNTIME_ENV` (see [certificate-key-rotation.md](../guides/certificate-key-rotation.md)).
