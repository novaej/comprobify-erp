import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { mcp } from '@better-auth/mcp';
import {
  oauthProviderAuthServerMetadata,
  verifyOAuthQueryParams,
} from '@better-auth/oauth-provider';
import { jwt } from 'better-auth/plugins';
import type { Auth } from './auth';

// ADR-070, ADR-074: the app is the OAuth server assistants sign in through for the MCP server.
// A grant is one user, one client and one company (the consent's reference, a tenant id).

// What a grant may do: read, or read and operate with a confirmation (MCP_READ, MCP_WRITE).
export const ASSISTANT_SCOPES = ['mcp:read', 'mcp:write'] as const;
export type AssistantScope = (typeof ASSISTANT_SCOPES)[number];
// offline_access gives the refresh token, so an assistant stays connected past the hour.
const SCOPES = [...ASSISTANT_SCOPES, 'offline_access'];

// Our pages in the flow, without a locale: the proxy adds it, and keeps the signed query.
export const OAUTH_PAGES = {
  signIn: '/oauth/sign-in',
  company: '/oauth/company',
  consent: '/oauth/consent',
} as const;

export const ACCESS_TOKEN_SECONDS = 60 * 60;
export const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;

// The claim that carries the grant's company in the access token.
export const TENANT_CLAIM = 'tid';

export const mcpResource = (appUrl: string, apiUrl?: string | null) => `${apiUrl ?? appUrl}/mcp`;

const tenantOf = (session: Record<string, unknown>) =>
  typeof session.oauthTenantId === 'string' ? session.oauthTenantId : undefined;

export function oauthPlugins(resource: string) {
  return [
    // Signs the access tokens. No JWT header on the app's own sessions.
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      resource,
      loginPage: OAUTH_PAGES.signIn,
      consentPage: OAUTH_PAGES.consent,
      scopes: SCOPES,
      accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
      refreshTokenExpiresIn: REFRESH_TOKEN_SECONDS,
      // Every token is a person's grant: no client_credentials, which open registration would
      // otherwise hand to anyone.
      grantTypes: ['authorization_code', 'refresh_token'],
      // Assistants register themselves (RFC 7591), for those without a metadata document. Open
      // to anyone, as MCP expects, and limited per address in the web's handler.
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultScopes: SCOPES,
      clientRegistrationAllowedScopes: SCOPES,
      // Every authorization picks its company, after sign-in and before consent. The page sets
      // the session's oauthTenantId once it has checked the membership.
      postLogin: {
        page: OAUTH_PAGES.company,
        shouldRedirect: ({ session, isContinuation }) =>
          !isContinuation || tenantOf(session) === undefined,
        consentReferenceId: ({ session }) => {
          const tenantId = tenantOf(session);
          if (!tenantId) throw new Error('No company chosen for this authorization');
          return tenantId;
        },
      },
      customAccessTokenClaims: ({ referenceId }) =>
        referenceId ? { [TENANT_CLAIM]: referenceId } : {},
    }),
    // Client ID metadata documents, which MCP prefers to registration. The Node transport
    // resolves once, refuses private addresses, pins the address and follows no redirect.
    cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28' }),
  ];
}

// After our own sign-in, back to the authorize endpoint with the assistant's original request:
// the signed query without the signature and the plugin's markers, and without prompt=login,
// which would ask for the sign-in again.
export function authorizeAgainPath(signedQuery: string): string {
  const query = new URLSearchParams(signedQuery);
  for (const key of [...query.keys()])
    if (key === 'sig' || key === 'exp' || key.startsWith('ba_')) query.delete(key);
  const prompts = (query.get('prompt') ?? '').split(' ').filter((item) => item && item !== 'login');
  if (prompts.length) query.set('prompt', prompts.join(' '));
  else query.delete('prompt');
  return `/api/auth/oauth2/authorize?${query.toString()}`;
}

// What the plugin advertises but the web doesn't serve: introspection isn't on its allow-list,
// and no client is told about a sign-out.
const UNSERVED = [
  'introspection_endpoint',
  'introspection_endpoint_auth_methods_supported',
  'introspection_endpoint_auth_signing_alg_values_supported',
  'backchannel_logout_supported',
  'backchannel_logout_session_supported',
];

// RFC 8414: the authorization server's metadata, for the web's /.well-known route.
export const authServerMetadata = (auth: Auth) => async (request: Request) => {
  const response = await oauthProviderAuthServerMetadata(auth)(request);
  if (!response.ok) return response;
  const metadata = (await response.json()) as Record<string, unknown>;
  for (const key of UNSERVED) delete metadata[key];
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(JSON.stringify(metadata), { status: response.status, headers });
};

// The query the plugin signed when it sent the user to our page: checked before a page shows
// anything from it (which assistant, which scopes).
export async function verifySignedOAuthQuery(auth: Auth, query: string): Promise<boolean> {
  return verifyOAuthQueryParams(query, (await auth.$context).secret);
}
