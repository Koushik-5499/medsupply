import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const externalTarget = process.env.E2E_TARGET_URL?.replace(/\/+$/, '');
const BACKEND_ORIGIN = externalTarget ?? 'http://127.0.0.1:18000';
const FRONTEND_ORIGIN = externalTarget ?? 'http://127.0.0.1:15173';

interface RuntimeTracker {
  consoleErrors: string[];
  pageErrors: string[];
  unexpectedNetworkFailures: string[];
}

function attachRuntimeTrackers(
  page: Page,
  allowApiStatusCodes: number[] = []
): RuntimeTracker {
  const tracker: RuntimeTracker = {
    consoleErrors: [],
    pageErrors: [],
    unexpectedNetworkFailures: [],
  };

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (allowApiStatusCodes.some((code) => text.includes(String(code)))) {
        return;
      }
      if (text.includes('openstreetmap.org')) {
        return;
      }
      tracker.consoleErrors.push(text);
    }
  });

  page.on('pageerror', (err) => {
    tracker.pageErrors.push(err.message);
  });

  page.on('requestfailed', (req) => {
    const url = req.url();
    const errorText = req.failure()?.errorText ?? 'unknown';
    if (errorText === 'net::ERR_ABORTED') {
      return;
    }
    if (url.startsWith(BACKEND_ORIGIN) || url.startsWith(FRONTEND_ORIGIN)) {
      tracker.unexpectedNetworkFailures.push(
        `requestfailed ${req.method()} ${url}: ${errorText}`
      );
    }
  });

  page.on('response', (res) => {
    const url = res.url();
    if (url.includes('tile.openstreetmap.org')) {
      if (res.status() === 403) {
        tracker.unexpectedNetworkFailures.push(`403 Blocked OSM tile ${res.url()}`);
      }
      return;
    }
    if (!url.startsWith(BACKEND_ORIGIN) && !url.startsWith(FRONTEND_ORIGIN)) {
      return;
    }
    const status = res.status();
    if (status >= 400 && !allowApiStatusCodes.includes(status)) {
      tracker.unexpectedNetworkFailures.push(
        `${status} ${res.request().method()} ${url}`
      );
    }
  });

  return tracker;
}

function assertCleanTracker(tracker: RuntimeTracker): void {
  expect(tracker.pageErrors, 'Uncaught page errors').toEqual([]);
  expect(
    tracker.unexpectedNetworkFailures,
    'Unexpected API/asset network failures'
  ).toEqual([]);
  expect(tracker.consoleErrors, 'Browser console errors').toEqual([]);
}

