const test = require("node:test");
const assert = require("node:assert/strict");
const { makeOperationalAuditDocument } = require("../services/operationalAuditService");

// Every audit event the app records must pass the allowlist, or the whole action fails
// (this once broke batch creation, bulk release, direct dispatch, donor mapping and bulk import).
test("audit entries for auto-release, bulk release, direct dispatch, donor mapping and bulk import are accepted", () => {
  const base = { actorId: "user-1", role: "SUPER_ADMIN", entityId: "BP103", ip: "local" };
  const events = [
    ["BATCH_CREATED", { status: "RELEASED", count: 2, autoReleased: true }],
    ["BATCH_RELEASED", { previousStatus: "QUARANTINED", status: "RELEASED", count: 1, bulkRelease: true }],
    ["ORDER_DISPATCHED", { previousStatus: "PENDING", status: "RECEIVED", directDelivery: true, count: 1, hospitalId: "H1", centreId: "C1" }],
    ["VIAL_MAPPED", { status: "MAPPED_USED", coupleId: "CASE-2026-0001", hospitalId: "H1", centreId: "C1", byDonor: true }],
    ["DONOR_CREATED", { status: "Active", source: "BULK_IMPORT" }]
  ];
  for (const [event, metadata] of events) assert.doesNotThrow(() => makeOperationalAuditDocument({ ...base, event, metadata }), event);
  assert.throws(() => makeOperationalAuditDocument({ ...base, event: "BATCH_CREATED", metadata: { password: "x" } }));
});
