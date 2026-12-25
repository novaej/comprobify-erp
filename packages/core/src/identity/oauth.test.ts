import { describe, expect, it } from 'vitest';
import { authorizeAgainPath, mcpResource } from './oauth';

// ADR-074: after our own sign-in, the assistant's request goes back to authorize as it came.
describe('authorizeAgainPath', () => {
  it('drops the signature, the plugin’s markers and prompt=login, and keeps the request', () => {
    const path = authorizeAgainPath(
      'client_id=abc&scope=mcp%3Aread+offline_access&state=xyz&prompt=login&sig=s&exp=1&ba_iat=2&ba_pl=3',
    );
    const url = new URL(path, 'https://app.test');
    expect(url.pathname).toBe('/api/auth/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'abc',
      scope: 'mcp:read offline_access',
      state: 'xyz',
    });
  });

  it('keeps any other prompt', () => {
    const url = new URL(authorizeAgainPath('client_id=a&prompt=login+consent'), 'https://x.test');
    expect(url.searchParams.get('prompt')).toBe('consent');
  });
});

describe('mcpResource', () => {
  it('is on the API host when it has one, the app host otherwise', () => {
    expect(mcpResource('https://app.test')).toBe('https://app.test/mcp');
    expect(mcpResource('https://app.test', 'https://api.test')).toBe('https://api.test/mcp');
  });
});
