import { authServerMetadata } from '@comprobify/core';
import { getRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';

// RFC 8414 for the issuer at /api/auth, where assistants look for it (ADR-074).
export async function GET(request: Request): Promise<Response> {
  const { auth } = await getRuntime();
  return authServerMetadata(auth)(request);
}
