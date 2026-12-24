import { describe, expect, it } from 'vitest';
import { API_V1_ENDPOINTS, openApiDocument } from './openapi';

// ADR-067: the document is built from the schemas the endpoints use.
describe('the OpenAPI document', () => {
  const doc = openApiDocument('https://api.comprobify.com', '1.3.0');

  it('describes every endpoint with its answer and its problems', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toEqual(API_V1_ENDPOINTS.map((endpoint) => endpoint.path));
    const documents = doc.paths['/v1/documents'] as {
      get: { parameters: { name: string }[]; responses: Record<string, unknown> };
    };
    expect(documents.get.parameters.map((p) => p.name)).toEqual(
      expect.arrayContaining(['type', 'status', 'from', 'to', 'q', 'limit', 'after']),
    );
    expect(Object.keys(documents.get.responses)).toEqual(
      expect.arrayContaining(['200', '401', '403', '422', '429']),
    );
    expect(JSON.stringify(doc)).toContain('"accessKey"');
  });

  it('is plain JSON', () => {
    expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
  });
});
