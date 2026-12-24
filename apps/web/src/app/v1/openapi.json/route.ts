import { loadHostEnv } from '@comprobify/config/env';
import { openApiDocument } from '@comprobify/core';
import { APP_VERSION } from '@/lib/version';

export const dynamic = 'force-dynamic';

// The API's description, public like the docs site that draws it (ADR-067).
export function GET(): Response {
  const { apiUrl, appUrl } = loadHostEnv();
  return Response.json(openApiDocument(apiUrl ?? appUrl, APP_VERSION), {
    headers: { 'Cache-Control': 'public, max-age=300' },
  });
}
