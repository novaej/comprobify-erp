import { apiCatalog } from '@comprobify/core';
import { apiGet } from '@/server/api';

export const dynamic = 'force-dynamic';

export const GET = apiGet<{ catalog: string }>('GET /v1/catalogs/{catalog}', ({ params }) =>
  Promise.resolve(apiCatalog(params.catalog)),
);
