import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureCurrentApp, isCurrentAppUrl, isLegacyAmenityId, loadAmenities } from '../src/buildinglink.ts';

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