function parseCollectionDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

function addCalendarMonths(date, months) {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function nextCollectionDate(priorCollectionDate) {
  const prior = new Date(priorCollectionDate);
  const normalizedPrior = new Date(Date.UTC(prior.getUTCFullYear(), prior.getUTCMonth(), prior.getUTCDate()));
  return addCalendarMonths(normalizedPrior, 6);
}

function isAtOrAfterDate(candidate, threshold) {
  const candidateTime = new Date(candidate).getTime();
  const thresholdTime = new Date(threshold).getTime();
  return Number.isFinite(candidateTime) && Number.isFinite(thresholdTime) && candidateTime >= thresholdTime;
}

function isQuarantineComplete(quarantineEnd, currentTime = new Date()) {
  return isAtOrAfterDate(currentTime, quarantineEnd);
}

// Batch IDs follow the government format <letter>-<MM>-<YYYY>-<NN>:
//  - the letter is a code for the donor's blood group. A, B and O are never used (they read
//    like blood groups) and I is skipped (it reads like 1);
//  - MM and YYYY are the month and year of the collection date;
//  - NN counts the batches of that blood group collected in that month: 01, 02, ...
// e.g. the first O+ collection of May 2026 is J-05-2026-01; its vials are J-05-2026-01-1 and -2.
// Batches made before this format keep their old IDs (OP101, O+101, BAT-...).
const BLOOD_GROUP_LETTERS = Object.freeze({ "A+": "C", "A-": "D", "B+": "E", "B-": "F", "AB+": "G", "AB-": "H", "O+": "J", "O-": "K" });
const MAX_BATCH_SEQUENCE = 999;
const BLOOD_GROUP_PATTERN = /^(AB|A|B|O)[+-]$/;
const BATCH_ID_PATTERN = /^([CDEFGHJK])-(0[1-9]|1[0-2])-(\d{4})-(\d{2,3})$/;
const MAX_VIALS_PER_BATCH = 2;

function normalizeBloodGroup(bloodGroup) {
  const value = typeof bloodGroup === "string" ? bloodGroup.trim().toUpperCase() : "";
  if (!BLOOD_GROUP_PATTERN.test(value)) throw new TypeError("A valid donor blood group is required to create batch and vial IDs.");
  return value;
}

function bloodGroupLetter(bloodGroup) {
  return BLOOD_GROUP_LETTERS[normalizeBloodGroup(bloodGroup)];
}

// The part of the batch ID shared by every batch of one blood group in one month, e.g. "J-05-2026".
function batchMonthKey(bloodGroup, collectionDate) {
  const date = new Date(collectionDate);
  if (Number.isNaN(date.getTime())) throw new TypeError("A valid collection date is required to create the batch ID.");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${bloodGroupLetter(bloodGroup)}-${month}-${date.getUTCFullYear()}`;
}

function formatBatchId(bloodGroup, collectionDate, sequence) {
  const key = batchMonthKey(bloodGroup, collectionDate);
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > MAX_BATCH_SEQUENCE) {
    throw new RangeError(`Batch number in a month must be from 1 to ${MAX_BATCH_SEQUENCE}.`);
  }
  return `${key}-${String(sequence).padStart(2, "0")}`;
}

function makeVialIds(batchId, count, bloodGroup) {
  if (!Number.isInteger(Number(count)) || Number(count) < 1 || Number(count) > MAX_VIALS_PER_BATCH) {
    throw new RangeError(`Vial count must be from 1 to ${MAX_VIALS_PER_BATCH}.`);
  }
  const letter = bloodGroupLetter(bloodGroup);
  const match = typeof batchId === "string" ? batchId.match(BATCH_ID_PATTERN) : null;
  if (!match || Number(match[4]) < 1) throw new TypeError("A valid batch ID is required.");
  if (match[1] !== letter) throw new TypeError("The batch ID must start with the donor's blood group letter.");
  return Array.from({ length: Number(count) }, (_, index) => `${batchId}-${index + 1}`);
}

module.exports = { MAX_VIALS_PER_BATCH, BLOOD_GROUP_LETTERS, MAX_BATCH_SEQUENCE, batchMonthKey, parseCollectionDate, addCalendarMonths, nextCollectionDate, isAtOrAfterDate, isQuarantineComplete, formatBatchId, makeVialIds };
