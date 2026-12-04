import { test, expect, type Page } from '@playwright/test';

const CHECKED_PAGES = ['/', '/catalog', '/weekly-menu', '/markets', '/faq', '/policies', '/terms', '/contact', '/checkout'];
const isLoopback = ['localhost', '127.0.0.1'].includes(new URL(process.env.BASE_URL!).hostname);
const checkStorefrontRevamp = process.env.STOREFRONT_REVAMP === '1';
const check3DPilot = process.env.PRODUCT_3D_PILOT === '1';

async function openWithCart(page: Page, marketExclusive = false) {
  await page.addInitScript((exclusive) => {
    if (sessionStorage.getItem('qa-cart-seeded')) return;
    sessionStorage.setItem('qa-cart-seeded', '1');
    localStorage.setItem('tog_cart_engine_v1', JSON.stringify([{
      id: 'qa-calm-waters',
      productId: 'qa-calm-waters',
      variationId: 'qa-calm-waters-16oz',
      slug: 'calm-waters',
      name: 'Calm Waters',
      image: '/images/product-image-unavailable.svg',
      size: '16 oz',
      price: 11.99,
      priceCents: 1199,
      quantity: 1,
      marketExclusive: exclusive,
    }]));
  }, marketExclusive);
  await page.goto('/checkout');
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tog_cookie_consent', 'declined'));
});

test('primary navigation separates the ordinary store from market preorders', async ({ page }) => {
  await page.goto('/');
  const mobileMenu = page.getByRole('button', { name: 'Open menu' });
  const mobile = await mobileMenu.isVisible();
  if (mobile) await mobileMenu.click();
  const nav = page.getByRole('navigation', { name: mobile ? 'Mobile navigation' : 'Main navigation', exact: true });
  await expect(nav.getByRole('link', { name: 'Order for Yourself', exact: true })).toHaveAttribute('href', '/catalog');
  await expect(nav.getByRole('link', { name: 'Market Preorders', exact: true })).toHaveAttribute('href', '/weekly-menu');
  await expect(page.getByText('Orders fulfilled in Georgia only.', { exact: false }).first()).toBeVisible();
});

test('public pages load with usable content and no crashes', async ({ page }) => {
  const jsErrors: string[] = [];
  page.on('pageerror', (error) => jsErrors.push(error.message));
  for (const path of CHECKED_PAGES) {
    const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
    expect(response?.status(), path).toBe(200);
    await expect(page.locator('body')).not.toBeEmpty();
    const tooWide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 3);
    expect(tooWide, `Horizontal overflow on ${path}`).toBe(false);
  }
  expect(jsErrors, 'Uncaught browser errors').toEqual([]);
});

test('catalog provides the regular shopping path independently of market reservation', async ({ page }) => {
  await page.goto('/catalog');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('No market visit required for eligible orders')).toBeVisible();
  await expect(page.locator('[data-product]').first()).toBeVisible();
});

