"use strict";

// Reserves the next batch ID for a collection date: M/15/26, then M/15/26-2, M/15/26-3, ...
// One counter per collection day. Numbers are never reused, so a deleted batch leaves a gap.
const IdSequence = require("../models/IdSequence");
const { RouteError } = require("./transactionService");
const { formatBatchId, MAX_BATCH_SEQUENCE } = require("./batchRules");

async function nextBatchId(collectionDate) {
  const name = `batch-day-${new Date(collectionDate).toISOString().slice(0, 10)}`;
  await IdSequence.init();
  let sequence;
  try {
    sequence = await IdSequence.findOneAndUpdate({ name }, { $inc: { value: 1 } }, { new: true, upsert: true, setDefaultsOnInsert: true }).lean();
  } catch (error) {
    if (error?.code !== 11000) throw error;
    sequence = await IdSequence.findOneAndUpdate({ name }, { $inc: { value: 1 } }, { new: true }).lean();
    if (!sequence) throw error;
  }
  if (sequence.value > MAX_BATCH_SEQUENCE) {
    throw new RouteError(409, `No more than ${MAX_BATCH_SEQUENCE} batches can be created for one collection date.`, "BATCH_SEQUENCE_EXHAUSTED");
  }
  return formatBatchId(collectionDate, sequence.value);
}

module.exports = { nextBatchId };
