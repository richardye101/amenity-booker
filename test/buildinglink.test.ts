import assert from 'node:assert/strict';
import test from 'node:test';
import { queueStatusForResult, type ReserveResult } from '../src/types.ts';
import { assertCurrentAmenityId, ensureCurrentApp, isCurrentAppUrl, isLegacyAmenityId, loadAmenities, matchesReservation, parseCurrentAmenityMeta, reservationOutcome } from '../src/buildinglink.ts';
import { calendarMonthOffset, findAvailableDayIndex, parallelPageCount, reservationResultFromCards } from '../src/reserve.ts';

test('recognizes the current app after an auth redirect', () => {
  assert.equal(isCurrentAppUrl('https://auth.buildinglink.com/Account/Login'), false);
  assert.equal(isCurrentAppUrl('https://harbourviewresidents.buildinglink.com/amenity-reservation/resident?view=calendar'), true);
});

test('rejects legacy numeric amenity IDs', () => {
  assert.equal(isLegacyAmenityId('61232'), true);
  assert.equal(isLegacyAmenityId('a8319ade-c7d1-4fd5-8b95-d9bbecb3d2de'), false);
});


test('waits for the current app after an auth redirect', async () => {
  let reads = 0;
  const page = {
    goto: async () => {},
    url: () => reads++ === 0 ? 'https://auth.buildinglink.com/Account/Login' : 'https://harbourviewresidents.buildinglink.com/amenity-reservation/resident?view=calendar',
    waitForTimeout: async () => {},
  };

  await ensureCurrentApp(page as never);
});

test('discovers current UUID amenity links', async () => {
  const page = {
    goto: async () => {},
    url: () => 'https://harbourviewresidents.buildinglink.com/amenity-reservation/resident?view=calendar',
    locator: () => ({
      first: () => ({ waitFor: async () => {} }),
      evaluateAll: async (fn: (links: unknown[]) => unknown) => fn([{ href: 'https://harbourviewresidents.buildinglink.com/amenity-reservation/resident/amenities/a8319ade-c7d1-4fd5-8b95-d9bbecb3d2de/request', textContent: 'Basketball Court\nShared amenity' }]),
    }),
  };

  assert.deepEqual(await loadAmenities(page as never), [{
    id: 'a8319ade-c7d1-4fd5-8b95-d9bbecb3d2de',
    name: 'Basketball Court',
    requestPath: '/amenity-reservation/resident/amenities/a8319ade-c7d1-4fd5-8b95-d9bbecb3d2de/request',
  }]);
});

test('parses current amenity windows into UUID metadata', () => {
  const meta = parseCurrentAmenityMeta('Basketball Court', 'Reservations can be placed only for dates through December 12, 2026. (Up to 0 weeks ahead) Hours of operation Saturday 6:00 AM to 12:00 AM', new Date(2026, 11, 11));

  assert.deepEqual(meta, {
    name: 'Basketball Court',
    ruleType: 'fixed',
    offsetDays: 1,
    opensRule: '1 day(s) ahead — opens 00:00 the night it enters the window',
    ruleLabel: 'Up to 0 weeks ahead',
    advanceText: 'Reservations can be placed only for dates through December 12, 2026. (Up to 0 weeks ahead)',
    hours: '6:00 AM to 12:00 AM',
    adEnd: [2026, 12, 12],
    scrapedOn: '2026-12-11',
  });
});

test('maps a current requested reservation to a terminal requested outcome', () => {
  assert.equal(reservationOutcome('Requested'), 'requested');
  assert.equal(reservationOutcome('Reserved'), 'booked');
});

test('rejects a legacy booking before browser launch', () => {
  assert.throws(() => assertCurrentAmenityId('61232'), /legacy numeric amenity ID/);
  assert.doesNotThrow(() => assertCurrentAmenityId('a8319ade-c7d1-4fd5-8b95-d9bbecb3d2de'));
});

test('requires the submitted reservation to appear in the current list', () => {
  assert.equal(matchesReservation({ amenity: 'Basketball Court', date: '2026-12-12', start: '09:00' }, { amenity: 'Basketball Court', startLocal: '2026-12-12T09:00:00', status: 'Reserved' }), true);
  assert.equal(matchesReservation({ amenity: 'Basketball Court', date: '2026-12-12', start: '09:00' }, { amenity: 'Basketball Court', startLocal: '2026-12-12T10:00:00', status: 'Reserved' }), false);
});

test('waits for the matching current reservation before reporting a terminal result', () => {
  assert.equal(
    reservationResultFromCards([
      'Basketball Court · December 12, 2026 · 9:30 AM · Reserved',
      'Tennis Court · December 12, 2026 · 9:00 AM · Requested',
    ], 'Basketball Court', '9:00 AM'),
    null,
  );
  assert.deepEqual(
    reservationResultFromCards(['Basketball Court · December 12, 2026 · 9:00 AM · Requested'], 'Basketball Court', '9:00 AM'),
    { booked: false, requested: true, message: 'Requested by BuildingLink' },
  );
});

test('calculates calendar navigation from the configured year and month', () => {
  assert.equal(calendarMonthOffset(new Date(2026, 10, 11), { year: 2026, month: 11 }), 1);
  assert.equal(calendarMonthOffset(new Date(2026, 11, 11), { year: 2026, month: 11 }), 0);
  assert.equal(calendarMonthOffset(new Date(2027, 0, 11), { year: 2026, month: 11 }), -1);
});

test('keeps a requested submission terminal in the queue', () => {
  const result: ReserveResult = { booked: false, requested: true, message: 'Requested by BuildingLink' };
  assert.equal(queueStatusForResult(result), 'requested');
});

test('selects an enabled calendar day when BuildingLink omits aria labels', () => {
  assert.equal(findAvailableDayIndex([{ text: '11', disabled: false }, { text: '12', disabled: false }], 12), 1);
  assert.equal(findAvailableDayIndex([{ text: '12', disabled: true }], 12), -1);
});

test('recognizes approved current-app cards without a dot-separated title', () => {
  assert.deepEqual(
    reservationResultFromCards(['Movie Theater Saturday, 12/12/26 • 9:00 AM to 10:00 AM Approved'], 'Movie Theater', '9:00 AM'),
    { booked: true, message: 'BOOKED 9:00 AM' },
  );
});

test('uses at least one and honors the configured parallel page count', () => {
  assert.equal(parallelPageCount('3'), 3);
  assert.equal(parallelPageCount('0'), 1);
});

test('parses guest-suite fixed booking policy', () => {
  const meta = parseCurrentAmenityMeta('Guest Suite', 'Start and end times are fixed for this amenity. This amenity can be reserved for up to 14 days. Each unit may reserve up to 1 time per day. No overlapping reservations allowed. Hours of operation Sunday 4:00 PM to 11:00 AM the next day.', new Date(2026, 11, 11));

  assert.deepEqual(meta, {
    name: 'Guest Suite',
    ruleType: 'unknown',
    offsetDays: null,
    opensRule: 'unknown',
    ruleLabel: null,
    advanceText: null,
    hours: '4:00 PM to 11:00 AM the next day',
    adEnd: null,
    scrapedOn: '2026-12-11',
    fixedSchedule: true,
    reservationLimit: 'Each unit may reserve up to 1 time per day.',
    overlapLimit: 'No overlapping reservations allowed.',
  });
});