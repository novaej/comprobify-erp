import { apiMe } from '@comprobify/core';
import { apiGet } from '@/server/api';

export const dynamic = 'force-dynamic';

export const GET = apiGet('GET /v1/me', ({ ctx, db }) => apiMe(ctx, db));
