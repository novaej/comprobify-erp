export { GET, OPTIONS } from './mcp/route';

// The same metadata at the bare path, which some clients probe (ADR-074). Next reads this
// setting from the file itself, so it can't be re-exported.
export const dynamic = 'force-dynamic';
