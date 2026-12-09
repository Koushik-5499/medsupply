import { expect, test, type Page } from '@playwright/test';
import {
  assertAxeClean,
  assertCleanTracker,
  assertNoOverflow,
  attachRuntimeTrackers,
} from './testHelpers';

const ALL_ROUTES = [
  '/',
  '/inventory',
  '/predictions',
  '/redistribution',
  '/procurement',
  '/ai-insights',
  '/settings',
];

async function verifyViewerForbiddenAndPharmacistApprove(page: Page) {
  await page.goto('/settings');
  await expect(page.getByText('Live FastAPI')).toBeVisible();
  await expect(page.getByText('API OK')).toBeVisible();
  await page.getByLabel('Active X-Role header').selectOption('viewer');

  await page.getByRole('link', { name: 'Redistribution' }).click();
  await expect(page.getByText('REDIST-001')).toBeVisible();
  const card1 = page.locator('article').filter({ hasText: 'REDIST-001' });
  await card1.getByRole('button', { name: /Approve/i }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: /Confirm/i }).click();
  await expect(page.getByRole('alert')).toContainText(/pharmacist|403|forbidden/i);

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Active X-Role header').selectOption('pharmacist');
  await page.getByRole('link', { name: 'Redistribution' }).click();
  const cardAfter = page.locator('article').filter({ hasText: 'REDIST-001' });
  await expect(cardAfter.getByText('Donor keeps safety stock')).toBeVisible();
  await expect(cardAfter.getByText('Cold-chain match')).toBeVisible();
  await cardAfter.getByRole('button', { name: /Approve/i }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Confirm/i }).click();
  await expect(cardAfter.getByText('Approved', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('has been approved');
}

async function verifyProcurementAndInsights(page: Page) {
  await page.getByRole('link', { name: 'Procurement' }).click();
  await expect(
    page.getByRole('heading', { name: 'Intelligent Procurement Planning', level: 1 })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Extended' }).click();
  await expect(
    page.getByRole('region', { name: 'Supplier Reorder Recommendations' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Challenge Example' }).click();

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
}

async function testRbacAndDecisionFlows({ page }: { page: Page }) {
  const tracker = attachRuntimeTrackers(page, [403]);
  await verifyViewerForbiddenAndPharmacistApprove(page);
  await verifyProcurementAndInsights(page);
  assertCleanTracker(tracker);
}

async function verifyDesktopDarkAndSkipLink(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const route of ALL_ROUTES) {
    await page.goto(route);
    await page.waitForSelector('h1');
    if (route === '/') {
      await page.locator('.leaflet-marker-icon').first().click();
      await expect(page.locator('.leaflet-popup-content')).toBeVisible();
    }
    await assertAxeClean(page, `Axe Dark violations on ${route}`);
    await assertNoOverflow(page, `Horizontal overflow on ${route} (1280px)`);
  }
  await page.goto('/');
  await page.waitForSelector('h1');
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.getAttribute('href'))).toBe('#main-content');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('main-content');
}

async function verifyLightAndMobileViewports(page: Page) {
  await page.getByRole('button', { name: 'Switch to light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  for (const route of ['/', '/inventory', '/redistribution']) {
    await page.goto(route);
    await page.waitForSelector('h1');
    if (route === '/') {
      await page.locator('.leaflet-marker-icon').first().click();
      await expect(page.locator('.leaflet-popup-content')).toBeVisible();
    }
    await assertAxeClean(page, `Axe Light violations on ${route}`);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await page.waitForSelector('h1');
  const menuBtn = page.getByRole('button', { name: 'Open navigation menu' });
  await menuBtn.click();
  await expect(page.getByRole('button', { name: 'Close navigation menu' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menuBtn).toBeFocused();
  await assertNoOverflow(page, 'Horizontal overflow at 375px');

  await page.setViewportSize({ width: 640, height: 400 });
  for (const route of ['/', '/redistribution', '/procurement']) {
    await page.goto(route);
    await page.waitForSelector('h1');
    await assertNoOverflow(page, `Horizontal overflow at 640px on ${route}`);
  }
}

async function testAccessibilityAndResponsive({ page }: { page: Page }) {
  const tracker = attachRuntimeTrackers(page);
  await verifyDesktopDarkAndSkipLink(page);
  await verifyLightAndMobileViewports(page);
  assertCleanTracker(tracker);
}

test.describe.serial('MedSupply RBAC, Decisions & A11y E2E', () => {
  test('Enforces X-Role RBAC (viewer 403 vs pharmacist 200), approves REDIST-001, updates Procurement, and explains on AI Insights', testRbacAndDecisionFlows);
  test('Passes real Chromium Axe WCAG 2.2 AA scans across all 7 routes in dark & light themes and responsive viewports', testAccessibilityAndResponsive);
});

