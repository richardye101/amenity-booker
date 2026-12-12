import { chromium } from 'playwright';
import type { Page } from 'playwright';
import fs from 'fs';
import path from 'path';
import { BASE_URL, loadEnv, RUN_LOGS as LOG_DIR, USER_DATA_DIR } from './config.ts';
import { assertCurrentAmenityId, ensureCurrentApp, reservationOutcome } from './buildinglink.ts';
import type { ReserveResult } from './types.ts';

loadEnv();

const AMENITY_ID = process.env.AMENITY_ID || '';
const amenityName = process.env.AMENITY_NAME || '';
const CFG = {
  Y: Number(process.env.Y),
  MO: Number(process.env.MO),
  D: Number(process.env.D),
  fireAt: Number(process.env.FIRE_AT_MS || Date.now()),
  dryRun: process.env.DRY_RUN === '1',
  headless: process.env.HEADLESS === '1',
};
const primary = { start: process.env.START_TIME || '9:00 AM', end: process.env.END_TIME || '10:00 AM' };
const fallback = { start: process.env.FB_START_TIME || primary.start, end: process.env.FB_END_TIME || primary.end };
const targetDate = `${CFG.Y}-${String(CFG.MO + 1).padStart(2, '0')}-${String(CFG.D).padStart(2, '0')}`;
const requestUrl = `${BASE_URL}/amenity-reservation/resident/amenities/${AMENITY_ID}/request`;
const PARALLEL = parallelPageCount(process.env.PARALLEL || '1');

