import { and, eq, schema, sql, type Tx } from '@comprobify/db';
import { DomainError } from '../kernel';

// SRI rule 9: the next sequential, inside the transaction that creates the document. The
// row lock makes two documents created at once wait for each other instead of sharing a
// number; a rolled-back document gives its number back.
export async function takeSequential(
  tx: Tx['db'],
  input: { tenantId: string; issuePointId: string; documentType: string },
): Promise<number> {
  const { documentSequences, issuePointDocumentTypes } = schema;
  const where = and(
    eq(documentSequences.tenantId, input.tenantId),
    eq(documentSequences.issuePointId, input.issuePointId),
    eq(documentSequences.documentType, input.documentType as '01'),
  );
  // A type turned off keeps its sequence for when it's turned on again, so the sequence alone
  // doesn't say the point issues it: the form hiding it isn't enough for the API.
  const [row] = await tx
    .select({ id: documentSequences.id, next: documentSequences.nextValue })
    .from(documentSequences)
    .innerJoin(
      issuePointDocumentTypes,
      and(
        eq(issuePointDocumentTypes.issuePointId, documentSequences.issuePointId),
        eq(issuePointDocumentTypes.documentType, documentSequences.documentType),
        eq(issuePointDocumentTypes.active, true),
      ),
    )
    .where(where)
    .for('update', { of: documentSequences });
  if (!row)
    throw new DomainError(
      'DOCUMENT_TYPE_NOT_ENABLED',
      `This issue point does not issue document type ${input.documentType}; turn it on for the point in Configuración`,
      { documentType: input.documentType },
    );
  if (row.next >= 999_999_999)
    throw new DomainError('SEQUENCE_EXHAUSTED', 'This issue point has used every number');
  await tx
    .update(documentSequences)
    .set({ nextValue: row.next + 1, updatedAt: sql`now()` })
    .where(eq(documentSequences.id, row.id));
  return row.next;
}
