export { GET, OPTIONS } from './api/auth/route';

// The same metadata at the bare path, which older clients probe (ADR-074). Next reads this
// setting from the file itself, so it can't be re-exported.
export const dynamic = 'force-dynamic';
