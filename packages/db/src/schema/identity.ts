import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// Global identity tables, managed by Better Auth (ADR-009). No tenant_id, so no RLS.
// Column names match what Better Auth expects; extra columns are ours.

const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).defaultNow().notNull();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).defaultNow().notNull();

export const users = pgTable('users', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').default(false).notNull(),
  image: text('image'),
  // Language for emails; the UI follows the URL.
  locale: text('locale').default('es').notNull(),
  isSuperAdmin: boolean('is_super_admin').default(false).notNull(),
  // Set by Better Auth's two-factor plugin once TOTP is confirmed (FR-USR-3).
  twoFactorEnabled: boolean('two_factor_enabled').default(false).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    token: text('token').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    // Moved only by real user activity, never by page loads or polling (FR-USR-2).
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }).defaultNow().notNull(),
    // Chosen with the switcher after a membership check (ADR-010). No FK: tenants
    // has RLS, and identity code reads sessions without a tenant context.
    activeTenantId: uuid('active_tenant_id'),
    // The company an assistant is being authorised for, chosen in the OAuth flow (ADR-070). Kept
    // apart from activeTenantId, so authorising one never switches the company being worked in.
    oauthTenantId: uuid('oauth_tenant_id'),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('accounts_user_id_idx').on(table.userId)],
);

