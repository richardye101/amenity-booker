import type { Page } from 'playwright';
import { autoLogin, onAuth } from './auth.ts';
import { BASE_URL } from './config.ts';
import type { Amenity, CurrentAmenity } from './types.ts';

export const CURRENT_APP_URL = `${BASE_URL}/amenity-reservation/resident?view=calendar`;
const SELECT_AMENITY_URL = `${BASE_URL}/amenity-reservation/resident/select-amenity`;


export function isCurrentAppUrl(url: string): boolean {
  try {
    return new URL(url).pathname.startsWith('/amenity-reservation/resident');
  } catch {
    return false;
  }
}

export function isLegacyAmenityId(id: string): boolean {
  return /^\d+$/.test(id);
}

export async function ensureCurrentApp(page: Page, log: (message: string) => void = () => {}): Promise<void> {
  await page.goto(CURRENT_APP_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});
  const deadline = Date.now() + 30_000;
  let loginAttempts = 0;

  while (Date.now() < deadline) {
    if (isCurrentAppUrl(page.url())) return;
    if (onAuth(page.url()) && loginAttempts < 2) {
      loginAttempts++;
      log(`current-app login: ${await autoLogin(page, log)}`);
    }
    await page.waitForTimeout(1_000);
  }

  throw new Error(`current BuildingLink app did not load (${page.url()})`);
}

export async function loadAmenities(page: Page): Promise<CurrentAmenity[]> {
  await ensureCurrentApp(page);
  await page.goto(SELECT_AMENITY_URL, { waitUntil: 'domcontentloaded' });
  await page.locator('a[href*="/amenities/"][href$="/request"]').first().waitFor({ state: 'visible', timeout: 20_000 });

  return page.locator('a[href*="/amenities/"][href$="/request"]').evaluateAll((links) => links.map((link) => {
    const anchor = link as HTMLAnchorElement;
    const id = anchor.href.match(/\/amenities\/([^/]+)\/request$/)?.[1];
    const name = (anchor.textContent || '').trim().split('\n')[0].replace(/^\./, '').trim();
    return id && name ? { id, name, requestPath: new URL(anchor.href).pathname } : null;
  }).filter((amenity): amenity is CurrentAmenity => amenity != null));
}

