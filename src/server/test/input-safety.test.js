const test = require("node:test");
const assert = require("node:assert/strict");
const qs = require("qs");
const { unsafeKeyIn, unsafeQueryKey, assertSafeRequestInput } = require("../http/inputSafety");
const { passwordProblem } = require("../services/passwordPolicy");

test("MongoDB operators in a JSON body are refused at any depth", () => {
  assert.equal(unsafeKeyIn({ username: { $ne: null } }), "$ne");
  assert.equal(unsafeKeyIn({ rows: [{ "Donor ID": "A1" }, { nested: { $where: "1" } }] }), "$where");
  assert.equal(unsafeKeyIn(JSON.parse('{"__proto__": {"admin": true}}')), "__proto__");
  assert.equal(unsafeKeyIn({ coupleId: "CASE-2026-0001", vialIds: ["ABP101-1"], data: { "Aadhar No.": "1" } }), null);
  assert.throws(() => assertSafeRequestInput({ query: {}, body: { coupleId: { $gt: "" } } }), error => error.status === 400 && error.code === "UNSAFE_INPUT");
});

test("query strings must be plain text, so ?status[$ne]=x cannot become an operator", () => {
  assert.equal(unsafeQueryKey(qs.parse("status[$ne]=X")), "status");
  assert.equal(unsafeQueryKey(qs.parse("q[a]=b")), "q");
  assert.equal(unsafeQueryKey(qs.parse("$where=1")), "$where");
  assert.equal(unsafeQueryKey(qs.parse("q=AB%2F6283&status=QUARANTINED&limit=20")), null);
  assert.doesNotThrow(() => assertSafeRequestInput({ query: qs.parse("q=ab&limit=5"), body: {} }));
});

test("passwords need 10+ characters, a letter and a number, and must not contain the username", () => {
  assert.match(passwordProblem("short1"), /at least 10/);
  assert.match(passwordProblem("onlyletterspassword"), /letter and one number/);
  assert.match(passwordProblem("asuvhosp-2026x", "asuvhosp"), /username/);
  assert.match(passwordProblem("Password123"), /too common/);
  assert.equal(passwordProblem("Clinic-Rain-4821", "asuvhosp"), null);
  assert.ok(passwordProblem(undefined));
});
