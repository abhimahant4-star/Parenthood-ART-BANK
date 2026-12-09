const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseCollectionDate, addCalendarMonths, nextCollectionDate, isAtOrAfterDate, isQuarantineComplete, formatBatchId, makeVialIds, batchMonthKey, BLOOD_GROUP_LETTERS } = require("../services/batchRules");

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

test("batch IDs follow <blood-group letter>-<month>-<year>-<number> and link to their vials", () => {
  const may = new Date("2026-05-15T00:00:00.000Z");
  const batchId = formatBatchId("O+", may, 1);
  assert.equal(batchId, "J-05-2026-01");
  assert.equal(formatBatchId("o+", may, 12), "J-05-2026-12");
  assert.equal(formatBatchId("A+", may, 1), "C-05-2026-01");
  assert.equal(formatBatchId("B-", new Date("2025-12-31T00:00:00.000Z"), 3), "F-12-2025-03");
  assert.equal(formatBatchId("AB+", new Date("2026-01-01T00:00:00.000Z"), 105), "G-01-2026-105");
  assert.equal(batchMonthKey("AB-", may), "H-05-2026");
  // Eight letters, one per blood group, and never A, B, O or I.
  const letters = Object.values(BLOOD_GROUP_LETTERS);
  assert.deepEqual(Object.keys(BLOOD_GROUP_LETTERS).sort(), ["A+", "A-", "AB+", "AB-", "B+", "B-", "O+", "O-"]);
  assert.equal(new Set(letters).size, 8);
  assert.equal(letters.some(letter => ["A", "B", "O", "I"].includes(letter)), false);
  const one = makeVialIds(batchId, 1, "O+");
  const two = makeVialIds(batchId, 2, "O+");
  assert.deepEqual(one, ["J-05-2026-01-1"]);
  assert.deepEqual(two, ["J-05-2026-01-1", "J-05-2026-01-2"]);
  assert.deepEqual(makeVialIds("H-11-2026-02", 1, "AB-"), ["H-11-2026-02-1"]);
  assert.deepEqual(makeVialIds("E-03-2026-10", 2, "b+"), ["E-03-2026-10-1", "E-03-2026-10-2"]);
  // Batches and vials never collide across blood groups, months or batch numbers.
  const groups = Object.keys(BLOOD_GROUP_LETTERS);
  const months = ["2026-01-10", "2026-05-15", "2027-05-15"].map(value => new Date(`${value}T00:00:00.000Z`));
  const batches = groups.flatMap(group => months.flatMap(month => Array.from({ length: 120 }, (_, index) => [group, formatBatchId(group, month, index + 1)])));
  assert.equal(new Set(batches.map(([, id]) => id)).size, batches.length);
  const many = batches.flatMap(([group, id]) => makeVialIds(id, 2, group));
  assert.equal(new Set(many).size, many.length);
  assert.throws(() => formatBatchId("O+", may, 0), RangeError);
  assert.throws(() => formatBatchId("O+", may, 1000), RangeError);
  assert.throws(() => formatBatchId("X+", may, 1), TypeError);
  assert.throws(() => formatBatchId("O+", "not a date", 1), TypeError);
  assert.throws(() => makeVialIds(batchId, 0, "O+"), RangeError);
  assert.throws(() => makeVialIds(batchId, 3, "O+"), RangeError);
  assert.throws(() => makeVialIds("BATCH-invalid", 2, "O+"), TypeError);
  assert.throws(() => makeVialIds("OP101", 1, "O+"), TypeError);
  assert.throws(() => makeVialIds("J-13-2026-01", 1, "O+"), TypeError);
  assert.throws(() => makeVialIds("J-05-2026-00", 1, "O+"), TypeError);
  assert.throws(() => makeVialIds("A-05-2026-01", 1, "A+"), TypeError);
  assert.throws(() => makeVialIds("C-05-2026-01", 1, "O+"), TypeError);
  assert.throws(() => makeVialIds(batchId, 1, "invalid"), TypeError);
});
