import { chromium } from 'playwright';
import type { Page } from 'playwright';
import fs from 'fs';
import path from 'path';
import { BASE_URL, loadEnv, RUN_LOGS as LOG_DIR, USER_DATA_DIR } from './config.ts';
import { assertCurrentAmenityId, ensureCurrentApp } from './buildinglink.ts';
import type { ReserveResult } from './types.ts';

loadEnv();

const AMENITY_ID = process.env.AMENITY_ID || '';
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

async function chooseSlot(page: Page, slot: typeof primary): Promise<void> {
  const day = page.locator('[data-testid="resident-request-reservation-day"]:not([disabled])').filter({ hasText: new RegExp(`^${CFG.D}$`) }).first();
  await day.click();
  await page.getByTestId('resident-request-reservation-start-time').filter({ hasText: new RegExp(`^${escape(slot.start)}$`) }).first().click();
  await page.getByTestId('resident-request-reservation-end-time').filter({ hasText: new RegExp(`^${escape(slot.end)}$`) }).first().click();
  await page.getByTestId('resident-request-reservation-waiver-checkbox').click();
  await page.getByTestId('resident-request-reservation-save').waitFor({ state: 'visible', timeout: 10_000 });
}

async function submit(page: Page, slot: typeof primary): Promise<ReserveResult> {
  await chooseSlot(page, slot);
  if (CFG.dryRun) return { booked: true, message: `DRY RUN ${slot.start}–${slot.end} (not saved)` };
  await page.getByTestId('resident-request-reservation-save').click();
  await page.waitForTimeout(2_000);
  await screenshot(page, 'after-save');
  const text = await page.locator('body').innerText().catch(() => '');
  if (/requested/i.test(text)) return { booked: false, requested: true, message: 'Requested by BuildingLink' };
  if (/success|confirmed|reservation saved|reservation created/i.test(text)) return { booked: true, message: `BOOKED ${slot.start}–${slot.end}` };
  return { booked: false, message: `NOT booked ${slot.start}–${slot.end}: ${text.replace(/\s+/g, ' ').slice(0, 240)}` };
}

async function run(): Promise<void> {
  const result: ReserveResult = { booked: false, message: '' };
  log(`START current reservation target=${targetDate} primary=${primary.start}-${primary.end}`);
  try {
    assertCurrentAmenityId(AMENITY_ID);
    const ctx = await chromium.launchPersistentContext(USER_DATA_DIR, { headless: CFG.headless, viewport: { width: 1400, height: 950 } });
    try {
      const page = ctx.pages()[0] || await ctx.newPage();
      await openRequest(page);
      while (Date.now() < CFG.fireAt) await sleep(20);
      let submission = await submit(page, primary);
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
