import { apiClient } from '@comprobify/core';
import { apiGet } from '@/server/api';

export const dynamic = 'force-dynamic';

export const GET = apiGet<{ id: string }>('GET /v1/clients/{id}', ({ ctx, db, params }) =>
  apiClient(ctx, db, params.id),
);
