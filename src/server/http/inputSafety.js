"use strict";

// Blocks NoSQL operator injection and prototype pollution at the API edge.
// MongoDB treats keys such as "$ne", "$gt" or "$where" as query operators, so a request like
// ?status[$ne]=x or { "username": { "$ne": null } } could change what a filter matches.
// No legitimate request to this API sends keys like these, so they are refused outright.
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_DEPTH = 20;

function unsafeKeyIn(value, depth = 0) {
  if (value === null || typeof value !== "object") return null;
  if (depth > MAX_DEPTH) return "(nested too deeply)";
  for (const key of Object.keys(value)) {
    if (key.startsWith("$") || FORBIDDEN_KEYS.has(key) || key.includes("\0")) return key;
    const nested = unsafeKeyIn(value[key], depth + 1);
    if (nested) return nested;
  }
  return null;
}

// Query-string values must be plain text: "?status[$ne]=x" or "?q[a]=b" are refused.
function unsafeQueryKey(query) {
  for (const [key, value] of Object.entries(query || {})) {
    if (key.startsWith("$") || FORBIDDEN_KEYS.has(key)) return key;
    if (value !== undefined && typeof value !== "string") return key;
  }
  return null;
}

function inputError(message) {
  return Object.assign(new Error(message), { status: 400, code: "UNSAFE_INPUT" });
}

function assertSafeRequestInput(req) {
  const queryKey = unsafeQueryKey(req.query);
  if (queryKey) throw inputError(`Query parameter "${queryKey}" must be plain text`);
  const bodyKey = unsafeKeyIn(req.body);
  if (bodyKey) throw inputError("Request contains a field name that is not allowed");
}

module.exports = { unsafeKeyIn, unsafeQueryKey, assertSafeRequestInput };