export const verifications = pgTable(
  'verifications',
  {
    id: id(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('verifications_identifier_idx').on(table.identifier)],
);

// Better Auth's two-factor plugin (FR-USR-3). The secret and backup codes are
// encrypted by Better Auth with AUTH_SECRET; the counters drive its lockout.
export const twoFactors = pgTable(
  'two_factors',
  {
    id: id(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    verified: boolean('verified').default(true).notNull(),
    failedVerificationCount: integer('failed_verification_count').default(0).notNull(),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index('two_factors_user_id_idx').on(table.userId)],
);

// Our limiter (FR-USR-4). Keys are hashed, so no email or IP is stored.
export const rateLimitHits = pgTable(
  'rate_limit_hits',
  {
    id: id(),
    vector: text('vector').notNull(),
    keyHash: text('key_hash').notNull(),
    createdAt: createdAt(),
  },
  (table) => [index('rate_limit_hits_lookup_idx').on(table.vector, table.keyHash, table.createdAt)],
);

// Better Auth's OAuth provider, for the MCP server (ADR-070, ADR-074). Assistants are its
// clients; a consent is one user's grant to one client for one company (reference_id, the
// tenant). Credentials, not records: Better Auth deletes used and revoked rows.

const at = (name: string) => timestamp(name, { withTimezone: true });

// The JWT plugin's signing keys; the private key is encrypted with AUTH_SECRET.
export const jwks = pgTable('jwks', {
  id: id(),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
  alg: text('alg'),
  crv: text('crv'),
  createdAt: createdAt(),
  expiresAt: at('expires_at'),
});

export const oauthClients = pgTable(
  'oauth_clients',
  {
    id: id(),
    // A random id from registration, or the URL of the client's metadata document (CIMD).
    clientId: text('client_id').notNull().unique(),
    clientSecret: text('client_secret'),
    clientDiscoveryId: text('client_discovery_id'),
    disabled: boolean('disabled').default(false),
    skipConsent: boolean('skip_consent'),
    enableEndSession: boolean('enable_end_session'),
    subjectType: text('subject_type'),
    scopes: text('scopes').array(),
    clientCredentialsScopes: text('client_credentials_scopes').array(),
    userId: uuid('user_id').references(() => users.id),
    name: text('name'),
    uri: text('uri'),
    icon: text('icon'),
    contacts: text('contacts').array(),
    tos: text('tos'),
    policy: text('policy'),
    softwareId: text('software_id'),
    softwareVersion: text('software_version'),
    softwareStatement: text('software_statement'),
    redirectUris: text('redirect_uris').array().notNull(),
    postLogoutRedirectUris: text('post_logout_redirect_uris').array(),
    backchannelLogoutUri: text('backchannel_logout_uri'),
    backchannelLogoutSessionRequired: boolean('backchannel_logout_session_required'),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
    applicationType: text('application_type'),
    jwks: text('jwks'),
    jwksUri: text('jwks_uri'),
    grantTypes: text('grant_types').array(),
    responseTypes: text('response_types').array(),
    requirePKCE: boolean('require_pkce'),
    dpopBoundAccessTokens: boolean('dpop_bound_access_tokens').default(false),
    referenceId: text('reference_id'),
    metadata: jsonb('metadata'),
    createdAt: at('created_at').defaultNow(),
    updatedAt: at('updated_at').defaultNow(),
  },
  (table) => [index('oauth_clients_user_id_idx').on(table.userId)],
);

export const oauthResources = pgTable('oauth_resources', {
  id: id(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean('dpop_bound_access_tokens_required').default(false),
  disabled: boolean('disabled').default(false),
  policyVersion: integer('policy_version').default(1),
  metadata: jsonb('metadata'),
  createdAt: at('created_at').defaultNow(),
  updatedAt: at('updated_at').defaultNow(),
});

export const oauthClientResources = pgTable(
  'oauth_client_resources',
  {
    id: id(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: 'cascade' }),
    resourceId: text('resource_id')
      .notNull()
      .references(() => oauthResources.identifier, { onDelete: 'cascade' }),
    metadata: jsonb('metadata'),
    createdAt: at('created_at').defaultNow(),
  },
  (table) => [
    unique('oauth_client_resources_pair_key').on(table.clientId, table.resourceId),
    index('oauth_client_resources_resource_id_idx').on(table.resourceId),
  ],
);

export const oauthRefreshTokens = pgTable(
  'oauth_refresh_tokens',
  {
    id: id(),
    token: text('token').notNull().unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.clientId),
    sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    expiresAt: at('expires_at'),
    revoked: at('revoked'),
    rotatedAt: at('rotated_at'),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: at('rotation_replay_expires_at'),
    authTime: at('auth_time'),
    confirmation: jsonb('confirmation'),
    createdAt: at('created_at').defaultNow(),
  },
  (table) => [
    index('oauth_refresh_tokens_grant_idx').on(table.userId, table.clientId, table.referenceId),
    index('oauth_refresh_tokens_client_id_idx').on(table.clientId),
    index('oauth_refresh_tokens_session_id_idx').on(table.sessionId),
    index('oauth_refresh_tokens_code_idx').on(table.authorizationCodeId),
  ],
);

// Only opaque tokens are stored; the MCP server's are JWTs, never written here.
export const oauthAccessTokens = pgTable(
  'oauth_access_tokens',
  {
    id: id(),
    token: text('token').unique(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.clientId),
    sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    userId: uuid('user_id').references(() => users.id),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    refreshId: uuid('refresh_id').references(() => oauthRefreshTokens.id),
    scopes: text('scopes').array().notNull(),
    expiresAt: at('expires_at'),
    revoked: at('revoked'),
    confirmation: jsonb('confirmation'),
    createdAt: at('created_at').defaultNow(),
  },
  (table) => [
    index('oauth_access_tokens_client_id_idx').on(table.clientId),
    index('oauth_access_tokens_user_id_idx').on(table.userId),
    index('oauth_access_tokens_session_id_idx').on(table.sessionId),
    index('oauth_access_tokens_refresh_id_idx').on(table.refreshId),
    index('oauth_access_tokens_code_idx').on(table.authorizationCodeId),
  ],
);

export const oauthConsents = pgTable(
  'oauth_consents',
  {
    id: id(),
    clientId: text('client_id')
      .notNull()
      .references(() => oauthClients.clientId),
    userId: uuid('user_id').references(() => users.id),
    // The company the grant is for (a tenant id): our consent reference.
    referenceId: text('reference_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    createdAt: at('created_at').defaultNow(),
    updatedAt: at('updated_at').defaultNow(),
  },
  (table) => [
    index('oauth_consents_grant_idx').on(table.userId, table.clientId, table.referenceId),
    index('oauth_consents_reference_id_idx').on(table.referenceId),
    index('oauth_consents_client_id_idx').on(table.clientId),
  ],
);

// Replay records of private_key_jwt assertions, keyed by their jti. Assistants don't use them.
export const oauthClientAssertions = pgTable('oauth_client_assertions', {
  id: text('id')
    .primaryKey()
    .default(sql`uuidv7()::text`),
  expiresAt: at('expires_at').notNull(),
});