test('Georgia shipping and contact survive refresh through review', async ({ page }) => {
  await openWithCart(page);
  await page.getByRole('button', { name: 'Continue to Details' }).click();
  await page.locator('#firstName').fill('Checkout');
  await page.locator('#lastName').fill('QA');
  await page.locator('#email').fill('qa@example.invalid');
  await page.getByText('Save my information', { exact: false }).click();
  await page.locator('#ship-street').fill('123 Example Street');
  await page.locator('#ship-city').fill('Atlanta');
  await page.locator('#ship-zip').fill('30303');
  await page.locator('#standard').click();

  await page.reload();
  await page.getByRole('button', { name: 'Continue to Details' }).click();
  await expect(page.locator('#firstName')).toHaveValue('Checkout');
  await expect(page.locator('#email')).toHaveValue('qa@example.invalid');
  await expect(page.locator('#ship-city')).toHaveValue('Atlanta');
  await expect(page.locator('#standard')).toHaveAttribute('data-state', 'checked');
  await page.getByRole('button', { name: 'Continue to Review' }).click();
  await expect(page.getByRole('heading', { name: 'Review your order request' })).toBeVisible();
  await expect(page.getByText('Georgia shipping review · Atlanta, GA')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Submit order request — no payment' })).toBeDisabled();
});

test('empty cart cannot masquerade as a completed checkout', async ({ page }) => {
  await page.goto('/checkout');
  await expect(page.getByRole('heading', { name: 'Review your cart' })).toBeVisible();
  await expect(page.getByText('Your cart is empty', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to Details' })).toBeDisabled();
});

test('obsolete payment-link endpoint is disabled', async ({ request }) => {
  const response = await request.get('/api/payments/square');
  if (process.env.STOREFRONT_READ_ONLY === '1') {
    expect(response.status()).toBe(403);
    expect((await response.json()).code).toBe('STOREFRONT_PREVIEW_READ_ONLY');
  } else {
    expect(response.status()).toBe(410);
    expect((await response.json()).code).toBe('LEGACY_SQUARE_CHECKOUT_RETIRED');
  }
});

test('out-of-state order is rejected before persistence', async ({ request }) => {
  test.skip(!isLoopback || process.env.STOREFRONT_READ_ONLY === '1', 'POST probes run only on the isolated loopback server.');
  const response = await request.post('/api/orders/create', {
    headers: { 'idempotency-key': 'qa-isolated-georgia-admission' },
    data: {
      customer: { name: 'Site QA', email: 'no-order@example.invalid' },
      cart: [{ id: 'qa-nonexistent-product', quantity: 1 }],
      fulfillmentType: 'shipping',
      shippingAddress: { street: '123 Test Street', city: 'New York', state: 'NY', zip: '10001' },
      shippingMethod: 'standard',
    },
  });
  expect(response.status()).toBe(422);
  expect((await response.json()).code).toBe('GEORGIA_ONLY');
});

test.describe('Redesigned storefront', () => {
  test.skip(!checkStorefrontRevamp, 'Run against the storefront revamp.');

  test('market-only cart links to Serenbe and disables Browns Mill checkout', async ({ page }) => {
    await openWithCart(page, true);
    await expect(page.getByRole('link', { name: 'Browse Serenbe market preorders' })).toHaveAttribute('href', '/weekly-menu');
    await expect(page.getByRole('button', { name: 'Continue to Details' })).toBeDisabled();
    await expect(page.getByRole('button', { name: /Scheduled pickup/ })).toHaveCount(0);
  });

  test('ordinary cart can select Browns Mill scheduled pickup', async ({ page }) => {
    await openWithCart(page);
    await page.getByRole('button', { name: 'Continue to Details' }).click();
    await page.getByRole('button', { name: /Scheduled pickup/ }).click();
    await expect(page.getByText('Request a Monday 12–5 PM pickup', { exact: false })).toBeVisible();
  });

  test('listed ingredients refine results and failed lookup recovers', async ({ page }) => {
    await page.goto('/catalog');
    const cards = page.locator('[data-product]');
    await expect(cards.first()).toBeVisible();
    const count = await cards.count();
    const pineapple = page.getByRole('button', { name: 'Pineapple', exact: true });
    await pineapple.click();
    await expect(pineapple).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => cards.count()).toBeLessThan(count);
    await expect(cards.first()).toBeVisible();
    await page.getByRole('searchbox').fill('zz-no-such-product');
    await expect(page.getByText('No matching products yet.')).toBeVisible();
    await page.getByRole('button', { name: 'Show All Products' }).click();
    await expect(cards).toHaveCount(count);
  });

  test('tasting selection, photo enlargement and product preselection work', async ({ page }) => {
    await page.goto('/');
    const counter = page.getByRole('region', { name: 'Tasting counter' });
    await counter.getByRole('button', { name: 'SuppleMint' }).click();
    await expect(counter.getByRole('link', { name: 'View SuppleMint' })).toHaveAttribute('href', '/product/supplemint');
    await expect(counter.getByRole('img', { name: /SuppleMint bottle/ })).toBeVisible();

    await page.goto('/product/kissed-by-gods');
    const enlarge = page.getByRole('button', { name: 'Enlarge Kissed by Gods photo' });
    await expect(enlarge).toBeVisible();
    await expect.poll(() => enlarge.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await enlarge.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Kissed by Gods' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(enlarge).toBeFocused();
    await expect(page.locator('a[href="/order-request?product=kissed-by-gods"]').first()).toBeVisible();
  });

  test('missing photo is replaced by a product illustration', async ({ page }) => {
    await page.route('**/_next/image?**', (route) => route.abort());
    await page.goto('/product/kissed-by-gods');
    await expect(page.locator('[data-product-visual-mode="flavor-art"]').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Kissed by Gods', exact: true })).toBeVisible();
  });

  test('3D study loads on demand and rotates with the keyboard controls', async ({ page }) => {
    test.skip(!check3DPilot, 'Run against the isolated packaging-study preview.');
    const requests: string[] = [];
    page.on('request', (request) => { if (request.url().includes('.glb')) requests.push(request.url()); });
    await page.goto('/product/kissed-by-gods');
    const toggle = page.getByRole('button', { name: 'View 3D packaging study' });
    await expect(toggle).toBeVisible();
    expect(requests).toEqual([]);
    await toggle.click();
    await expect(page.getByText('Dimensions, cap and label artwork are pending merchant review.', { exact: false })).toBeVisible({ timeout: 25_000 });
    expect(requests).toHaveLength(1);
    const model = page.locator('model-viewer');
    const camera = () => model.evaluate((element) => (element as any).getCameraOrbit().theta as number);
    const before = await camera();
    const rotate = page.getByRole('button', { name: 'Rotate right' });
    await rotate.focus();
    await page.keyboard.press('Enter');
    await expect.poll(camera).not.toBeCloseTo(before);
    await page.getByRole('button', { name: 'Show product photo' }).click();
    await expect(page.getByRole('button', { name: 'Enlarge Kissed by Gods photo' })).toBeVisible();
  });

  test('model-load failure restores the original photo and purchase entry', async ({ page }) => {
    test.skip(!check3DPilot, 'Run against the isolated packaging-study preview.');
    await page.route('**/*.glb', (route) => route.abort());
    await page.goto('/product/kissed-by-gods');
    await page.getByRole('button', { name: 'View 3D packaging study' }).click();
    await expect(page.getByText('The 3D view is unavailable', { exact: false })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Enlarge Kissed by Gods photo' })).toBeVisible();
    await expect(page.locator('a[href="/order-request?product=kissed-by-gods"]').first()).toBeVisible();
  });
});
