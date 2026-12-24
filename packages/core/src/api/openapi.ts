import { z } from 'zod';
import { problemSchema } from './problems';
import {
  clientPageSchema,
  clientSchema,
  clientsQuery,
  documentPageSchema,
  documentSchema,
  documentsQuery,
  meSchema,
  productPageSchema,
  productSchema,
  productsQuery,
} from './v1';

// ADR-067: the OpenAPI 3.1 document, built from the same Zod schemas the endpoints parse and
// answer with, so the two can't drift. Served at /v1/openapi.json and drawn on the docs site.

type Endpoint = {
  path: string;
  summary: string;
  // The scope it needs; none for /v1/me, which any key may call.
  scope: string | null;
  query?: z.ZodObject;
  // A path parameter's name and what it holds.
  param?: { name: string; description: string };
  response: z.ZodType;
};

export const API_V1_ENDPOINTS: Endpoint[] = [
  {
    path: '/v1/me',
    summary: 'The key, its company and its issue points',
    scope: null,
    response: meSchema,
  },
  {
    path: '/v1/documents',
    summary: 'Documents, newest first',
    scope: 'documents.read',
    query: documentsQuery,
    response: documentPageSchema,
  },
  {
    path: '/v1/documents/{id}',
    summary: 'A document, by id or by its 49-digit access key',
    scope: 'documents.read',
    param: { name: 'id', description: 'The document id, or an access key it has or had' },
    response: documentSchema,
  },
  {
    path: '/v1/clients',
    summary: 'Clients, oldest first',
    scope: 'clients.read',
    query: clientsQuery,
    response: clientPageSchema,
  },
  {
    path: '/v1/clients/{id}',
    summary: 'A client',
    scope: 'clients.read',
    param: { name: 'id', description: 'The client id' },
    response: clientSchema,
  },
  {
    path: '/v1/products',
    summary: 'Products and services, oldest first',
    scope: 'catalog.read',
    query: productsQuery,
    response: productPageSchema,
  },
  {
    path: '/v1/products/{id}',
    summary: 'A product or service',
    scope: 'catalog.read',
    param: { name: 'id', description: 'The product id' },
    response: productSchema,
  },
];

// Without its `$schema`: OpenAPI 3.1 already says which dialect it speaks.
const json = (schema: z.ZodType, io: 'input' | 'output') => {
  const out: Record<string, unknown> = z.toJSONSchema(schema, { io, unrepresentable: 'any' });
  delete out.$schema;
  return out;
};

const problemResponse = (description: string) => ({
  description,
  content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
});

export function openApiDocument(serverUrl: string, version: string) {
  const paths: Record<string, unknown> = {};
  for (const endpoint of API_V1_ENDPOINTS) {
    const parameters = [
      ...(endpoint.param
        ? [
            {
              name: endpoint.param.name,
              in: 'path',
              required: true,
              description: endpoint.param.description,
              schema: { type: 'string' },
            },
          ]
        : []),
      ...Object.entries(endpoint.query?.shape ?? {}).map(([name, field]) => ({
        name,
        in: 'query',
        required: false,
        schema: json(field as z.ZodType, 'input'),
      })),
    ];
    paths[endpoint.path] = {
      get: {
        summary: endpoint.summary,
        ...(endpoint.scope ? { description: `Needs the \`${endpoint.scope}\` scope.` } : {}),
        parameters,
        responses: {
          200: {
            description: 'OK',
            content: { 'application/json': { schema: json(endpoint.response, 'output') } },
          },
          401: problemResponse('No key, or a key that is revoked, expired or unknown'),
          403: problemResponse('The plan lacks the API, or the key lacks the scope'),
          ...(endpoint.param ? { 404: problemResponse('Not found') } : {}),
          422: problemResponse('A query parameter is not valid'),
          429: problemResponse('Over the rate limit; wait Retry-After seconds'),
        },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Comprobify API',
      version,
      description:
        'Electronic invoicing for Ecuador. Authenticate with `Authorization: Bearer <key>`: a `cpk_test_` key acts on the test copy, a `cpk_live_` key on the real company.',
    },
    servers: [{ url: serverUrl }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas: { Problem: json(problemSchema, 'output') },
    },
    paths,
  };
}
