import { describe, expect, it } from 'vitest';
import { scrubBreadcrumb, sentryOptions } from './sentry';

// ADR-008: what Sentry may carry. The web's test covers URLs, requests and navigation.
describe('the shared Sentry scrubber', () => {
  it("drops the query and fragment Sentry's HTTP breadcrumbs keep beside the URL", () => {
    const crumb = scrubBreadcrumb({
      category: 'http',
      data: {
        url: 'https://celcer.sri.gob.ec/ws/RecepcionComprobantesOffline?wsdl',
        'http.method': 'POST',
        'url.query': 'wsdl',
        'url.fragment': 'x',
        'http.query': 'token=secret',
        'http.fragment': 'y',
        status_code: 200,
      },
    });
    expect(crumb.data).toEqual({
      url: 'https://celcer.sri.gob.ec/ws/RecepcionComprobantesOffline',
      'http.method': 'POST',
      status_code: 200,
    });
  });

  it('names the release only when the image knows its commit', () => {
    expect(sentryOptions('https://k@o.ingest.sentry.io/1', 'production', 'abc123')).toMatchObject({
      release: 'abc123',
    });
    expect(sentryOptions('https://k@o.ingest.sentry.io/1', 'production')).not.toHaveProperty(
      'release',
    );
  });
});
