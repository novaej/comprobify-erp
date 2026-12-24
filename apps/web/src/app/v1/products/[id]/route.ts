import { apiProduct } from '@comprobify/core';
import { apiGet } from '@/server/api';

export const dynamic = 'force-dynamic';

export const GET = apiGet<{ id: string }>('GET /v1/products/{id}', ({ ctx, db, params }) =>
  apiProduct(ctx, db, params.id),
);
