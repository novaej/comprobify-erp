import { expect, test } from '@playwright/test';

// Milestone 0 gate: the empty app serves, in both languages and themes.
test('health reports ok', async ({ request }) => {
  const response = await request.get('/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

// PRD 9.3: no page can be framed, and nothing says what serves it.
test('pages carry the security headers', async ({ request }) => {
  for (const path of ['/es', '/health']) {
    const headers = (await request.get(path)).headers();
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['strict-transport-security']).toBe('max-age=31536000');
    expect(headers['x-powered-by']).toBeUndefined();
  }
});

// ADR-058: a page runs only scripts carrying its own nonce, new on every request.
test('pages limit scripts to their nonce', async ({ request }) => {
  const policies = await Promise.all(
    [1, 2].map(async () => (await request.get('/es')).headers()['content-security-policy']),
  );
  for (const policy of policies) {
    expect(policy).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toContain('unsafe-eval');
  }
  expect(policies[0]).not.toBe(policies[1]);
});

// next-intl picks the locale from Accept-Language.
test.describe('a Spanish browser', () => {
  test.use({ locale: 'es-EC' });

  test('is sent from the root to /es', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/es$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: 'Factura con el SRI y lleva tu negocio en un solo lugar',
      }),
    ).toBeVisible();
  });
});

test.describe('an English browser', () => {
  test.use({ locale: 'en-US' });

  test('is sent from the root to /en', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/en$/);
  });
});

test('English is served under /en', async ({ page }) => {
  await page.goto('/en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'Invoice with the SRI and run your business in one place',
    }),
  ).toBeVisible();
});

test('unknown pages get the localized 404', async ({ page }) => {
  const response = await page.goto('/es/no-existe');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible();
});

test('the theme toggle switches and persists without a flash', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/es');
  const html = page.locator('html');
  await expect(html).toHaveClass(/\blight\b/);

  await page.getByRole('button', { name: 'Cambiar a modo oscuro' }).click();
  await expect(html).toHaveClass(/\bdark\b/);

  // The class must be there before hydration, set by the theme script.
  await page.reload({ waitUntil: 'commit' });
  await page.waitForLoadState('domcontentloaded');
  expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true);
  await expect(page.getByRole('button', { name: 'Cambiar a modo claro' })).toBeVisible();
});

test('the page logs no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto('/es');
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
});
