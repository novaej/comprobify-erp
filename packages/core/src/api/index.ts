// ADR-067: the public API's core. Endpoints in apps/web stay thin adapters over these.
export { apiRateLimit, DEFAULT_API_RATE_LIMIT, postgresRateLimiter } from './limits';
export type { ApiRateLimiter, RateDecision } from './limits';
export {
  ERROR_DOCS,
  problem,
  problemOf,
  problemSchema,
  problemStatus,
  PROBLEM_STATUS,
} from './problems';
export type { Problem } from './problems';
export {
  apiClient,
  apiClients,
  apiDocument,
  apiDocuments,
  apiMe,
  apiProduct,
  apiProducts,
  authenticateApiKey,
} from './v1';
export type { ApiClient, ApiDocument, ApiMe, ApiProduct } from './v1';
export { API_V1_ENDPOINTS, openApiDocument } from './openapi';
