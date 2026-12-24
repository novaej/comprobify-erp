import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { SECURITY_HEADERS } from './src/lib/security-headers';

// Local only: the repo has one .env at its root. Real env vars, as in containers,
// always win. (next dev rejects --env-file in the NODE_OPTIONS it passes on.)
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@comprobify/config', '@comprobify/core', '@comprobify/db', '@comprobify/ui'],
  // Loaded by Node at runtime; pino transports run in worker threads (ADR-008), and pdfkit
  // reads its font files from its own folder (the RIDE, FR-DOC-10).
  serverExternalPackages: [
    'pdfkit',
    'pg',
    'pg-boss',
    'pino',
    'pino-pretty',
    '@logtail/pino',
    'thread-stream',
  ],
  // Onboarding uploads a P12 and a logo; a transfer's proof is up to five files of 2 MB.
  // agentUpgrade off, with agentRules below: next dev would write its own AGENTS.md beside the
  // repo's one guide, CLAUDE.md.
  experimental: { serverActions: { bodySizeLimit: '11mb' }, agentUpgrade: false },
  agentRules: false,
  headers: () => Promise.resolve([{ source: '/:path*', headers: [...SECURITY_HEADERS] }]),
  poweredByHeader: false,
};

export default withNextIntl(nextConfig);