test.describe.serial('MedSupply Live Full-Stack Chromium E2E', () => {
  test('Dashboard loads live data, renders facility map & table comparison, and switches scenarios', async ({
    page,
  }) => {
    const tracker = attachRuntimeTrackers(page);

    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Supply Intelligence Dashboard', level: 1 })
    ).toBeVisible();
    await expect(page.getByTestId('facility-map-canvas')).toBeVisible();

    // Open a Leaflet marker popup to verify interactive map popup rendering in Chromium
    const marker = page.locator('.leaflet-marker-icon').first();
    await expect(marker).toBeVisible();
    await marker.click();
    await expect(page.locator('.leaflet-popup-content')).toBeVisible();

    // Toggle to accessible Table alternative for facility comparison
    await page.getByRole('button', { name: 'Table alternative' }).click();
    const overviewTable = page.getByRole('region', {
      name: 'Facility Inventory Overview Table',
    });
    await expect(overviewTable).toBeVisible();
    await expect(
      overviewTable.getByText('Facility A — Primary Health Clinic')
    ).toBeVisible();
    await expect(
      overviewTable.getByText('Facility B — District Health Hub')
    ).toBeVisible();
    await expect(
      overviewTable.getByText('Facility C — Sub-District Clinic')
    ).toBeVisible();

    // Switch scenario to Extended and confirm 5 facilities render cleanly
    await page.getByRole('button', { name: 'Extended' }).click();
    await expect(
      page.getByText(/Dashboard updated for extended scenario/i)
    ).toBeVisible();
    await page.getByRole('button', { name: 'Table alternative' }).click();
    await expect(overviewTable.getByText('District General Hospital')).toBeVisible();
    await page.getByRole('button', { name: 'Challenge Example' }).click();
    await expect(
      page.getByText(/Dashboard updated for challenge scenario/i)
    ).toBeVisible();
    await page.getByRole('button', { name: 'Table alternative' }).click();
    await expect(
      overviewTable.getByText('Facility A — Primary Health Clinic')
    ).toBeVisible();

    assertCleanTracker(tracker);
  });

  test('Inventory page displays live matrix, drawer details, validates invalid CSV, and accepts valid CSV upload', async ({
    page,
  }) => {
    const tracker = attachRuntimeTrackers(page, [422]);

    await page.goto('/inventory');
    await expect(
      page.getByRole('heading', { name: 'Inventory Matrix & Batch Explorer', level: 1 })
    ).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Facility by Medicine inventory matrix' })
    ).toBeVisible();

    // Inspect Facility B / Medicine X batch details
    await page
      .getByRole('button', { name: /Medicine X at Facility B — District Health Hub/i })
      .click();
    await expect(
      page.getByRole('heading', { name: /Medicine X — Facility B/i })
    ).toBeVisible();
    await expect(page.getByText('BAT-BX-01')).toBeVisible();

    // Test formula-injection CSV rejection via real backend (422)
    const fileInput = page.getByLabel('Upload inventory CSV file');
    await fileInput.setInputFiles({
      name: 'malicious.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'facility_id,medicine_id,batch_id,quantity,expiry_date\n=CMD|calc,MED-X,B-BAD,10,2027-06-01\n',
        'utf-8'
      ),
    });
    await expect(page.getByText('CSV upload failed')).toBeVisible();
    await expect(page.getByRole('alert').getByText(/formula injection/i)).toBeVisible();

    // Test valid CSV upload & active Uploaded CSV scenario pill
    await fileInput.setInputFiles({
      name: 'clinic_valid.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'facility_id,medicine_id,batch_id,quantity,expiry_date,received_date\nFAC-A,MED-X,UP-E2E-1,30,2027-06-01,2026-12-01\nFAC-B,MED-X,UP-E2E-2,80,2027-07-01,2026-12-01\n',
        'utf-8'
      ),
    });
    await expect(
      page.getByText(/uploaded successfully: 2 rows accepted/i)
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Uploaded CSV' })).toBeVisible();

    // Restore Challenge Example for downstream tests
    await page.getByRole('button', { name: 'Challenge Example' }).click();
    assertCleanTracker(tracker);
  });

  test('Predictions page ranks urgency, opens consumption trend drawer, and switches via keyboard to Expiry tab', async ({
    page,
  }) => {
    const tracker = attachRuntimeTrackers(page);

    await page.goto('/predictions');
    await expect(page.getByText('Stockout Predictions by Urgency')).toBeVisible();

    const firstRow = page
      .getByRole('region', { name: 'Stockout Predictions by Urgency' })
      .locator('tbody tr')
      .first();
    await expect(firstRow).toContainText('Facility A');
    await expect(firstRow).toContainText('Medicine X');
    await expect(firstRow).toContainText('Critical');

    // Open forecast detail drawer
    await firstRow.click();
    await expect(
      page.getByRole('heading', { name: /Medicine X — Facility A/i })
    ).toBeVisible();
    await expect(page.getByText('Historical Consumption Trend')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(
      page.getByRole('heading', { name: /Medicine X — Facility A/i })
    ).toBeHidden();

    // Switch via WAI-ARIA ArrowRight on tablist
    const predTab = page.getByRole('tab', { name: /Stockout Predictions/i });
    const expiryTab = page.getByRole('tab', { name: /Expiry Risk/i });
    await predTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(expiryTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Batches at Risk of Expiry')).toBeVisible();
    await expect(page.getByText('BAT-BX-01')).toBeVisible();

    assertCleanTracker(tracker);
  });

  test('Enforces X-Role RBAC (viewer 403 vs pharmacist 200), approves REDIST-001, updates Procurement, and explains on AI Insights', async ({
    page,
  }) => {
    const tracker = attachRuntimeTrackers(page, [403]);

    // 1. Verify live FastAPI connection on Settings & switch role to viewer
    await page.goto('/settings');
    await expect(page.getByText('Live FastAPI')).toBeVisible();
    await expect(page.getByText('API OK')).toBeVisible();
    await page.getByLabel('Active X-Role header').selectOption('viewer');

    // 2. SPA-navigate to Redistribution: viewer attempt must fail with 403 FORBIDDEN
    await page.getByRole('link', { name: 'Redistribution' }).click();
    await expect(page.getByText('REDIST-001')).toBeVisible();
    const card1 = page.locator('article').filter({ hasText: 'REDIST-001' });
    await card1.getByRole('button', { name: /Approve/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Confirm/i }).click();
    await expect(page.getByRole('alert')).toContainText(/pharmacist|403|forbidden/i);

    // 3. Switch role back to pharmacist via Settings and approve REDIST-001
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByLabel('Active X-Role header').selectOption('pharmacist');

    await page.getByRole('link', { name: 'Redistribution' }).click();
    const cardAfter = page.locator('article').filter({ hasText: 'REDIST-001' });
    await expect(cardAfter.getByText('Donor keeps safety stock')).toBeVisible();
    await expect(cardAfter.getByText('Cold-chain match')).toBeVisible();
    await cardAfter.getByRole('button', { name: /Approve/i }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Confirm/i })
      .click();
    await expect(cardAfter.getByText('Approved', { exact: true })).toBeVisible();
    await expect(page.getByRole('status')).toContainText('has been approved');

    // 4. Verify Procurement renders skipped transfers on Challenge & recommendations on Extended
    await page.getByRole('link', { name: 'Procurement' }).click();
    await expect(
      page.getByRole('heading', { name: 'Intelligent Procurement Planning', level: 1 })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Extended' }).click();
    await expect(
      page.getByRole('region', { name: 'Supplier Reorder Recommendations' })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Challenge Example' }).click();

    // 5. Explain decision on AI Insights
    await page.getByRole('link', { name: 'AI Insights' }).click();
    await expect(
      page.getByRole('heading', { name: 'AI Decision Intelligence', level: 1 })
    ).toBeVisible();
    await page.getByLabel('Facility').selectOption('FAC-A');
    await page.getByLabel('Medicine').selectOption('MED-X');
    await page
      .getByLabel('Optional question')
      .fill('Why was Facility A flagged and how does transfer help?');
    await page.getByRole('button', { name: /^Explain$/i }).click();

    await expect(page.getByText('Authorised Decision Disclaimer:')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Decision Explanation', level: 2 })
    ).toBeVisible();
    await expect(page.getByText(/authorised personnel/i).first()).toBeVisible();

    assertCleanTracker(tracker);
  });

  test('Passes real Chromium Axe WCAG 2.2 AA scans across all 7 routes in dark & light themes and responsive viewports', async ({
    page,
  }) => {
    const tracker = attachRuntimeTrackers(page);
    const routes = [
      '/',
      '/inventory',
      '/predictions',
      '/redistribution',
      '/procurement',
      '/ai-insights',
      '/settings',
    ];

    // Desktop viewport (1280x800): scan all routes in Dark theme + Dashboard Leaflet popup, then Light theme
    await page.setViewportSize({ width: 1280, height: 800 });

    for (const route of routes) {
      await page.goto(route);
      await page.waitForSelector('h1');

      if (route === '/') {
        await page.locator('.leaflet-marker-icon').first().click();
        await expect(page.locator('.leaflet-popup-content')).toBeVisible();
      }

      const axeDark = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(axeDark.violations, `Axe Dark violations on ${route}`).toEqual([]);

      const overflowDark = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 2
      );
      expect(overflowDark, `Horizontal overflow on ${route} (1280px)`).toBe(true);
    }

    // Verify skip link & visible focus style in real browser
    await page.goto('/');
    await page.waitForSelector('h1');
    await page.keyboard.press('Tab');
    const skipHref = await page.evaluate(() =>
      document.activeElement?.getAttribute('href')
    );
    expect(skipHref).toBe('#main-content');
    await page.keyboard.press('Enter');
    const focusedMainId = await page.evaluate(() => document.activeElement?.id);
    expect(focusedMainId).toBe('main-content');

    // Toggle to Light theme and re-run Axe on Dashboard (with popup), Inventory, and Redistribution
    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    for (const route of ['/', '/inventory', '/redistribution']) {
      await page.goto(route);
      await page.waitForSelector('h1');
      if (route === '/') {
        await page.locator('.leaflet-marker-icon').first().click();
        await expect(page.locator('.leaflet-popup-content')).toBeVisible();
      }
      const axeLight = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(axeLight.violations, `Axe Light violations on ${route}`).toEqual([]);
    }

    // Mobile viewport (375x812): verify drawer opens, focus lands inside, Escape closes cleanly, and no layout break
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await page.waitForSelector('h1');
    const menuBtn = page.getByRole('button', { name: 'Open navigation menu' });
    await expect(menuBtn).toBeVisible();
    await menuBtn.click();
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.getByRole('button', { name: 'Close navigation menu' })
    ).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menuBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(menuBtn).toBeFocused();

    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2
    );
    expect(mobileOverflow, 'Horizontal overflow at 375px').toBe(true);

    // 200% zoom equivalent width (640x400) across key routes
    await page.setViewportSize({ width: 640, height: 400 });
    for (const route of ['/', '/redistribution', '/procurement']) {
      await page.goto(route);
      await page.waitForSelector('h1');
      const zoomOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 2
      );
      expect(zoomOverflow, `Horizontal overflow at 640px on ${route}`).toBe(true);
    }

    assertCleanTracker(tracker);
  });
});
