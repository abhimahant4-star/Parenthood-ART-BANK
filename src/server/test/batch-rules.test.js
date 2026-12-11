const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseCollectionDate, addCalendarMonths, nextCollectionDate, isAtOrAfterDate, isQuarantineComplete, formatBatchId, makeVialIds, batchDayKey, isDateBatchId, displayBatchId, MONTH_LETTERS } = require("../services/batchRules");

test("collection dates accept valid date-only values and reject times or impossible days", () => {
  assert.equal(parseCollectionDate("2026-11-03").toISOString(), "2026-11-03T00:00:00.000Z");
  assert.equal(parseCollectionDate("2026-02-29"), null);
  assert.equal(parseCollectionDate("2024-02-29").toISOString(), "2024-02-29T00:00:00.000Z");
  assert.equal(parseCollectionDate("2026-11-03T09:30"), null);
});

test("six calendar months clamp at the destination month's last day", () => {
  assert.equal(addCalendarMonths(new Date("2026-08-31T00:00:00.000Z"), 6).toISOString(), "2027-02-28T00:00:00.000Z");
  assert.equal(addCalendarMonths(new Date("2024-08-31T00:00:00.000Z"), 6).toISOString(), "2025-02-28T00:00:00.000Z");
  assert.equal(addCalendarMonths(new Date("2024-02-29T00:00:00.000Z"), 6).toISOString(), "2024-08-29T00:00:00.000Z");
});

test("donor interval accepts the exact six-month date and rejects the day before", () => {
  const eligibility = nextCollectionDate(new Date("2026-05-10T00:00:00.000Z"));
  assert.equal(eligibility.toISOString().slice(0, 10), "2026-11-10");
  assert.equal(isAtOrAfterDate(new Date("2026-11-09T00:00:00.000Z"), eligibility), false);
  assert.equal(isAtOrAfterDate(new Date("2026-11-10T00:00:00.000Z"), eligibility), true);
  assert.equal(isAtOrAfterDate(new Date("2026-11-11T00:00:00.000Z"), eligibility), true);
});

test("batch quarantine independently ends on its exact six-calendar-month date", () => {
  const quarantineEnd = addCalendarMonths(new Date("2026-05-10T00:00:00.000Z"), 6);
  assert.equal(isQuarantineComplete(quarantineEnd, new Date("2026-11-09T23:59:59.999Z")), false);
  assert.equal(isQuarantineComplete(quarantineEnd, new Date("2026-11-10T00:00:00.000Z")), true);
  assert.equal(isQuarantineComplete(quarantineEnd, new Date("2026-11-11T00:00:00.000Z")), true);
});

test("batch IDs follow <month letter>/<DD>/<YY> from the collection date and link to their vials", () => {
  const day = value => new Date(`${value}T00:00:00.000Z`);
  // The examples from the government format.
  assert.equal(formatBatchId(day("2026-01-01"), 1), "C/01/26");
  assert.equal(formatBatchId(day("2026-10-15"), 1), "M/15/26");
  // Later batches on the same day are numbered from 2.
  assert.equal(formatBatchId(day("2026-10-15"), 2), "M/15/26-2");
  assert.equal(formatBatchId(day("2026-12-31"), 12), "P/31/26-12");
  assert.equal(formatBatchId(day("2030-02-09"), 105), "D/09/30-105");
  assert.equal(batchDayKey(day("2027-07-04")), "J/04/27");
  // Twelve letters, one per month, and never A, B, O or I.
  assert.deepEqual([...MONTH_LETTERS], ["C", "D", "E", "F", "G", "H", "J", "K", "L", "M", "N", "P"]);
  assert.equal(MONTH_LETTERS.some(letter => ["A", "B", "O", "I"].includes(letter)), false);
  assert.equal(isDateBatchId("M/15/26"), true);
  assert.equal(isDateBatchId("M/15/26-2"), true);
  assert.equal(isDateBatchId("OP101"), false);
  assert.equal(isDateBatchId("J-05-2026-01"), false);
  const batchId = formatBatchId(day("2026-10-15"), 1);
  assert.deepEqual(makeVialIds(batchId, 1), ["M/15/26-V1"]);
  assert.deepEqual(makeVialIds(batchId, 2), ["M/15/26-V1", "M/15/26-V2"]);
  assert.deepEqual(makeVialIds("M/15/26-2", 2), ["M/15/26-2-V1", "M/15/26-2-V2"]);
  // Batches and vials never collide across days, years or same-day numbers.
  const days = [];
  for (let time = Date.UTC(2026, 0, 1); time < Date.UTC(2028, 0, 1); time += 86400000) days.push(new Date(time));
  const batches = days.flatMap(date => [1, 2, 3].map(number => formatBatchId(date, number)));
  assert.equal(new Set(batches).size, batches.length);
  const vials = batches.flatMap(id => makeVialIds(id, 2));
  assert.equal(new Set(vials).size, vials.length);
  assert.throws(() => formatBatchId(day("2026-10-15"), 0), RangeError);
  assert.throws(() => formatBatchId(day("2026-10-15"), 1000), RangeError);
  assert.throws(() => formatBatchId("not a date", 1), TypeError);
  assert.throws(() => makeVialIds(batchId, 0), RangeError);
  assert.throws(() => makeVialIds(batchId, 3), RangeError);
  assert.throws(() => makeVialIds("BATCH-invalid", 2), TypeError);
  assert.throws(() => makeVialIds("OP101", 1), TypeError);
  assert.throws(() => makeVialIds("A/15/26", 1), TypeError);
  assert.throws(() => makeVialIds("M/32/26", 1), TypeError);
  assert.throws(() => makeVialIds("M/15/26-1", 1), TypeError);
});

test("every batch collected on one day is shown with the same ID; older IDs are shown unchanged", () => {
  const day = new Date("2026-10-15T00:00:00.000Z");
  const sameDay = [1, 2, 3, 12, 105].map(number => formatBatchId(day, number));
  assert.equal(new Set(sameDay).size, sameDay.length);
  assert.deepEqual([...new Set(sameDay.map(displayBatchId))], ["M/15/26"]);
  for (const old of ["OP101", "ABN152", "J-05-2026-01", "G-12-2026-105", "O+101", "BAT-101", "TEST-BATCH-1-2"]) assert.equal(displayBatchId(old), old);
  assert.equal(displayBatchId(undefined), undefined);
});
