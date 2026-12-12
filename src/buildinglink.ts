import type { Page } from 'playwright';
import { autoLogin, onAuth } from './auth.ts';
import { BASE_URL } from './config.ts';
import type { Amenity, AmenityMeta, CurrentAmenity } from './types.ts';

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

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

export function parseCurrentAmenityMeta(name: string, text: string, today = new Date()): AmenityMeta {
  const advanceText = text.match(/Reservations can be placed only for dates through [^.]+\.\s*(?:\([^)]+\))?/i)?.[0] || null;
  const date = advanceText?.match(/through ([A-Za-z]+) (\d{1,2}), (\d{4})/i);
  const month = date ? MONTHS.indexOf(date[1].toLowerCase()) : -1;
  const adEnd = date && month >= 0 ? [Number(date[3]), month + 1, Number(date[2])] : null;
  const offsetDays = adEnd ? Math.round((new Date(adEnd[0], adEnd[1] - 1, adEnd[2]).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000) : null;
  const ruleLabel = advanceText?.match(/\(([^)]+)\)/)?.[1] || null;
  const hours = text.match(/\b\d{1,2}:\d{2} [AP]M to \d{1,2}:\d{2} [AP]M(?: (?:the )?next day)?/i)?.[0] || null;
  const fixedSchedule = /Start and end times are fixed/i.test(text) || undefined;
  const reservationLimit = text.match(/Each (?:unit|resident) may reserve up to [^.]+\./i)?.[0] || null;
  const overlapLimit = text.match(/(?:No overlapping reservations allowed|Up to \d+ reservations may overlap at the same time)\.?/i)?.[0] || null;

  return {
    name,
    ruleType: offsetDays == null ? 'unknown' : 'fixed',
    offsetDays,
    opensRule: offsetDays == null ? 'unknown' : offsetDays <= 0 ? 'same day only' : `${offsetDays} day(s) ahead — opens 00:00 the night it enters the window`,
    ruleLabel,
    advanceText,
    hours,
    adEnd,
    ...(fixedSchedule ? { fixedSchedule } : {}),
    ...(reservationLimit ? { reservationLimit } : {}),
    ...(overlapLimit ? { overlapLimit } : {}),
    scrapedOn: `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`,
  };
}

export function reservationOutcome(status: string): 'booked' | 'requested' | 'failed' {
  if (/requested/i.test(status)) return 'requested';
  return /reserved|confirmed|approved/i.test(status) ? 'booked' : 'failed';
}

export function assertCurrentAmenityId(id: string): void {
  if (isLegacyAmenityId(id)) throw new Error(`legacy numeric amenity ID ${id}; re-add this booking from the current amenity list`);
}

export function matchesReservation(
  expected: { amenity: string; date: string; start: string },
  reservation: { amenity: string; startLocal: string; status: string },
): boolean {
  const start = `${expected.date}T${expected.start}`;
  return reservation.amenity === expected.amenity
    && reservation.startLocal.startsWith(start)
    && reservationOutcome(reservation.status) !== 'failed';
}

