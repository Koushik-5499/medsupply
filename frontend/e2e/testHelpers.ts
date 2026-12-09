import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

function stripTrailingSlashes(url: string | undefined): string | undefined {
  if (!url) return undefined;
  let end = url.length;
  while (end > 0 && url.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return url.slice(0, end);
}

const externalTarget = stripTrailingSlashes(process.env.E2E_TARGET_URL);
const BACKEND_ORIGIN = externalTarget ?? 'http://127.0.0.1:18000';
const FRONTEND_ORIGIN = externalTarget ?? 'http://127.0.0.1:15173';

export interface RuntimeTracker {
  consoleErrors: string[];
  pageErrors: string[];
  unexpectedNetworkFailures: string[];
}

function trackFailedRequest(page: Page, tracker: RuntimeTracker): void {
  page.on('requestfailed', (req) => {
    const url = req.url();
    const errorText = req.failure()?.errorText ?? 'unknown';
    if (errorText === 'net::ERR_ABORTED') return;
    if (url.startsWith(BACKEND_ORIGIN) || url.startsWith(FRONTEND_ORIGIN)) {
      tracker.unexpectedNetworkFailures.push(
        `requestfailed ${req.method()} ${url}: ${errorText}`
      );
    }
  });
}

function trackErrorResponse(
  page: Page,
  tracker: RuntimeTracker,
  allowApiStatusCodes: number[]
): void {
  page.on('response', (res) => {
    const url = res.url();
    if (url.includes('tile.openstreetmap.org')) {
      if (res.status() === 403) {
        tracker.unexpectedNetworkFailures.push(`403 Blocked OSM tile ${url}`);
      }
      return;
    }
    if (!url.startsWith(BACKEND_ORIGIN) && !url.startsWith(FRONTEND_ORIGIN)) return;
    const status = res.status();
    if (status >= 400 && !allowApiStatusCodes.includes(status)) {
      tracker.unexpectedNetworkFailures.push(
        `${status} ${res.request().method()} ${url}`
      );
    }
  });
}

export function attachRuntimeTrackers(
  page: Page,
  allowApiStatusCodes: number[] = []
): RuntimeTracker {
  const tracker: RuntimeTracker = {
    consoleErrors: [],
    pageErrors: [],
    unexpectedNetworkFailures: [],
  };
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const isAllowed = allowApiStatusCodes.some((c) => text.includes(String(c)));
    if (!isAllowed && !text.includes('openstreetmap.org')) {
      tracker.consoleErrors.push(text);
    }
  });
  page.on('pageerror', (err) => {
    tracker.pageErrors.push(err.message);
  });
  trackFailedRequest(page, tracker);
  trackErrorResponse(page, tracker, allowApiStatusCodes);
  return tracker;
}

export function assertCleanTracker(tracker: RuntimeTracker): void {
  expect(tracker.pageErrors, 'Uncaught page errors').toEqual([]);
  expect(
    tracker.unexpectedNetworkFailures,
    'Unexpected API/asset network failures'
  ).toEqual([]);
  expect(tracker.consoleErrors, 'Browser console errors').toEqual([]);
}

export async function assertAxeClean(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations, label).toEqual([]);
}

export async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const ok = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 2
  );
  expect(ok, label).toBe(true);
}

