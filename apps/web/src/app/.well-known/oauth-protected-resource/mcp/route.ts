import { corsPreflight, withCors } from '@/server/mcp';
import { getRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';

// RFC 9728 for the MCP server: which authorization server its tokens come from (ADR-074). The
// MCP plugin answers it.
export async function GET(request: Request): Promise<Response> {
  const { auth } = await getRuntime();
  return withCors(await auth.handler(request));
}

export const OPTIONS = corsPreflight;
