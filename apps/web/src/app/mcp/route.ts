import { corsPreflight, mcpEndpoint, withCors } from '@/server/mcp';

export const dynamic = 'force-dynamic';

// ADR-070, ADR-074: the MCP server, stateless. Core verifies the token, resolves the user in the
// grant's company and serves the request.
async function handle(request: Request): Promise<Response> {
  return withCors(await (await mcpEndpoint())(request));
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
export const OPTIONS = corsPreflight;
