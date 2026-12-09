import { expect, test, type Page } from '@playwright/test';
import { assertCleanTracker, attachRuntimeTrackers } from './testHelpers';

async function verifyDashboardScenarioSwitch(page: Page) {
  const overviewTable = page.getByRole('region', {
    name: 'Facility Inventory Overview Table',
  });
  await expect(overviewTable).toBeVisible();
  for (const fac of [
    'Facility A — Primary Health Clinic',
    'Facility B — District Health Hub',
    'Facility C — Sub-District Clinic',
  ]) {
    await expect(overviewTable.getByText(fac)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Extended' }).click();
  await expect(page.getByText(/Dashboard updated for extended scenario/i)).toBeVisible();
  await page.getByRole('button', { name: 'Table alternative' }).click();
  await expect(overviewTable.getByText('District General Hospital')).toBeVisible();
  await page.getByRole('button', { name: 'Challenge Example' }).click();
  await expect(page.getByText(/Dashboard updated for challenge scenario/i)).toBeVisible();
  await page.getByRole('button', { name: 'Table alternative' }).click();
  await expect(overviewTable.getByText('Facility A — Primary Health Clinic')).toBeVisible();
}

async function testDashboardFlow({ page }: { page: Page }) {
  const tracker = attachRuntimeTrackers(page);
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Supply Intelligence Dashboard', level: 1 })
  ).toBeVisible();
  await expect(page.getByTestId('facility-map-canvas')).toBeVisible();

  const marker = page.locator('.leaflet-marker-icon').first();
  await expect(marker).toBeVisible();
  await marker.click();
  await expect(page.locator('.leaflet-popup-content')).toBeVisible();

  await page.getByRole('button', { name: 'Table alternative' }).click();
  await verifyDashboardScenarioSwitch(page);
  assertCleanTracker(tracker);
}

async function uploadCsvAndVerify(page: Page, name: string, csv: string) {
  await page.getByLabel('Upload inventory CSV file').setInputFiles({
    name,
    mimeType: 'text/csv',
    buffer: Buffer.from(csv, 'utf-8'),
  });
}

async function testInventoryFlow({ page }: { page: Page }) {
  const tracker = attachRuntimeTrackers(page, [422]);
  await page.goto('/inventory');
  await expect(
    page.getByRole('heading', { name: 'Inventory Matrix & Batch Explorer', level: 1 })
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Facility by Medicine inventory matrix' })
  ).toBeVisible();

  await page
    .getByRole('button', { name: /Medicine X at Facility B — District Health Hub/i })
    .click();
  await expect(page.getByRole('heading', { name: /Medicine X — Facility B/i })).toBeVisible();
  await expect(page.getByText('BAT-BX-01')).toBeVisible();

  await uploadCsvAndVerify(
    page,
    'malicious.csv',
    'facility_id,medicine_id,batch_id,quantity,expiry_date\n=CMD|calc,MED-X,B-BAD,10,2027-06-01\n'
  );
  await expect(page.getByText('CSV upload failed')).toBeVisible();
  await expect(page.getByRole('alert').getByText(/formula injection/i)).toBeVisible();

  await uploadCsvAndVerify(
    page,
    'clinic_valid.csv',
    'facility_id,medicine_id,batch_id,quantity,expiry_date,received_date\nFAC-A,MED-X,UP-E2E-1,30,2027-06-01,2026-12-01\nFAC-B,MED-X,UP-E2E-2,80,2027-07-01,2026-12-01\n'
  );
  await expect(page.getByText(/uploaded successfully: 2 rows accepted/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Uploaded CSV' })).toBeVisible();
  await page.getByRole('button', { name: 'Challenge Example' }).click();
  assertCleanTracker(tracker);
}

async function testPredictionsFlow({ page }: { page: Page }) {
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

  await firstRow.click();
  await expect(page.getByRole('heading', { name: /Medicine X — Facility A/i })).toBeVisible();
  await expect(page.getByText('Historical Consumption Trend')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: /Medicine X — Facility A/i })).toBeHidden();

  await page.getByRole('tab', { name: /Stockout Predictions/i }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: /Expiry Risk/i })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Batches at Risk of Expiry')).toBeVisible();
  await expect(page.getByText('BAT-BX-01')).toBeVisible();
  assertCleanTracker(tracker);
}

test.describe.serial('MedSupply Core Views E2E', () => {
  test('Dashboard loads live data, renders facility map & table comparison, and switches scenarios', testDashboardFlow);
  test('Inventory page displays live matrix, drawer details, validates invalid CSV, and accepts valid CSV upload', testInventoryFlow);
  test('Predictions page ranks urgency, opens consumption trend drawer, and switches via keyboard to Expiry tab', testPredictionsFlow);
});

