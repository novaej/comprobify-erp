import { apiClients } from '@comprobify/core';
import { apiGet } from '@/server/api';

export const dynamic = 'force-dynamic';

export const GET = apiGet('GET /v1/clients', ({ ctx, db, query }) => apiClients(ctx, db, query));
