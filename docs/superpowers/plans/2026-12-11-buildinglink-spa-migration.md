# BuildingLink SPA Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore automated amenity booking on BuildingLink's current reservations application.

**Architecture:** Keep Playwright as the sole write client. A shared current-app helper owns OIDC readiness, amenity discovery, and the authenticated read requests made from the page context. Reservation, scanning, and cancellation call that helper; the panel continues to use its existing queue and jobs files.

**Tech Stack:** Node 22 TypeScript, Playwright, Node built-in test runner.

**Spec:** `docs/superpowers/specs/2026-12-11-buildinglink-spa-migration-design.md`

## Global Constraints

- Use the supported BuildingLink UI for reservation and cancellation writes.
- Never persist or copy OAuth bearer tokens or API keys outside the active Playwright page.
- Legacy queued numeric amenity IDs fail with a migration message; never remap them automatically.
- A BuildingLink `Requested` result is terminal, never retried, and displays `Requested by BuildingLink` in the panel.
- Preserve the existing queue, job, and browser-profile ownership model.

## Review Focus

- OIDC redirects that complete after the initial document load must not be mistaken for a signed-in current-app page. Test in Task 1.
- A legacy queued entry must fail before it opens any booking page. Test in Task 3.
- A successful submission must not be marked booked until the current reservations list contains the expected reservation. Test in Task 3.
- A `Requested` reservation must be terminal and visibly distinct from a confirmed booking. Test in Task 4.
- Current-app read calls must remain page-scoped; no token or API key may enter `.env`, a queue entry, or a log. Test by interface review in Task 2.

---

### Task 1: Current BuildingLink App Helper

**Files:**
- Create: `src/buildinglink.ts`
- Modify: `src/auth.ts`, `src/browser.ts`, `src/types.ts`
- Create: `test/buildinglink.test.ts`
- Modify: `package.json`

**Interfaces:**
- Produces `ensureCurrentApp(page: Page, log?: (message: string) => void): Promise<void>` and `loadAmenities(page: Page): Promise<Amenity[]>`.
- Produces `CurrentAmenity` values with the new UUID `id`, display `name`, reservation policy, and availability.
- Task 2 and Task 3 consume only these helpers rather than legacy V2 URLs.

- [ ] **Step 1: Write failing tests for current-app URL detection and legacy-ID rejection**

Create tests for a delayed auth redirect reaching `/amenity-reservation/resident`, and for `isLegacyAmenityId('61232')` returning true while UUIDs return false.

- [ ] **Step 2: Run the focused tests and verify they fail because the helper is missing**

Run: `node --test test/buildinglink.test.ts`
Expected: FAIL because `src/buildinglink.ts` does not exist.

- [ ] **Step 3: Implement the shared current-app helper**

Add the current reservations root, an OIDC-aware readiness loop that invokes `autoLogin`, UUID discovery from the Select Amenity page, and authenticated reads only through `page.evaluate(fetch(...))`. Keep token headers inside the browser context.

- [ ] **Step 4: Run focused tests and typecheck**

Run: `node --test test/buildinglink.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit the helper change**

Create a selective commit with the workspace commit tool.

### Task 2: Current-App Read Flows

**Files:**
- Modify: `src/amenities.ts`, `src/scan.ts`, `src/config.ts`, `src/types.ts`
- Modify: `webapp/queue.ts`
- Modify: `test/buildinglink.test.ts`

**Interfaces:**
- Consumes `ensureCurrentApp` and `loadAmenities` from Task 1.
- Produces metadata keyed by current amenity UUID, current availability/occupancy data, and current reservation rows with a cancellable current-app identifier.
- Task 3 consumes current amenity UUIDs and Task 4 consumes the unchanged JSON shapes where possible.

- [ ] **Step 1: Write failing tests for current amenity metadata and reservation status mapping**

Cover UUID amenity metadata, availability returned from the current app, and a requested reservation mapped as submitted rather than failed.

- [ ] **Step 2: Run the focused tests and verify the legacy scanner behavior fails them**

Run: `node --test test/buildinglink.test.ts`
Expected: FAIL on current-app metadata and requested-result assertions.

- [ ] **Step 3: Replace legacy V2 read flows**

Update availability, occupancy, and My Reservations scans to navigate through the new app and use page-scoped authenticated reads where they avoid brittle DOM scraping. Replace the static numeric amenity catalog with dynamic UUID discovery while preserving display names in panel data.

- [ ] **Step 4: Run focused tests and typecheck**

Run: `node --test test/buildinglink.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit the current-app read flow change**

Create a selective commit with the workspace commit tool.

### Task 3: Current-App Booking and Cancellation

**Files:**
- Modify: `src/reserve.ts`, `src/scan.ts`, `src/types.ts`, `webapp/queue.ts`
- Modify: `test/buildinglink.test.ts`

**Interfaces:**
- Consumes current-app amenity UUIDs and readiness from Tasks 1–2.
- Produces `ReserveResult` values for `booked`, `requested`, and failed outcomes; queue entries become terminal for both booked and requested outcomes.

- [ ] **Step 1: Write failing tests for terminal requested outcomes, legacy queues, and confirmation matching**

Assert legacy numeric queue entries produce the migration message before browser launch; assert a requested result is terminal; assert a successful submission requires a matching current reservation row.

- [ ] **Step 2: Run the focused tests and verify they fail**

Run: `node --test test/buildinglink.test.ts`
Expected: FAIL on the new terminal state and confirmation assertions.

- [ ] **Step 3: Replace the V2 reservation and cancellation workflows**

Use current-app UI controls to select the amenity, date, start/end time, waiver, save, and cancellation. Preserve prewarm timing and parallel attempts only where the SPA permits isolated tabs. Poll the current reservations list to distinguish `booked` from `requested`, and never submit a legacy numeric queue entry.

- [ ] **Step 4: Run focused tests and typecheck**

Run: `node --test test/buildinglink.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit the write-flow migration**

Create a selective commit with the workspace commit tool.

### Task 4: Requested Status in the Panel

**Files:**
- Modify: `src/types.ts`, `webapp/status.ts`, `webapp/server.ts`, `webapp/public/index.html`
- Modify: `test/buildinglink.test.ts`

**Interfaces:**
- Consumes the `requested` terminal result from Task 3.
- Produces `requested` queue and job statuses plus the exact panel label `Requested by BuildingLink`.

- [ ] **Step 1: Write a failing test for requested presentation data**

Assert a requested result derives a terminal requested status and its display copy is `Requested by BuildingLink`.

- [ ] **Step 2: Run the focused test and verify it fails**

Run: `node --test test/buildinglink.test.ts`
Expected: FAIL because the status and panel label do not exist.

- [ ] **Step 3: Add the requested status end to end**

Extend queue types, reconciliation, API state, and panel rendering so a requested reservation is terminal, distinct from booked, and never retried.

- [ ] **Step 4: Run focused tests and typecheck**

Run: `node --test test/buildinglink.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit the panel status change**

Create a selective commit with the workspace commit tool.

### Task 5: Live Smoke Test

**Files:**
- No source changes expected.

**Interfaces:**
- Consumes the completed migration.
- Produces observed evidence that current BuildingLink login, availability, reservation submission, and cancellation work.

- [ ] **Step 1: Run the complete local checks**

Run: `node --test test/buildinglink.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 2: Deploy to the amenity host and exercise the current app**

Confirm login reaches the current reservations app, scan Basketball Court availability, run one authorized reservation through the supported UI, confirm it in the reservation list, and cancel it if it was created only for verification.

- [ ] **Step 3: Record live result and commit only source changes if needed**

Use the workspace commit tool for any final source-only change.
