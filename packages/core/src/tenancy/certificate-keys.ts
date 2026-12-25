import { eq, inArray, schema, type Database } from '@comprobify/db';
import type { KeyCipher } from '../certificates';

// ADR-052, PRD 9.3: after CERT_ENCRYPTION_KEY changes (with the old one as
// CERT_ENCRYPTION_KEY_PREVIOUS), every stored certificate key is written again under the new one,
// in every company and test copy, active or not, and so is every webhook secret, which the same
// key encrypts (ADR-069). One transaction: all or none. Running it again changes nothing.
export type CertificateKeyReport = {
  // Every encrypted value: certificate keys and webhook secrets.
  total: number;
  reencrypted: number;
  // How many each key id held before, `v1` for values from before key ids.
  byKey: Record<string, number>;
  // Of the total, the webhook endpoints' secrets, current and previous.
  webhookSecrets: number;
};

export async function rotateCertificateKeys(
  db: Database,
  keyCipher: KeyCipher,
  // `tenantIds` limits the run to those companies; the command always runs on every one.
  options: { commit: boolean; tenantIds?: string[] },
): Promise<CertificateKeyReport> {
  return db.withSystem(
    're-encrypt the stored certificate keys under the current key',
    async ({ db: tx }) => {
      const { certificates } = schema;
      const rows = await tx
        .select({ id: certificates.id, stored: certificates.encryptedPrivateKey })
        .from(certificates)
        .where(options.tenantIds ? inArray(certificates.tenantId, options.tenantIds) : undefined)
        .for('update');
      const byKey: Record<string, number> = {};
      let reencrypted = 0;
      // The new value, or null when it is already under the current key. Throws when no
      // configured key opens it, which rolls the whole run back.
      const rewrite = (stored: string): string | null => {
        const id = keyCipher.keyIdOf(stored) ?? 'v1';
        byKey[id] = (byKey[id] ?? 0) + 1;
        if (keyCipher.isCurrent(stored)) return null;
        reencrypted += 1;
        return keyCipher.encrypt(keyCipher.decrypt(stored));
      };
      for (const row of rows) {
        const next = rewrite(row.stored);
        if (next && options.commit)
          await tx
            .update(certificates)
            .set({ encryptedPrivateKey: next })
            .where(eq(certificates.id, row.id));
      }
      const { webhookEndpoints } = schema;
      const endpoints = await tx
        .select({
          id: webhookEndpoints.id,
          secret: webhookEndpoints.secret,
          previous: webhookEndpoints.previousSecret,
        })
        .from(webhookEndpoints)
        .where(
          options.tenantIds ? inArray(webhookEndpoints.tenantId, options.tenantIds) : undefined,
        )
        .for('update');
      let webhookSecrets = 0;
      for (const endpoint of endpoints) {
        webhookSecrets += endpoint.previous ? 2 : 1;
        const secret = rewrite(endpoint.secret);
        const previous = endpoint.previous ? rewrite(endpoint.previous) : null;
        if ((secret || previous) && options.commit)
          await tx
            .update(webhookEndpoints)
            .set({
              ...(secret ? { secret } : {}),
              ...(previous ? { previousSecret: previous } : {}),
            })
            .where(eq(webhookEndpoints.id, endpoint.id));
      }
      return { total: rows.length + webhookSecrets, reencrypted, byKey, webhookSecrets };
    },
  );
}
