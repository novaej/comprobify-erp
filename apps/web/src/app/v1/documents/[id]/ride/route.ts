import { apiDocumentFile } from '@comprobify/core';
import { apiGet, fileReply } from '@/server/api';

export const dynamic = 'force-dynamic';

export const GET = apiGet<{ id: string }>(
  'GET /v1/documents/{id}/ride',
  async ({ ctx, db, params }) => fileReply(await apiDocumentFile(ctx, db, params.id, 'ride')),
);
