import { APP_VERSION } from '@/lib/version';

export const dynamic = 'force-dynamic';

// What this process runs, polled by open pages to offer a reload after a release. No session read,
// so the polling never counts as activity (FR-USR-2).
export function GET(): Response {
  return Response.json({ version: APP_VERSION }, { headers: { 'Cache-Control': 'no-store' } });
}