fs.mkdirSync(LOG_DIR, { recursive: true });
const runTag = process.env.RUN_TAG || `fast-${Date.now()}`;
const logFile = path.join(LOG_DIR, `${runTag}.log`);
const log = (message: string) => {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(line);
  try { fs.appendFileSync(logFile, line + '\n'); } catch {}
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function calendarMonthOffset(from: Date, target: { year: number; month: number }): number {
  return (target.year - from.getFullYear()) * 12 + target.month - from.getMonth();
}

export function findAvailableDayIndex(days: { text: string; disabled: boolean }[], targetDay: number): number {
  return days.findIndex((day) => !day.disabled && Number(day.text) === targetDay);
}

export function parallelPageCount(value: string): number {
  return Math.max(1, Number.parseInt(value, 10) || 1);
}

export function reservationResultFromCards(cards: string[], amenity: string, start: string): ReserveResult | null {
  const hasStart = new RegExp(`(?:^|\\s|·)${escape(start)}(?=$|\\s|·)`);
  const card = cards.find((text) => text.includes(amenity) && hasStart.test(text));
  if (!card) return null;
  const outcome = reservationOutcome(card);
  if (outcome === 'requested') return { booked: false, requested: true, message: 'Requested by BuildingLink' };
  return outcome === 'booked' ? { booked: true, message: `BOOKED ${start}` } : null;
}

async function screenshot(page: Page, name: string): Promise<void> {
  const file = path.join(LOG_DIR, `${runTag}-${name}.png`);
  await page.screenshot({ path: file }).catch(() => {});
  log(`screenshot: ${file}`);
}

async function openRequest(page: Page): Promise<void> {
  assertCurrentAmenityId(AMENITY_ID);
  await ensureCurrentApp(page, log);
  await page.goto(requestUrl, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('resident-request-reservation-day').first().waitFor({ state: 'visible', timeout: 20_000 });
}

async function chooseDate(page: Page): Promise<void> {
  const offset = calendarMonthOffset(new Date(), { year: CFG.Y, month: CFG.MO });
  const monthButton = page.getByLabel(offset < 0 ? 'Previous month' : 'Next month', { exact: true });
  for (let i = 0; i < Math.abs(offset); i++) await monthButton.click();

  const days = page.getByTestId('resident-request-reservation-day');
  const index = findAvailableDayIndex(await days.evaluateAll((buttons) => buttons.map((button) => ({
    text: (button.textContent || '').trim(),
    disabled: button.hasAttribute('disabled'),
  }))), CFG.D);
  if (index < 0) throw new Error(`configured date ${CFG.Y}-${String(CFG.MO + 1).padStart(2, '0')}-${String(CFG.D).padStart(2, '0')} is not available`);
  await days.nth(index).click();
}

async function chooseSlot(page: Page, slot: typeof primary): Promise<void> {
  await chooseDate(page);
  await page.getByTestId('resident-request-reservation-start-time').filter({ hasText: new RegExp(`^${escape(slot.start)}$`) }).first().click();
  await page.getByTestId('resident-request-reservation-end-time').filter({ hasText: new RegExp(`^${escape(slot.end)}$`) }).first().click();
  await page.getByTestId('resident-request-reservation-waiver-checkbox').click();
  await page.getByTestId('resident-request-reservation-save').waitFor({ state: 'visible', timeout: 10_000 });
}

async function submittedReservation(page: Page, slot: typeof primary): Promise<ReserveResult | null> {
  const view = page.getByText('View my reservations', { exact: true });
  if (await view.count()) await view.click();
  await page.getByTestId('resident-reservations-list').waitFor({ state: 'visible', timeout: 20_000 });

  const deadline = Date.now() + 20_000;
  const cards = page.getByTestId('resident-reservation-card');
  do {
    const result = reservationResultFromCards(await cards.allTextContents(), amenityName, slot.start);
    if (result) return result;
    await page.waitForTimeout(500);
  } while (Date.now() < deadline);
  return null;
}

async function submit(page: Page, slot: typeof primary): Promise<ReserveResult> {
  await chooseSlot(page, slot);
  if (CFG.dryRun) return { booked: true, message: `DRY RUN ${slot.start}–${slot.end} (not saved)` };
  await page.getByTestId('resident-request-reservation-save').click();
  await screenshot(page, 'after-save');
  const result = await submittedReservation(page, slot);
  return result || { booked: false, message: `NOT booked ${slot.start}–${slot.end}: reservation did not appear in BuildingLink` };
}

async function run(): Promise<void> {
  const result: ReserveResult = { booked: false, message: '' };
  log(`START current reservation target=${targetDate} primary=${primary.start}-${primary.end} parallel=${PARALLEL}`);
  try {
    assertCurrentAmenityId(AMENITY_ID);
    const ctx = await chromium.launchPersistentContext(USER_DATA_DIR, { headless: CFG.headless, viewport: { width: 1400, height: 950 } });
    try {
      const page = ctx.pages()[0] || await ctx.newPage();
      const pages = [page];
      for (let i = 1; i < PARALLEL; i++) pages.push(await ctx.newPage());
      await Promise.all(pages.map(openRequest));
      while (Date.now() < CFG.fireAt) await sleep(20);
      const attempts = await Promise.allSettled(pages.map((p) => submit(p, primary)));
      let submission = attempts.find((attempt): attempt is PromiseFulfilledResult<ReserveResult> =>
        attempt.status === 'fulfilled' && (attempt.value.booked || Boolean(attempt.value.requested)),
      )?.value ?? attempts.find((attempt): attempt is PromiseFulfilledResult<ReserveResult> => attempt.status === 'fulfilled')?.value
        ?? { booked: false, message: 'all parallel booking attempts failed' };
      if (!submission.booked && !submission.requested && (fallback.start !== primary.start || fallback.end !== primary.end)) {
        await openRequest(page);
        submission = await submit(page, fallback);
      }
      Object.assign(result, submission);
    } finally {
      await ctx.close();
    }
  } catch (error) {
    result.message = String((error as Error).message || error);
    log(`ERROR: ${result.message}`);
  }
  log(`RESERVE_RESULT ${JSON.stringify(result)}`);
  process.exit(result.booked || result.requested ? 0 : 1);
}

if (process.argv[1]?.endsWith('reserve.ts')) run();
