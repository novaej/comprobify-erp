import { apiDocuments } from '@comprobify/core';
import { apiGet } from '@/server/api';

export const dynamic = 'force-dynamic';

export const GET = apiGet('GET /v1/documents', ({ ctx, db, query }) =>
  apiDocuments(ctx, db, query),
);
