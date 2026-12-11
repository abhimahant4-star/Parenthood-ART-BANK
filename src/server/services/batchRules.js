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

// Batch IDs follow the government format <month letter>/<DD>/<YY>, from the collection date:
//  - each month has its own letter. A, B and O are never used (they read like blood groups)
//    and I is skipped (it reads like 1): Jan C, Feb D, Mar E, Apr F, May G, Jun H, Jul J,
//    Aug K, Sep L, Oct M, Nov N, Dec P;
//  - DD is the day of the month and YY the last two digits of the year.
// e.g. a collection on 15-10-2026 is M/15/26. Every batch of that day is SHOWN as M/15/26; inside
// the database later ones are stored as M/15/26-2, M/15/26-3 so records stay apart (see displayBatchId).
// Vials add V1 / V2: M/15/26-V1, M/15/26-2-V1 (vial IDs are never shown).
// Batches made before this format keep their old IDs (OP101, J-12-2026-01, BAT-...).
const MONTH_LETTERS = Object.freeze(["C", "D", "E", "F", "G", "H", "J", "K", "L", "M", "N", "P"]);
const MAX_BATCH_SEQUENCE = 999;
const BATCH_ID_PATTERN = /^([CDEFGHJKLMNP])\/(0[1-9]|[12]\d|3[01])\/(\d{2})(?:-([2-9]|[1-9]\d{1,2}))?$/;
const MAX_VIALS_PER_BATCH = 2;

function validDate(collectionDate) {
  const date = new Date(collectionDate);
  if (Number.isNaN(date.getTime())) throw new TypeError("A valid collection date is required to create the batch ID.");
  return date;
}

// The ID shared by every batch collected on one day, e.g. "M/15/26" for 15-10-2026.
function batchDayKey(collectionDate) {
  const date = validDate(collectionDate);
  const day = String(date.getUTCDate()).padStart(2, "0");
  const year = String(date.getUTCFullYear() % 100).padStart(2, "0");
  return `${MONTH_LETTERS[date.getUTCMonth()]}/${day}/${year}`;
}

// The first batch of the day has no number; the next ones get -2, -3, ...
function formatBatchId(collectionDate, sequence) {
  const key = batchDayKey(collectionDate);
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > MAX_BATCH_SEQUENCE) {
    throw new RangeError(`Batch number in a day must be from 1 to ${MAX_BATCH_SEQUENCE}.`);
  }
  return sequence === 1 ? key : `${key}-${sequence}`;
}

// True for IDs in the date format (M/15/26 or M/15/26-2), false for older IDs such as OP101.
const isDateBatchId = batchId => typeof batchId === "string" && BATCH_ID_PATTERN.test(batchId);

// What people see: every batch collected on one day shows the same ID (M/15/26), as the
// government format requires. The hidden -2, -3 ending only keeps the records apart internally.
// Older IDs (OP101, J-05-2026-01, ...) are shown unchanged.
const displayBatchId = batchId => (isDateBatchId(batchId) ? batchId.replace(/-\d+$/, "") : batchId);

function makeVialIds(batchId, count) {
  if (!Number.isInteger(Number(count)) || Number(count) < 1 || Number(count) > MAX_VIALS_PER_BATCH) {
    throw new RangeError(`Vial count must be from 1 to ${MAX_VIALS_PER_BATCH}.`);
  }
  if (typeof batchId !== "string" || !BATCH_ID_PATTERN.test(batchId)) throw new TypeError("A valid batch ID is required.");
  return Array.from({ length: Number(count) }, (_, index) => `${batchId}-V${index + 1}`);
}

module.exports = { MAX_VIALS_PER_BATCH, MONTH_LETTERS, MAX_BATCH_SEQUENCE, batchDayKey, isDateBatchId, displayBatchId, parseCollectionDate, addCalendarMonths, nextCollectionDate, isAtOrAfterDate, isQuarantineComplete, formatBatchId, makeVialIds };
