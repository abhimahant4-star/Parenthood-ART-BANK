const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET ||= crypto.randomBytes(32).toString("hex");
process.env.UPLOAD_ENCRYPTION_KEY ||= crypto.randomBytes(32).toString("hex");

const mongoose = require("mongoose");
const app = require("./support/app");
const User = require("../models/User");
const Donor = require("../models/Donor");
const Batch = require("../models/Batch");
const Order = require("../models/Order");
const Vial = require("../models/Vial");
const Couple = require("../models/Couple");
const Patient = require("../models/Patient");
const Attachment = require("../models/Attachment");
const AuditLog = require("../models/AuditLog");
const { addCalendarMonths, batchDayKey } = require("../services/batchRules");

const runId = crypto.randomUUID();
const tracked = { users: [], donors: [], manualDonorIds: [], batches: [], orders: [], vials: [], couples: [], patients: [], attachments: [], auditIds: [] };
const hospitalId = `TEST-HOSPITAL-${runId}`;
const centreId = `TEST-CENTRE-${runId}`;
let server;
let baseUrl;
let bankToken;
let hospitalToken;
let staffToken;
let superAdminToken;
let chainCeoToken;
let staffUsername;
let hospitalUserId;
let superAdminId;

function assertTestDatabaseUri() {
  const uri = process.env.MONGODB_URI;
  assert.ok(uri, "MONGODB_URI must be supplied by the isolated test runner");
  const parsed = new URL(uri);
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  assert.equal(databaseName, "parenthood_phase1_test", "Refusing to connect unless the database is exactly parenthood_phase1_test");
  assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname), "Refusing to connect unless MongoDB is a local test instance");
}

function tokenFor(user, sessionId) {
  return jwt.sign({
    id: String(user._id),
    username: user.username,
    role: user.role,
    hospitalId: user.hospitalId,
    centreId: user.centreId,
    chainId: user.chainId,
    sessionVersion: user.sessionVersion,
    sessionId
  }, process.env.JWT_SECRET, { expiresIn: "1h" });
}

async function request(path, token, method = "GET", body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

async function createDonor() {
  const donorId = `TEST-DONOR-${runId}-${crypto.randomUUID()}`;
  tracked.donors.push(donorId);
  return Donor.create({ donorId, unitNumber: `UNIT-${crypto.randomUUID().slice(0, 10)}`, name: "Phase 1A Test Donor", bloodGroup: "O+" });
}

async function createVial({ status = "AVAILABLE_AT_ART_BANK", hospital = null, centre = null, quarantineEnd = new Date(Date.now() - 1000), vialId = `TEST-VIAL-${runId}-${crypto.randomUUID()}`, statusHistory = [{ status, at: new Date() }], donorId = `TEST-DONOR-LINK-${runId}-${crypto.randomUUID()}` } = {}) {
  tracked.vials.push(vialId);
  // Each vial gets its own donor unless a test passes one: a donor can be mapped to only one couple.
  return Vial.create({
    vialId,
    donorId,
    batchId: `TEST-BATCH-LINK-${runId}`,
    bloodGroup: "O+",
    status,
    hospitalId: hospital,
    centreId: centre,
    currentLocation: hospital || "ART Bank",
    quarantineEnd,
    statusHistory
  });
}

async function createOrder({ status = "PENDING", vialIds = [], items = [{ bloodGroup: "O+", quantity: 1 }], donorId } = {}) {
  const orderId = `TEST-ORDER-${runId}-${crypto.randomUUID()}`;
  tracked.orders.push(orderId);
  return Order.create({ orderId, hospitalId, centreId, requestedBy: "phase1a-test", items, purpose: "transaction test", status, vialIds, ...(donorId ? { donorId } : {}) });
}

async function createCouple() {
  const coupleId = `TEST-COUPLE-${runId}-${crypto.randomUUID()}`;
  tracked.couples.push(coupleId);
  return Couple.create({ coupleId, hospitalId, centreId, status: "REGISTERED", mappedVialIds: [] });
}

test("donor registration persists with title-case status and a matching audit event", async () => {
  const manualDonorId = `06TEST-MANUAL-${crypto.randomUUID().slice(0, 12)}`;
  tracked.manualDonorIds.push(manualDonorId);
  const aadhaar = String(crypto.randomInt(100000000000, 999999999999));
  const response = await request("/api/donors", bankToken, "POST", {
    name: "Phase 1A API Test Donor",
    manualDonorId,
    unitNumber: `UNIT-${crypto.randomUUID().slice(0, 10)}`,
    maritalStatus: "UNMARRIED",
    aadhaar,
    dob: "1990-01-01",
    bloodGroup: "O+",
    status: "Active",
    height: "5.8 ft",
    complexion: "Fair",
    eyeColour: "Brown",
    hairColour: "Black",
    build: "Moderate"
  });
  if (response.status === 201 && response.body?.data?.donorId) tracked.donors.push(response.body.data.donorId);
  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.status, "Active");
  assert.equal(response.body.data.unitNumber.startsWith("UNIT-"), true);
  assert.equal(Object.hasOwn(response.body.data, "aadhaarHash"), false);
  const firstCharacterSearch = await request("/api/donors/unit-search?q=0", bankToken);
  assert.equal(firstCharacterSearch.status, 200);
  assert.equal(firstCharacterSearch.body.data.some(donor => donor.donorId === response.body.data.donorId), true);
  const prefixSearch = await request("/api/donors/unit-search?q=06", bankToken);
  assert.equal(prefixSearch.body.data.some(donor => donor.donorId === response.body.data.donorId), true);
  const substringSearch = await request("/api/donors/unit-search?q=6T", bankToken);
  assert.equal(substringSearch.body.data.some(donor => donor.donorId === response.body.data.donorId), false);
  const unitSearch = await request(`/api/donors/unit-search?q=${encodeURIComponent(response.body.data.unitNumber.slice(0, 8))}`, bankToken);
  assert.equal(unitSearch.status, 200);
  assert.equal(unitSearch.body.data[0].unitNumber, response.body.data.unitNumber);
  assert.equal(Object.hasOwn(unitSearch.body.data[0], "aadhaarMasked"), false);
  const unauthorizedUnitSearch = await request("/api/donors/unit-search?q=UNIT", hospitalToken);
  assert.equal(unauthorizedUnitSearch.status, 403);
  const audit = await AuditLog.findOne({ entity: "Donor", entityId: response.body.data.donorId, action: "DONOR_CREATED" }).lean();
  if (audit?._id) tracked.auditIds.push(audit._id);
  assert.deepEqual(audit?.newValues, { status: "Active" });
});

test("donor registration enforces manual ID and Unit Number length limits", async () => {
  const basePayload = {
    name: "Identifier length fixture",
    manualDonorId: "MANUAL-VALID",
    unitNumber: `UNIT-${crypto.randomUUID().slice(0, 10)}`,
    maritalStatus: "UNMARRIED",
    aadhaar: String(crypto.randomInt(100000000000, 999999999999)),
    dob: "1990-01-01",
    bloodGroup: "O+"
  };
  const longManualId = await request("/api/donors", bankToken, "POST", { ...basePayload, manualDonorId: "M".repeat(51) });
  assert.equal(longManualId.status, 400);
  assert.equal(longManualId.body.errorCode, "INVALID_MANUAL_DONOR_ID");

  const longUnitNumber = await request("/api/donors", bankToken, "POST", { ...basePayload, manualDonorId: "MANUAL-VALID-2", unitNumber: "U".repeat(31) });
  assert.equal(longUnitNumber.status, 400);
  assert.equal(longUnitNumber.body.errorCode, "INVALID_UNIT_NUMBER");

  const manualDonorId = `${"M".repeat(34)}${runId.replaceAll("-", "").slice(0, 16)}`;
  const unitNumber = `${"U".repeat(20)}${runId.replaceAll("-", "").slice(0, 10)}`;
  tracked.manualDonorIds.push(manualDonorId);
  const atLimit = await request("/api/donors", bankToken, "POST", {
    ...basePayload,
    manualDonorId,
    unitNumber,
    aadhaar: String(crypto.randomInt(100000000000, 999999999999))
  });
  assert.equal(atLimit.status, 201);
  tracked.donors.push(atLimit.body.data.donorId);
  assert.equal(atLimit.body.data.manualDonorId.length, 50);
  assert.equal(atLimit.body.data.unitNumber.length, 30);
});

test("possible donor duplicate lookup searches full records and returns minimized matches", async () => {
  const donorId = `TEST-DUPLICATE-LOOKUP-${runId}-${crypto.randomUUID()}`;
  tracked.donors.push(donorId);
  const name = `Duplicate Lookup ${runId}`;
  const dob = new Date("1990-02-11T00:00:00.000Z");
  await Donor.create({ donorId, uhid: `DUP${crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`, name, dob, bloodGroup: "O+", aadhaarHash: "must-not-be-returned", aadhaarMasked: "12••••••••34" });

  const params = new URLSearchParams({ name: name.toLowerCase(), dob: "1990-02-11", bloodGroup: "o+" });
  const response = await request(`/api/donors/possible-duplicates?${params}`, bankToken);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.matches, 1);
  assert.equal(response.body.data.donors.length, 1);
  assert.equal(response.body.data.donors[0].donorId, donorId);
  assert.equal(Object.hasOwn(response.body.data.donors[0], "aadhaarHash"), false);
  assert.equal(Object.hasOwn(response.body.data.donors[0], "aadhaarMasked"), false);

  const nonMatch = await request(`/api/donors/possible-duplicates?${new URLSearchParams({ name, dob: "1990-02-11", bloodGroup: "A+" })}`, bankToken);
  assert.equal(nonMatch.status, 200);
  assert.equal(nonMatch.body.data.matches, 0);

  const invalidDate = await request(`/api/donors/possible-duplicates?${new URLSearchParams({ name, dob: "1990-02-30", bloodGroup: "O+" })}`, bankToken);
  assert.equal(invalidDate.status, 400);
  assert.equal(invalidDate.body.errorCode, "INVALID_DUPLICATE_LOOKUP");

  const hospitalDenied = await request(`/api/donors/possible-duplicates?${params}`, hospitalToken);
  assert.equal(hospitalDenied.status, 403);
  assert.equal(hospitalDenied.body.errorCode, "FORBIDDEN");
});

test("possible donor duplicate lookup by Aadhaar matches the stored hash only", async () => {
  const donorId = `TEST-AADHAAR-LOOKUP-${runId}-${crypto.randomUUID()}`;
  tracked.donors.push(donorId);
  const aadhaar = `9${String(Date.now()).slice(-11)}`.padEnd(12, "0");
  await Donor.create({ donorId, uhid: `AAD${crypto.randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`, bloodGroup: "O+", aadhaarHash: crypto.createHash("sha256").update(aadhaar).digest("hex"), aadhaarMasked: "99••••••••00" });

  const match = await request("/api/donors/possible-duplicates", bankToken, "POST", { aadhaar });
  assert.equal(match.status, 200);
  assert.equal(match.body.data.matches, 1);
  assert.equal(match.body.data.donors[0].donorId, donorId);
  assert.equal(Object.hasOwn(match.body.data.donors[0], "aadhaarHash"), false);

  const invalid = await request("/api/donors/possible-duplicates", bankToken, "POST", { aadhaar: "123" });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.errorCode, "INVALID_DUPLICATE_LOOKUP");

  const hospitalDenied = await request("/api/donors/possible-duplicates", hospitalToken, "POST", { aadhaar });
  assert.equal(hospitalDenied.status, 403);
});

test("concurrent donor registrations with one manual ID return the established duplicate response", async () => {
  const manualDonorId = `TEST-MANUAL-RACE-${crypto.randomUUID().slice(0, 12)}`;
  tracked.manualDonorIds.push(manualDonorId);
  const makePayload = name => ({
    name,
    manualDonorId,
    unitNumber: `UNIT-${crypto.randomUUID().slice(0, 10)}`,
    maritalStatus: "UNMARRIED",
    aadhaar: String(crypto.randomInt(100000000000, 999999999999)),
    dob: "1990-01-01",
    bloodGroup: "O+",
    status: "Active"
  });

  const responses = await Promise.all([
    request("/api/donors", bankToken, "POST", makePayload("Concurrent Donor A")),
    request("/api/donors", bankToken, "POST", makePayload("Concurrent Donor B"))
  ]);
  const created = responses.filter(response => response.status === 201);
  const duplicates = responses.filter(response => response.status === 409);
  assert.equal(created.length, 1);
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].body.errorCode, "MANUAL_DONOR_ID_EXISTS");
  tracked.donors.push(created[0].body.data.donorId);
  assert.equal(await Donor.countDocuments({ manualDonorId }), 1);
  assert.equal(await AuditLog.countDocuments({ entityId: created[0].body.data.donorId, action: "DONOR_CREATED" }), 1);
});

test("donor API rejects unrestricted trait values and malformed non-historical heights", async () => {
  const invalidValues = [
    ["complexion", "Dark", "INVALID_DONOR_TRAIT"],
    ["eyeColour", "Green", "INVALID_DONOR_TRAIT"],
    ["hairColour", "Blonde", "INVALID_DONOR_TRAIT"],
    ["build", "Heavy", "INVALID_DONOR_TRAIT"],
    ["height", `invalid-height-${runId}`, "INVALID_HEIGHT"]
  ];

  for (const [field, value, errorCode] of invalidValues) {
    const manualDonorId = `TEST-INVALID-${field}-${crypto.randomUUID().slice(0, 12)}`;
    tracked.manualDonorIds.push(manualDonorId);
    const response = await request("/api/donors", bankToken, "POST", {
      name: "Invalid donor fixture",
      manualDonorId,
      unitNumber: `UNIT-${crypto.randomUUID().slice(0, 10)}`,
      maritalStatus: "UNMARRIED",
      aadhaar: String(crypto.randomInt(100000000000, 999999999999)),
      dob: "1990-01-01",
      bloodGroup: "O+",
      [field]: value
    });
    assert.equal(response.status, 400, `${field} should be rejected`);
    assert.equal(response.body.errorCode, errorCode);
    assert.equal(await Donor.exists({ manualDonorId }), null);
  }
});

test("donor registration accepts a donor without a Unit Number", async () => {
  const manualDonorId = `TEST-UNIT-OPTIONAL-${crypto.randomUUID().slice(0, 20)}`;
  tracked.manualDonorIds.push(manualDonorId);
  const response = await request("/api/donors", bankToken, "POST", {
    name: "Optional Unit Number fixture",
    manualDonorId,
    maritalStatus: "UNMARRIED",
    aadhaar: String(crypto.randomInt(100000000000, 999999999999)),
    dob: "1990-01-01",
    bloodGroup: "O+"
  });
  assert.equal(response.status, 201);
  tracked.donors.push(response.body.data.donorId);
  assert.equal(Object.hasOwn(response.body.data, "unitNumber"), false);
  assert.equal(await Donor.exists({ manualDonorId, unitNumber: { $exists: true, $ne: "" } }), null);
});

test("donor registration accepts ages 21 and 55 and rejects ages outside that range", async () => {
  const now = new Date();
  const dobForAge = age => new Date(Date.UTC(now.getUTCFullYear() - age, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
  for (const [age, expectedStatus] of [[20, 400], [21, 201], [55, 201], [56, 400]]) {
    const manualDonorId = `TEST-AGE-${age}-${crypto.randomUUID().slice(0, 20)}`;
    tracked.manualDonorIds.push(manualDonorId);
    const response = await request("/api/donors", bankToken, "POST", {
      name: `Age boundary ${age}`,
      manualDonorId,
      maritalStatus: "UNMARRIED",
      aadhaar: String(crypto.randomInt(100000000000, 999999999999)),
      dob: dobForAge(age),
      bloodGroup: "O+"
    });
    assert.equal(response.status, expectedStatus, `age ${age}`);
    if (expectedStatus === 201) tracked.donors.push(response.body.data.donorId);
    else assert.equal(response.body.errorCode, "DONOR_AGE_INELIGIBLE");
  }
});

test("audit API projects legacy payload fields without rewriting the stored event", async () => {
  const entityId = `TEST-AUDIT-PRIVACY-${runId}-${crypto.randomUUID()}`;
  const log = await AuditLog.create({
    userId: "test-actor",
    role: "ART_BANK_STAFF",
    action: "AUDIT_PRIVACY_FIXTURE",
    entity: "AuditPrivacyFixture",
    entityId,
    summary: "fixture summary with sensitive text",
    oldValues: { aadhaar: "fixture-sensitive-value" },
    newValues: { status: "RELEASED", payload: { aadhaar: "fixture-sensitive-value" } }
  });
  tracked.auditIds.push(log._id);

  const response = await request("/api/audit?entity=AuditPrivacyFixture", superAdminToken);
  assert.equal(response.status, 200);
  const projected = response.body.data.logs.find(item => item.entityId === entityId);
  assert.ok(projected);
  assert.equal(projected.summary, "audit privacy fixture");
  assert.deepEqual(projected.newValues, { status: "RELEASED" });
  assert.equal(Object.hasOwn(projected, "oldValues"), false);
  assert.equal(JSON.stringify(projected).includes("fixture-sensitive-value"), false);
  const stored = await AuditLog.findById(log._id).lean();
  assert.equal(stored.oldValues.aadhaar, "fixture-sensitive-value");
});

async function withInjectedFailure(target, method, replacement, callback) {
  const original = target[method];
  target[method] = replacement(original);
  try {
    return await callback();
  } finally {
    target[method] = original;
  }
}

before(async () => {
  assertTestDatabaseUri();
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  assert.equal(mongoose.connection.name, "parenthood_phase1_test", "Connected database must be parenthood_phase1_test");

  const bankUser = await User.create({ username: `phase1a-bank-${runId}`, passwordHash: "test-only", role: "ART_BANK_ADMIN", sessionVersion: 1, active: true });
  const staffUser = await User.create({ username: `phase1a-staff-${runId}`, passwordHash: "test-only", role: "ART_BANK_STAFF", sessionVersion: 1, active: true });
  staffUsername = staffUser.username;
  const hospitalUser = await User.create({ username: `phase1a-hospital-${runId}`, passwordHash: "test-only", role: "HOSPITAL_USER", hospitalId, centreId, sessionVersion: 1, active: true });
  const superAdmin = await User.create({ username: `phase1a-super-${runId}`, passwordHash: "test-only", role: "SUPER_ADMIN", sessionVersion: 1, active: true });
  const chainCeo = await User.create({ username: `phase1a-chain-ceo-${runId}`, passwordHash: "test-only", role: "CHAIN_CEO", chainId: `TEST-CHAIN-${runId}`, sessionVersion: 1, active: true });
  tracked.users.push(bankUser._id, staffUser._id, hospitalUser._id, superAdmin._id, chainCeo._id);
  hospitalUserId = String(hospitalUser._id);
  superAdminId = String(superAdmin._id);
  bankToken = tokenFor(bankUser, `phase1a-bank-session-${runId}`);
  staffToken = tokenFor(staffUser, `phase1a-staff-session-${runId}`);
  hospitalToken = tokenFor(hospitalUser, `phase1a-hospital-session-${runId}`);
  superAdminToken = tokenFor(superAdmin, `phase1a-super-session-${runId}`);
  chainCeoToken = tokenFor(chainCeo, `phase1a-chain-ceo-session-${runId}`);

  server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "0.0.0.0", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    if (mongoose.connection.readyState === 1) {
      const manualDonors = tracked.manualDonorIds.length
        ? await Donor.find({ manualDonorId: { $in: tracked.manualDonorIds } }).select("donorId").lean()
        : [];
      const testDonorIds = [...new Set([...tracked.donors, ...manualDonors.map(donor => donor.donorId)])];
      const testBatches = await Batch.find({
        $or: [
          { batchId: { $in: tracked.batches } },
          { "donor.donorId": { $in: testDonorIds } }
        ]
      }).select("batchId").lean();
      const testBatchIds = testBatches.map(batch => batch.batchId);
      const vialFilters = [];
      if (tracked.vials.length) vialFilters.push({ vialId: { $in: tracked.vials } });
      if (testBatchIds.length) vialFilters.push({ batchId: { $in: testBatchIds } });
      if (testDonorIds.length) vialFilters.push({ donorId: { $in: testDonorIds } });
      if (vialFilters.length) await Vial.deleteMany({ $or: vialFilters });
      if (testBatchIds.length) await Batch.deleteMany({ batchId: { $in: testBatchIds } });
      if (tracked.orders.length) await Order.deleteMany({ orderId: { $in: tracked.orders } });
      if (tracked.couples.length) await Couple.deleteMany({ coupleId: { $in: tracked.couples } });
      if (tracked.patients.length) await Patient.deleteMany({ patientId: { $in: tracked.patients } });
      if (tracked.attachments.length) await Attachment.deleteMany({ attachmentId: { $in: tracked.attachments } });
      if (tracked.donors.length) await Donor.deleteMany({ donorId: { $in: tracked.donors } });
      if (tracked.manualDonorIds.length) await Donor.deleteMany({ manualDonorId: { $in: tracked.manualDonorIds } });
      const auditEntityIds = [...testDonorIds, ...tracked.batches, ...tracked.orders, ...tracked.vials, ...tracked.attachments, ...tracked.users.map(id => String(id))];
      if (auditEntityIds.length) await AuditLog.collection.deleteMany({ entityId: { $in: auditEntityIds } });
      if (tracked.auditIds.length) await AuditLog.collection.deleteMany({ _id: { $in: tracked.auditIds } });
      if (tracked.users.length) await User.deleteMany({ _id: { $in: tracked.users } });
    }
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await mongoose.disconnect();
  }
});

test("batch creation commits batch and numbered vial IDs beginning at 3", async () => {
  const donor = await createDonor();
  const collectedAt = new Date().toISOString().slice(0, 10);
  const response = await request("/api/batches", bankToken, "POST", {
    donorId: donor.donorId,
    batchDate: new Date().toISOString(),
    collectionAt: collectedAt,
    vialCount: 2,
    bloodGroup: "A+",
    stockClassification: "KARYOTYPE_TESTED"
  });
  if (response.status === 201 && response.body?.data) {
    if (response.body.data.batch?.batchId) tracked.batches.push(response.body.data.batch.batchId);
    if (Array.isArray(response.body.data.vials)) tracked.vials.push(...response.body.data.vials.map(vial => vial.vialId).filter(Boolean));
  }
  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.vials.length, 2);
  // Month letter / day / 2-digit year of the collection date, then -2, -3 for later batches that day.
  assert.match(response.body.data.batch.batchId, new RegExp(`^${batchDayKey(new Date(`${collectedAt}T00:00:00.000Z`))}(-\\d+)?$`));
  assert.deepEqual(response.body.data.vials.map(vial => vial.vialId), [1, 2].map(number => `${response.body.data.batch.batchId}-V${number}`));
  assert.ok(response.body.data.vials.every(vial => vial.bloodGroup === "O+" && vial.stockClassification === "KARYOTYPE_TESTED"));
  assert.equal(await Vial.countDocuments({ batchId: response.body.data.batch.batchId }), 2);
});

test("a back-dated batch whose quarantine has already ended is created as released stock", async () => {
  const donor = await createDonor();
  const now = new Date();
  const collectedAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 7, 1)).toISOString().slice(0, 10);
  const response = await request("/api/batches", bankToken, "POST", {
    donorId: donor.donorId, batchDate: now.toISOString(), collectionAt: collectedAt, vialCount: 2, stockClassification: "NORMAL_STOCK"
  });
  if (response.status === 201 && response.body?.data) {
    tracked.batches.push(response.body.data.batch.batchId);
    tracked.vials.push(...response.body.data.vials.map(vial => vial.vialId));
  }
  assert.equal(response.status, 201);
  assert.equal(response.body.data.batch.releaseStatus, "RELEASED");
  // A back-dated batch is numbered by its collection month, not the month it was entered.
  assert.ok(response.body.data.batch.batchId.startsWith(batchDayKey(new Date(`${collectedAt}T00:00:00.000Z`))), response.body.data.batch.batchId);
  const vials = await Vial.find({ batchId: response.body.data.batch.batchId }).lean();
  assert.equal(vials.length, 2);
  assert.ok(vials.every(vial => vial.status === "AVAILABLE_AT_ART_BANK"));
  assert.deepEqual(vials[0].statusHistory.map(event => event.status), ["QUARANTINED", "AVAILABLE_AT_ART_BANK"]);
});

test("batches on the same day are numbered, work in URLs, and are renamed when the collection date is corrected", async () => {
  const now = new Date();
  const isoDay = daysAgo => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysAgo)).toISOString().slice(0, 10);
  const collectedAt = isoDay(1);
  const dayKey = batchDayKey(new Date(`${collectedAt}T00:00:00.000Z`));
  const create = async () => {
    const donor = await createDonor();
    const response = await request("/api/batches", bankToken, "POST", { donorId: donor.donorId, collectionAt: collectedAt, vialCount: 2, stockClassification: "NORMAL_STOCK" });
    if (response.status === 201) {
      tracked.batches.push(response.body.data.batch.batchId);
      tracked.vials.push(...response.body.data.vials.map(vial => vial.vialId));
    }
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body.data.batch.batchId;
  };
  const first = await create();
  const second = await create();
  const numberOf = id => (id === dayKey ? 1 : Number(id.slice(dayKey.length + 1)));
  assert.ok(first === dayKey || first.startsWith(`${dayKey}-`), first);
  assert.equal(second, `${dayKey}-${numberOf(first) + 1}`);

  // People see the same ID for every batch of the day; the -2 ending never appears in exports.
  const csvResponse = await fetch(`${baseUrl}/api/reports/quarantine.csv`, { headers: { authorization: `Bearer ${superAdminToken}` } });
  assert.equal(csvResponse.status, 200);
  const csv = await csvResponse.text();
  assert.ok(csv.includes(`"${dayKey}"`), "quarantine export shows the day's batch ID");
  assert.equal(csv.includes(`"${second}"`), false, "quarantine export hides the internal same-day number");

  // The slashes in the ID survive the URL when encoded.
  const corrected = isoDay(2);
  const correctedKey = batchDayKey(new Date(`${corrected}T00:00:00.000Z`));
  const edit = await request(`/api/batches/${encodeURIComponent(second)}`, superAdminToken, "PUT", { collectionAt: corrected });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  const renamed = edit.body.data.batchId;
  tracked.batches.push(renamed);
  assert.ok(renamed === correctedKey || renamed.startsWith(`${correctedKey}-`), renamed);
  assert.ok(edit.body.message.endsWith(`the new batch ID is ${correctedKey}.`), edit.body.message);
  assert.equal(await Batch.countDocuments({ batchId: second }), 0);
  assert.equal(await Vial.countDocuments({ batchId: second }), 0);
  const vials = await Vial.find({ batchId: renamed }).sort({ vialId: 1 }).lean();
  tracked.vials.push(...vials.map(vial => vial.vialId));
  assert.deepEqual(vials.map(vial => vial.vialId), [`${renamed}-V1`, `${renamed}-V2`]);

  const removed = await request(`/api/batches/${encodeURIComponent(renamed)}`, superAdminToken, "DELETE");
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(await Batch.countDocuments({ batchId: renamed }), 0);
});

test("batch collection enforces date-only input and a six-month donor interval", async () => {
  const donor = await createDonor();
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const recentCollection = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
  const previousBatchId = `TEST-INTERVAL-BATCH-${runId}-${crypto.randomUUID()}`;
  tracked.batches.push(previousBatchId);
  await Batch.create({ batchId: previousBatchId, donor: { donorId: donor.donorId }, collectionAt: recentCollection, vialCount: 3 });

  const blocked = await request("/api/batches", bankToken, "POST", {
    donorId: donor.donorId, collectionAt: today.toISOString().slice(0, 10), vialCount: 2
  });
  assert.equal(blocked.status, 400);
  assert.equal(blocked.body.errorCode, "DONOR_COLLECTION_INTERVAL");
  assert.ok(blocked.body.data?.nextAllowedDate);

  const dateTime = await request("/api/batches", bankToken, "POST", {
    donorId: donor.donorId, collectionAt: `${today.toISOString().slice(0, 10)}T09:30`, vialCount: 2
  });
  assert.equal(dateTime.status, 400);
  assert.equal(dateTime.body.errorCode, "INVALID_BATCH_DATES");

  const invalidCount = await request("/api/batches", bankToken, "POST", {
    donorId: donor.donorId, collectionAt: today.toISOString().slice(0, 10), vialCount: 3
  });
  assert.equal(invalidCount.status, 400);
  assert.equal(invalidCount.body.errorCode, "INVALID_BATCH");

  const earlyQuarantine = await request("/api/batches", bankToken, "POST", {
    donorId: donor.donorId,
    collectionAt: today.toISOString().slice(0, 10),
    quarantineEnd: today.toISOString().slice(0, 10),
    vialCount: 1
  });
  assert.equal(earlyQuarantine.status, 400);
  assert.equal(earlyQuarantine.body.errorCode, "INVALID_QUARANTINE_END");
});

test("batch collection allows the six-month boundary and persists the donor blood group", async () => {
  const donor = await createDonor();
  const now = new Date();
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const sixMonthsAgo = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 6, 1));
  const previousBatchId = `TEST-INTERVAL-BOUNDARY-${runId}-${crypto.randomUUID()}`;
  tracked.batches.push(previousBatchId);
  await Batch.create({ batchId: previousBatchId, donor: { donorId: donor.donorId }, collectionAt: sixMonthsAgo, vialCount: 3 });

  const response = await request("/api/batches", bankToken, "POST", {
    donorId: donor.donorId,
    batchDate: now.toISOString(),
    collectionAt: today.toISOString().slice(0, 10),
    vialCount: 2,
    bloodGroup: "A+",
    stockClassification: "NORMAL_STOCK"
  });
  if (response.status === 201 && response.body?.data) {
    tracked.batches.push(response.body.data.batch.batchId);
    tracked.vials.push(...response.body.data.vials.map(vial => vial.vialId));
  }
  assert.equal(response.status, 201);
  assert.equal(response.body.data.batch.bloodGroup, "O+");
  assert.match(response.body.data.batch.batchId, new RegExp(`^${batchDayKey(today)}(-\\d+)?$`));
  assert.deepEqual(response.body.data.vials.map(vial => vial.vialId), [1, 2].map(number => `${response.body.data.batch.batchId}-V${number}`));
  assert.equal(new Date(response.body.data.batch.quarantineEnd).toISOString().slice(0, 10), addCalendarMonths(today, 6).toISOString().slice(0, 10));
  assert.equal((await Donor.findById(donor._id)).lastCollectionAt.toISOString().slice(0, 10), today.toISOString().slice(0, 10));
});

test("ART Bank can create a hospital dispatch order with its audit event", async () => {
  const response = await request("/api/orders", bankToken, "POST", {
    hospitalId,
    centreId,
    items: [{ bloodGroup: "AB+", quantity: 1 }],
    purpose: "Phase 1A bank dispatch order test"
  });
  assert.equal(response.status, 201);
  const orderId = response.body.data.orderId;
  tracked.orders.push(orderId);
  assert.equal(response.body.data.status, "PENDING");
  const audit = await AuditLog.findOne({ entity: "Order", entityId: orderId, action: "BANK_DISPATCH_ORDER_CREATED" }).lean();
  assert.ok(audit);
  tracked.auditIds.push(audit._id);
});

test("pending hospital stock can be donor-linked and dispatch rejects another donor's vials", async () => {
  const donor = await createDonor();
  const availableVial = await createVial({ status: "AVAILABLE_AT_ART_BANK" });
  const quarantinedVial = await createVial({ status: "QUARANTINED", quarantineEnd: new Date(Date.now() + 60_000) });
  await Vial.updateMany(
    { _id: { $in: [availableVial._id, quarantinedVial._id] } },
    { $set: { donorId: donor.donorId } }
  );

  const stock = await request("/api/donors/available-stock", bankToken);
  assert.equal(stock.status, 200);
  const availableDonor = stock.body.data.find(item => item.donorId === donor.donorId);
  assert.equal(availableDonor.availableVialCount, 1);
  assert.deepEqual(availableDonor.bloodGroups, [{ bloodGroup: "O+", count: 1 }]);

  const created = await request("/api/orders", bankToken, "POST", {
    hospitalId, centreId, donorId: donor.donorId, items: [{ bloodGroup: "O+", quantity: 1 }],
    purpose: "Donor-linked pending stock test"
  });
  assert.equal(created.status, 201);
  tracked.orders.push(created.body.data.orderId);
  assert.equal(created.body.data.donorId, donor.donorId);

  const otherDonor = await createDonor();
  const mismatchedVial = await createVial({ status: "AVAILABLE_AT_ART_BANK" });
  await Vial.updateOne({ _id: mismatchedVial._id }, { $set: { donorId: otherDonor.donorId } });
  const mismatch = await request(`/api/orders/${created.body.data.orderId}/dispatch`, bankToken, "POST", { vialIds: [mismatchedVial.vialId] });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.errorCode, "ORDER_DONOR_MISMATCH");

  const dispatched = await request(`/api/orders/${created.body.data.orderId}/dispatch`, bankToken, "POST", { vialIds: [availableVial.vialId] });
  assert.equal(dispatched.status, 200);
  assert.equal(dispatched.body.data.order.donorId, donor.donorId);
});

test("batch list retains its array and reports complete release-eligible totals", async () => {
  const expectedTotal = await Batch.countDocuments({});
  const expectedEligible = await Batch.countDocuments({ releaseStatus: "QUARANTINED", quarantineEnd: { $lte: new Date() } });
  const response = await request("/api/batches", bankToken);
  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body.data));
  assert.ok(response.body.data.length <= 100);
  assert.deepEqual(response.body.summary, { total: expectedTotal, releaseEligible: expectedEligible });
});

test("batch search and status filters paginate the full matching result set", async () => {
  const donorId = `TEST-BATCH-FILTER-DONOR-${runId}`;
  const batchIds = [`TEST-BATCH-FILTER-${runId}-A`, `TEST-BATCH-FILTER-${runId}-B`];
  tracked.batches.push(...batchIds);
  await Batch.create([
    { batchId: batchIds[0], donor: { donorId }, collectionAt: new Date(), vialCount: 1, releaseStatus: "QUARANTINED" },
    { batchId: batchIds[1], donor: { donorId }, collectionAt: new Date(), vialCount: 1, releaseStatus: "RELEASED" }
  ]);

  const firstPage = await request(`/api/batches?q=${encodeURIComponent(donorId)}&limit=1&skip=0`, bankToken);
  assert.equal(firstPage.status, 200);
  assert.ok(Array.isArray(firstPage.body.data));
  assert.equal(firstPage.body.data.length, 1);
  assert.deepEqual(firstPage.body.pagination, { skip: 0, limit: 1, total: 2, hasMore: true });

  const secondPage = await request(`/api/batches?q=${encodeURIComponent(donorId)}&limit=1&skip=1`, bankToken);
  assert.equal(secondPage.status, 200);
  assert.equal(secondPage.body.data.length, 1);
  assert.equal(secondPage.body.pagination.hasMore, false);
  assert.notEqual(firstPage.body.data[0].batchId, secondPage.body.data[0].batchId);

  const released = await request(`/api/batches?q=${encodeURIComponent(donorId)}&status=RELEASED`, bankToken);
  assert.equal(released.status, 200);
  assert.equal(released.body.pagination.total, 1);
  assert.equal(released.body.data[0].batchId, batchIds[1]);

  // Symbols are ignored when matching IDs, and regex characters are never interpreted.
  const metacharacterSearch = await request(`/api/batches?q=${encodeURIComponent(`${donorId}.*`)}`, bankToken);
  assert.equal(metacharacterSearch.status, 200);
  assert.equal(metacharacterSearch.body.pagination.total, 2);
  const compactSearch = await request(`/api/batches?q=${encodeURIComponent(donorId.replace(/-/g, ""))}`, bankToken);
  assert.equal(compactSearch.body.pagination.total, 2);
  const bracketSearch = await request(`/api/batches?q=${encodeURIComponent("([")}`, bankToken);
  assert.equal(bracketSearch.status, 200);

  const donor = await createDonor();
  const legacyBatchId = `TEST-BATCH-UNIT-SEARCH-${runId}`;
  tracked.batches.push(legacyBatchId);
  await Batch.create({
    batchId: legacyBatchId,
    donor: { donorId: donor.donorId },
    collectionAt: new Date(),
    vialCount: 1,
    releaseStatus: "QUARANTINED"
  });
  const unitSearch = await request(`/api/batches?q=${encodeURIComponent(donor.unitNumber.slice(-8))}`, bankToken);
  assert.equal(unitSearch.status, 200);
  assert.equal(unitSearch.body.pagination.total, 1);
  assert.equal(unitSearch.body.data[0].batchId, legacyBatchId);

  const invalidStatus = await request(`/api/batches?status=DISCARDED`, bankToken);
  assert.equal(invalidStatus.status, 400);
  assert.equal(invalidStatus.body.errorCode, "INVALID_BATCH_STATUS");
});

test("donor-linked batch and vial histories are available through all API pages", async () => {
  const donor = await createDonor();
  const batchIds = [
    `TEST-DONOR-HISTORY-BATCH-${runId}-${crypto.randomUUID()}`,
    `TEST-DONOR-HISTORY-BATCH-${runId}-${crypto.randomUUID()}`
  ];
  const vialIds = [
    `TEST-DONOR-HISTORY-VIAL-${runId}-${crypto.randomUUID()}`,
    `TEST-DONOR-HISTORY-VIAL-${runId}-${crypto.randomUUID()}`
  ];
  tracked.batches.push(...batchIds);
  tracked.vials.push(...vialIds);
  await Batch.create(batchIds.map(batchId => ({
    batchId,
    donor: { donorId: donor.donorId },
    collectionAt: new Date(),
    vialCount: 1,
    releaseStatus: "QUARANTINED"
  })));
  await Vial.create(vialIds.map((vialId, index) => ({
    vialId,
    donorId: donor.donorId,
    batchId: batchIds[index],
    bloodGroup: "O+",
    status: "QUARANTINED",
    currentLocation: "ART Bank"
  })));

  const batchPages = [];
  let batchSkip = 0;
  let batchPage;
  do {
    const response = await request(`/api/batches?q=${encodeURIComponent(donor.donorId)}&limit=1&skip=${batchSkip}`, bankToken);
    assert.equal(response.status, 200);
    batchPages.push(...response.body.data);
    batchPage = response.body.pagination;
    batchSkip += batchPage.limit;
  } while (batchPage.hasMore);
  assert.equal(batchPage.total, 2);
  assert.deepEqual(new Set(batchPages.map(batch => batch.batchId)), new Set(batchIds));

  const vialPages = [];
  let vialSkip = 0;
  let vialPage;
  do {
    const response = await request(`/api/vials?donorId=${encodeURIComponent(donor.donorId)}&limit=1&skip=${vialSkip}`, bankToken);
    assert.equal(response.status, 200);
    vialPages.push(...response.body.data);
    vialPage = response.body.pagination;
    vialSkip += vialPage.limit;
  } while (vialPage.hasMore);
  assert.equal(vialPage.total, 2);
  assert.deepEqual(new Set(vialPages.map(vial => vial.vialId)), new Set(vialIds));
  assert.ok(vialPages.every(vial => vial.donorId === donor.donorId));
});

test("batch creation rolls back batch write if vial insertion fails", async () => {
  const donor = await createDonor();
  const originalInsertMany = Vial.insertMany;
  let createdBatchId;
  const originalBatchCreate = Batch.create;
  Batch.create = async function (...args) {
    const created = await originalBatchCreate.apply(this, args);
    createdBatchId = created[0].batchId;
    tracked.batches.push(createdBatchId);
    return created;
  };
  try {
    await withInjectedFailure(Vial, "insertMany", original => async function (...args) {
      await original.apply(this, args);
      throw new Error("injected vial insert failure");
    }, async () => {
      const collectedAt = new Date().toISOString().slice(0, 10);
      const response = await request("/api/batches", bankToken, "POST", {
        donorId: donor.donorId, batchDate: new Date().toISOString(), collectionAt: collectedAt, vialCount: 2, bloodGroup: "O+"
      });
      assert.equal(response.status, 500);
      assert.equal(response.body.errorCode, "BATCH_CREATE_ERROR");
    });
  } finally {
    Batch.create = originalBatchCreate;
  }
  assert.ok(createdBatchId);
  assert.equal(await Batch.countDocuments({ batchId: createdBatchId }), 0);
  assert.equal(await Vial.countDocuments({ batchId: createdBatchId }), 0);
});

test("batch release commits batch and vial status changes together", async () => {
  const batchId = `TEST-BATCH-${runId}-${crypto.randomUUID()}`;
  tracked.batches.push(batchId);
  const expiredAt = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
  await Batch.create({ batchId, collectionAt: expiredAt, vialCount: 1, quarantineStart: expiredAt, quarantineEnd: expiredAt, releaseStatus: "QUARANTINED" });
  const vial = await createVial({ status: "QUARANTINED", quarantineEnd: expiredAt, vialId: `TEST-VIAL-${runId}-${crypto.randomUUID()}` });
  vial.batchId = batchId;
  await vial.save();
  const response = await request(`/api/batches/${batchId}/release`, bankToken, "POST", {});
  assert.equal(response.status, 200);
  assert.equal(response.body.data.batch.releaseStatus, "RELEASED");
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "AVAILABLE_AT_ART_BANK");
});

test("release-ready releases every quarantined batch whose quarantine has ended and leaves active ones", async () => {
  const expiredAt = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
  const readyId = `TEST-BATCH-${runId}-${crypto.randomUUID()}`;
  const activeId = `TEST-BATCH-${runId}-${crypto.randomUUID()}`;
  tracked.batches.push(readyId, activeId);
  const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await Batch.create({ batchId: readyId, collectionAt: expiredAt, vialCount: 1, quarantineStart: expiredAt, quarantineEnd: expiredAt, releaseStatus: "QUARANTINED" });
  await Batch.create({ batchId: activeId, collectionAt: new Date(), vialCount: 1, quarantineStart: new Date(), quarantineEnd: future, releaseStatus: "QUARANTINED" });
  const readyVial = await createVial({ status: "QUARANTINED", quarantineEnd: expiredAt });
  readyVial.batchId = readyId;
  await readyVial.save();

  const response = await request("/api/batches/release-ready", bankToken, "POST", {});
  assert.equal(response.status, 200);
  assert.ok(response.body.data.results.some(item => item.batchId === readyId && item.ok));
  assert.equal(response.body.data.results.some(item => item.batchId === activeId), false);
  assert.equal((await Batch.findOne({ batchId: readyId })).releaseStatus, "RELEASED");
  assert.equal((await Batch.findOne({ batchId: activeId })).releaseStatus, "QUARANTINED");
  assert.equal((await Vial.findOne({ vialId: readyVial.vialId })).status, "AVAILABLE_AT_ART_BANK");
});

test("batch release rejects a quarantine period shorter than six months", async () => {
  const batchId = `TEST-BATCH-${runId}-${crypto.randomUUID()}`;
  tracked.batches.push(batchId);
  const collectionAt = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const tooEarlyEnd = new Date(Date.now() - 1000);
  await Batch.create({ batchId, collectionAt, vialCount: 1, quarantineStart: collectionAt, quarantineEnd: tooEarlyEnd, releaseStatus: "QUARANTINED" });
  const vial = await createVial({ status: "QUARANTINED", quarantineEnd: tooEarlyEnd });
  vial.batchId = batchId;
  await vial.save();

  const response = await request(`/api/batches/${batchId}/release`, bankToken, "POST", {});
  assert.equal(response.status, 400);
  assert.equal(response.body.errorCode, "QUARANTINE_ACTIVE");
  assert.equal((await Batch.findOne({ batchId })).releaseStatus, "QUARANTINED");
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "QUARANTINED");
});

test("batch release rolls back batch update if vial update fails", async () => {
  const batchId = `TEST-BATCH-${runId}-${crypto.randomUUID()}`;
  tracked.batches.push(batchId);
  const expiredAt = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
  await Batch.create({ batchId, collectionAt: expiredAt, vialCount: 1, quarantineStart: expiredAt, quarantineEnd: expiredAt, releaseStatus: "QUARANTINED" });
  const vial = await createVial({ status: "QUARANTINED", quarantineEnd: expiredAt, vialId: `TEST-VIAL-${runId}-${crypto.randomUUID()}` });
  vial.batchId = batchId;
  await vial.save();
  await withInjectedFailure(Vial, "updateMany", original => async function (...args) {
    await original.apply(this, args);
    throw new Error("injected batch vial update failure");
  }, async () => {
    const response = await request(`/api/batches/${batchId}/release`, bankToken, "POST", {});
    assert.equal(response.status, 500);
    assert.equal(response.body.errorCode, "BATCH_RELEASE_ERROR");
  });
  assert.equal((await Batch.findOne({ batchId })).releaseStatus, "QUARANTINED");
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "QUARANTINED");
});

test("batch release aborts when quarantined vial count differs from batch.vialCount", async () => {
  const batchId = `TEST-BATCH-${runId}-${crypto.randomUUID()}`;
  tracked.batches.push(batchId);
  const expiredAt = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
  const originalBatch = await Batch.create({
    batchId,
    collectionAt: expiredAt,
    vialCount: 10,
    quarantineStart: expiredAt,
    quarantineEnd: expiredAt,
    releaseStatus: "QUARANTINED",
    notes: "preserve on mismatch"
  });
  const vials = [];
  for (let index = 0; index < 8; index++) {
    const vial = await createVial({ status: "QUARANTINED", quarantineEnd: expiredAt });
    vial.batchId = batchId;
    await vial.save();
    vials.push(vial);
  }
  const originalVialStates = await Vial.find({ vialId: { $in: vials.map(vial => vial.vialId) } }).lean();

  const response = await request(`/api/batches/${batchId}/release`, bankToken, "POST", { releaseReason: "test release" });
  assert.equal(response.status, 500);
  assert.equal(response.body.errorCode, "BATCH_RELEASE_ERROR");
  assert.equal(response.body.message, "Failed to release batch");

  const batchAfter = await Batch.findOne({ batchId }).lean();
  assert.equal(batchAfter.releaseStatus, originalBatch.releaseStatus);
  assert.equal(batchAfter.approvedBy, originalBatch.approvedBy);
  assert.equal(batchAfter.notes, originalBatch.notes);
  assert.equal(batchAfter.updatedAt.getTime(), originalBatch.updatedAt.getTime());
  const vialsAfter = await Vial.find({ vialId: { $in: vials.map(vial => vial.vialId) } }).lean();
  assert.equal(vialsAfter.length, 8);
  for (const original of originalVialStates) {
    const current = vialsAfter.find(vial => vial.vialId === original.vialId);
    assert.ok(current);
    assert.equal(current.status, original.status);
    assert.deepEqual(current.statusHistory, original.statusHistory);
    assert.equal(current.updatedAt.getTime(), original.updatedAt.getTime());
  }
});

test("only one simultaneous release of the same batch succeeds", async () => {
  const batchId = `TEST-BATCH-${runId}-${crypto.randomUUID()}`;
  tracked.batches.push(batchId);
  const expiredAt = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
  await Batch.create({ batchId, collectionAt: expiredAt, vialCount: 1, quarantineStart: expiredAt, quarantineEnd: expiredAt, releaseStatus: "QUARANTINED" });
  const vial = await createVial({ status: "QUARANTINED", quarantineEnd: expiredAt });
  vial.batchId = batchId;
  await vial.save();

  const results = await Promise.all([
    request(`/api/batches/${batchId}/release`, bankToken, "POST", {}),
    request(`/api/batches/${batchId}/release`, bankToken, "POST", {})
  ]);
  assert.equal(results.filter(result => result.status === 200).length, 1);
  const loser = results.find(result => result.status !== 200);
  assert.equal(loser.status, 400);
  assert.equal(loser.body.errorCode, "INVALID_RELEASE_STATUS");
  assert.equal(loser.body.message, "Batch is not in quarantine");
  assert.equal((await Batch.findOne({ batchId })).releaseStatus, "RELEASED");
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "AVAILABLE_AT_ART_BANK");
});

test("order dispatch commits order and vial changes together", async () => {
  const historicalVial = await createVial({ status: "RETURNED_BEFORE_MAPPING" });
  const historicalBefore = await Vial.findOne({ vialId: historicalVial.vialId }).lean();
  const vial = await createVial();
  const order = await createOrder();
  const response = await request(`/api/orders/${order.orderId}/dispatch`, bankToken, "POST", { vialIds: [vial.vialId], courierDetails: { reference: "test" } });
  assert.equal(response.status, 200);
  // Direct delivery: the vials land in the hospital's stock with no receipt step.
  assert.equal(response.body.data.order.status, "RECEIVED");
  assert.equal(response.body.data.vials[0].status, "UNUSED_AT_HOSPITAL");
  assert.deepEqual(response.body.data.order.vialIds, [vial.vialId]);
  assert.deepEqual(response.body.data.vials[0].statusHistory.slice(-2).map(event => event.status), ["DISPATCHED", "UNUSED_AT_HOSPITAL"]);
  const historicalAfter = await Vial.findOne({ vialId: historicalVial.vialId }).lean();
  assert.equal(historicalAfter.status, historicalBefore.status);
  assert.deepEqual(historicalAfter.statusHistory, historicalBefore.statusHistory);
});

test("order dispatch rolls back vial claims if the later order update fails", async () => {
  const vial = await createVial();
  const order = await createOrder();
  await withInjectedFailure(Order, "findOneAndUpdate", original => async function (filter, ...args) {
    if (filter && filter.status === "PENDING") throw new Error("injected dispatch order update failure");
    return original.call(this, filter, ...args);
  }, async () => {
    const response = await request(`/api/orders/${order.orderId}/dispatch`, bankToken, "POST", { vialIds: [vial.vialId] });
    assert.equal(response.status, 500);
    assert.equal(response.body.errorCode, "ORDER_DISPATCH_ERROR");
  });
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "AVAILABLE_AT_ART_BANK");
  assert.equal((await Order.findOne({ orderId: order.orderId })).status, "PENDING");
});

test("only one concurrent dispatch can claim a shared vial", async () => {
  const vial = await createVial();
  const first = await createOrder();
  const second = await createOrder();
  const results = await Promise.all([
    request(`/api/orders/${first.orderId}/dispatch`, bankToken, "POST", { vialIds: [vial.vialId] }),
    request(`/api/orders/${second.orderId}/dispatch`, bankToken, "POST", { vialIds: [vial.vialId] })
  ]);
  assert.equal(results.filter(result => result.status === 200).length, 1);
  const loser = results.find(result => result.status !== 200);
  assert.equal(loser.status, 400);
  assert.equal(loser.body.errorCode, "VIAL_NOT_AVAILABLE");
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "UNUSED_AT_HOSPITAL");
  assert.equal(await Order.countDocuments({ orderId: { $in: [first.orderId, second.orderId] }, status: "RECEIVED" }), 1);
});

test("order receipt commits order and all vial status changes together", async () => {
  const vial = await createVial({ status: "DISPATCHED", hospital: hospitalId, centre: centreId });
  const order = await createOrder({ status: "DISPATCHED", vialIds: [vial.vialId], donorId: `TEST-DONOR-PRIVATE-${runId}` });
  const response = await request(`/api/orders/${order.orderId}/receive`, hospitalToken, "POST", { vialIds: [vial.vialId] });
  assert.equal(response.status, 200);
  assert.equal(response.body.data.order.status, "RECEIVED");
  assert.equal(response.body.data.vials[0].status, "UNUSED_AT_HOSPITAL");
  assert.equal(Object.hasOwn(response.body.data.order, "donorId"), false);
  for (const field of ["donorId", "batchId", "statusHistory"]) assert.equal(Object.hasOwn(response.body.data.vials[0], field), false);
});

test("hospitals cannot create stock requests; the ART Bank can mark an older dispatch delivered", async () => {
  const denied = await request("/api/orders", hospitalToken, "POST", { hospitalId, centreId, items: [{ bloodGroup: "O+", quantity: 1 }] });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.errorCode, "ORDER_BY_EMAIL");

  const vial = await createVial({ status: "DISPATCHED", hospital: hospitalId, centre: centreId });
  const order = await createOrder({ status: "DISPATCHED", vialIds: [vial.vialId] });
  const delivered = await request(`/api/orders/${order.orderId}/receive`, bankToken, "POST", { vialIds: [vial.vialId] });
  assert.equal(delivered.status, 200);
  assert.equal((await Order.findOne({ orderId: order.orderId })).status, "RECEIVED");
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "UNUSED_AT_HOSPITAL");
});

test("order receipt rolls back vial updates if the later order update fails", async () => {
  const vial = await createVial({ status: "DISPATCHED", hospital: hospitalId, centre: centreId });
  const order = await createOrder({ status: "DISPATCHED", vialIds: [vial.vialId] });
  await withInjectedFailure(Order, "findOneAndUpdate", original => async function (filter, ...args) {
    if (filter && filter.status === "DISPATCHED") throw new Error("injected receipt order update failure");
    return original.call(this, filter, ...args);
  }, async () => {
    const response = await request(`/api/orders/${order.orderId}/receive`, hospitalToken, "POST", { vialIds: [vial.vialId] });
    assert.equal(response.status, 500);
    assert.equal(response.body.errorCode, "VIAL_RECEIVE_ERROR");
  });
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "DISPATCHED");
  assert.equal((await Order.findOne({ orderId: order.orderId })).status, "DISPATCHED");
});

test("only one simultaneous receipt of the same order succeeds", async () => {
  const vial = await createVial({ status: "DISPATCHED", hospital: hospitalId, centre: centreId });
  const order = await createOrder({ status: "DISPATCHED", vialIds: [vial.vialId] });
  const results = await Promise.all([
    request(`/api/orders/${order.orderId}/receive`, hospitalToken, "POST", { vialIds: [vial.vialId] }),
    request(`/api/orders/${order.orderId}/receive`, hospitalToken, "POST", { vialIds: [vial.vialId] })
  ]);
  assert.equal(results.filter(result => result.status === 200).length, 1);
  const loser = results.find(result => result.status !== 200);
  assert.equal(loser.status, 400);
  assert.equal(loser.body.errorCode, "INVALID_ORDER_STATUS");
  assert.equal(loser.body.message, "Order is not in dispatched status");
  assert.equal((await Order.findOne({ orderId: order.orderId })).status, "RECEIVED");
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "UNUSED_AT_HOSPITAL");
});

test("vial mapping commits couple and vial changes together", async () => {
  const vial = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId });
  const couple = await createCouple();
  const response = await request("/api/mappings", hospitalToken, "POST", { coupleId: couple.coupleId, vialId: vial.vialId });
  assert.equal(response.status, 201);
  assert.deepEqual(response.body.data, { coupleId: couple.coupleId, vialId: vial.vialId, coupleStatus: "ACTIVE", vialStatus: "MAPPED_USED" });
  assert.deepEqual((await Couple.findOne({ coupleId: couple.coupleId })).mappedVialIds, [vial.vialId]);
  const mapping = await request(`/api/mappings/${encodeURIComponent(couple.coupleId)}`, hospitalToken);
  assert.equal(mapping.status, 200);
  const [hospitalVial] = mapping.body.data.vials;
  assert.equal(hospitalVial.vialId, vial.vialId);
  for (const field of ["donorId", "batchId", "statusHistory"]) assert.equal(Object.hasOwn(hospitalVial, field), false);
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "MAPPED_USED");
});

test("staff attachment APIs limit identity documents to the uploader while admins retain bank access", async () => {
  const fixtures = [
    { attachmentId: `TEST-ATTACH-${runId}-identity-other`, category: "IDENTITY_DOCUMENT", createdBy: `other-user-${runId}` },
    { attachmentId: `TEST-ATTACH-${runId}-aadhaar-other`, category: "DONOR_AADHAAR", createdBy: `other-user-${runId}` },
    { attachmentId: `TEST-ATTACH-${runId}-aadhaar-own`, category: "DONOR_AADHAAR", createdBy: staffUsername },
    { attachmentId: `TEST-ATTACH-${runId}-bank-doc`, category: "BANK_DOCUMENT", createdBy: `other-user-${runId}` }
  ];
  tracked.attachments.push(...fixtures.map(item => item.attachmentId));
  await Attachment.create(fixtures.map(item => ({
    ...item, hospitalId, centreId, relatedId: `TEST-RELATED-${runId}`, label: item.attachmentId, status: "DRAFT", files: []
  })));

  const staffList = await request("/api/attachments?limit=500", staffToken);
  assert.equal(staffList.status, 200);
  const staffIds = staffList.body.data.map(item => item.attachmentId);
  assert.ok(staffIds.includes(fixtures[2].attachmentId));
  assert.ok(staffIds.includes(fixtures[3].attachmentId));
  assert.ok(!staffIds.includes(fixtures[0].attachmentId));
  assert.ok(!staffIds.includes(fixtures[1].attachmentId));

  const adminList = await request("/api/attachments?limit=500", bankToken);
  assert.equal(adminList.status, 200);
  for (const fixture of fixtures) assert.ok(adminList.body.data.some(item => item.attachmentId === fixture.attachmentId));

  const deniedDownload = await request(`/api/attachments/${encodeURIComponent(fixtures[0].attachmentId)}/files/not-present`, staffToken);
  assert.equal(deniedDownload.status, 404);
  assert.equal(deniedDownload.body.errorCode, "ATTACHMENT_NOT_FOUND");

  const deniedVisibility = await request(`/api/attachments/${encodeURIComponent(fixtures[0].attachmentId)}/visibility`, staffToken, "PATCH", { status: "SUBMITTED" });
  assert.equal(deniedVisibility.status, 404);
  assert.equal(deniedVisibility.body.errorCode, "ATTACHMENT_NOT_FOUND");
  assert.equal((await Attachment.findOne({ attachmentId: fixtures[0].attachmentId }).lean()).status, "DRAFT");

  // Staff can reach their own donor Aadhaar upload, but donor Aadhaar cards are never shared with hospitals.
  const ownVisibility = await request(`/api/attachments/${encodeURIComponent(fixtures[2].attachmentId)}/visibility`, staffToken, "PATCH", { status: "SUBMITTED" });
  assert.equal(ownVisibility.status, 409);
  assert.equal(ownVisibility.body.errorCode, "DONOR_AADHAAR_NOT_SHAREABLE");
  const bankDocVisibility = await request(`/api/attachments/${encodeURIComponent(fixtures[3].attachmentId)}/visibility`, staffToken, "PATCH", { status: "SUBMITTED" });
  assert.equal(bankDocVisibility.status, 200);
  assert.equal(bankDocVisibility.body.data.status, "SUBMITTED");
});

test("hospital attachment list and download never expose donor Aadhaar scans", async () => {
  const fixtures = [
    { attachmentId: `TEST-ATTACH-HOSPITAL-${runId}-aadhaar`, category: "DONOR_AADHAAR", status: "SUBMITTED" },
    { attachmentId: `TEST-ATTACH-HOSPITAL-${runId}-couple-id`, category: "IDENTITY_DOCUMENT", status: "SUBMITTED" },
    { attachmentId: `TEST-ATTACH-HOSPITAL-${runId}-bank-doc`, category: "BANK_DOCUMENT", status: "SUBMITTED" }
  ];
  tracked.attachments.push(...fixtures.map(item => item.attachmentId));
  await Attachment.create(fixtures.map(item => ({
    ...item,
    hospitalId,
    centreId,
    relatedId: `TEST-ATTACHMENT-RELATED-${runId}`,
    label: item.attachmentId,
    createdBy: "phase1a-bank-uploader",
    files: [{ fileId: "test-file", originalName: "test.pdf", label: "test", storageName: "unread-test-file.enc", mimeType: "application/pdf", size: 1 }]
  })));

  const listed = await request("/api/attachments?limit=500", hospitalToken);
  assert.equal(listed.status, 200);
  const visibleIds = listed.body.data.map(item => item.attachmentId);
  assert.ok(!visibleIds.includes(fixtures[0].attachmentId));
  assert.ok(visibleIds.includes(fixtures[1].attachmentId));
  assert.ok(visibleIds.includes(fixtures[2].attachmentId));

  const donorScanDownload = await request(`/api/attachments/${encodeURIComponent(fixtures[0].attachmentId)}/files/test-file`, hospitalToken);
  assert.equal(donorScanDownload.status, 404);
  assert.equal(donorScanDownload.body.errorCode, "ATTACHMENT_NOT_FOUND");
});

test("couple detail API applies role privacy projections and hospital scope", async () => {
  const couple = await Couple.create({
    coupleId: `TEST-COUPLE-${runId}-${crypto.randomUUID()}`,
    hospitalId,
    centreId,
    husband: { name: "Test Partner One", idType: "TEST", idNumber: "TEST-IDENTIFIER-1" },
    wife: { name: "Test Partner Two", idType: "TEST", idNumber: "TEST-IDENTIFIER-2" },
    status: "REGISTERED",
    mappedVialIds: []
  });
  tracked.couples.push(couple.coupleId);

  for (const token of [bankToken, staffToken]) {
    const response = await request(`/api/couples/${encodeURIComponent(couple.coupleId)}`, token);
    assert.equal(response.status, 200);
    assert.equal(Object.hasOwn(response.body.data, "husband"), false);
    assert.equal(Object.hasOwn(response.body.data, "wife"), false);
  }
  const hospitalResponse = await request(`/api/couples/${encodeURIComponent(couple.coupleId)}`, hospitalToken);
  assert.equal(hospitalResponse.status, 200);
  assert.equal(hospitalResponse.body.data.husband.name, "Test Partner One");
  assert.equal(hospitalResponse.body.data.wife.name, "Test Partner Two");

  const wrongScopeUser = await User.create({ username: `phase1a-couple-scope-${runId}`, passwordHash: "test-only", role: "HOSPITAL_USER", hospitalId: `${hospitalId}-OTHER`, centreId, sessionVersion: 1, active: true });
  tracked.users.push(wrongScopeUser._id);
  const wrongScopeResponse = await request(`/api/couples/${encodeURIComponent(couple.coupleId)}`, tokenFor(wrongScopeUser, `couple-scope-${runId}`));
  assert.equal(wrongScopeResponse.status, 404);
  assert.equal(wrongScopeResponse.body.errorCode, "COUPLE_NOT_FOUND");
});

test("couple registration requires one partner's ID, limits Aadhaar to 12 digits, and stores only masked values", async () => {
  const body = {
    hospitalId,
    centreId,
    husband: { name: "Synthetic Partner One", idType: "Passport", idNumber: "P-100" },
    wife: { name: "Synthetic Partner Two", idType: "", idNumber: "" }
  };
  const noId = await request("/api/couples", hospitalToken, "POST", { ...body, husband: { name: "Synthetic Partner One", idType: "", idNumber: "" } });
  assert.equal(noId.status, 400);
  assert.equal(noId.body.errorCode, "IDENTITY_REQUIRED");
  // The other partner is optional: an ID type without a number is ignored, and a partner may be left empty.
  const typeWithoutNumber = await request("/api/couples", hospitalToken, "POST", { ...body, wife: { name: "Synthetic Partner Two", idType: "Voter ID", idNumber: "" } });
  assert.equal(typeWithoutNumber.status, 201);
  tracked.couples.push(typeWithoutNumber.body.data.coupleId);
  assert.equal(typeWithoutNumber.body.data.wife.idType, "");
  const onlyOnePartner = await request("/api/couples", hospitalToken, "POST", { hospitalId, centreId, wife: { name: "Synthetic Partner Two", idType: "Passport", idNumber: "P-200" } });
  assert.equal(onlyOnePartner.status, 201);
  tracked.couples.push(onlyOnePartner.body.data.coupleId);
  assert.equal(onlyOnePartner.body.data.husband.name, "");
  const idWithoutName = await request("/api/couples", hospitalToken, "POST", { hospitalId, centreId, husband: { name: "", idType: "Passport", idNumber: "P-300" } });
  assert.equal(idWithoutName.status, 400);
  assert.equal(idWithoutName.body.errorCode, "PARTNER_NAME_REQUIRED");
  const passportOnly = await request("/api/couples", hospitalToken, "POST", body);
  assert.equal(passportOnly.status, 201);
  tracked.couples.push(passportOnly.body.data.coupleId);
  assert.equal(passportOnly.body.data.husband.idType, "Passport");

  const tooLongAadhaar = await request("/api/couples", hospitalToken, "POST", {
    ...body,
    husband: { name: "Synthetic Partner One", idType: "Aadhaar", idNumber: "0000000000000" }
  });
  assert.equal(tooLongAadhaar.status, 400);
  assert.equal(tooLongAadhaar.body.errorCode, "INVALID_AADHAAR");

  const oneAadhaarNumber = "000000000000";
  const oneAadhaarResponse = await request("/api/couples", hospitalToken, "POST", {
    ...body,
    husband: { name: "Synthetic Partner One", idType: "Aadhaar", idNumber: oneAadhaarNumber }
  });
  assert.equal(oneAadhaarResponse.status, 201);
  const oneAadhaarId = oneAadhaarResponse.body.data.coupleId;
  tracked.couples.push(oneAadhaarId);
  assert.match(oneAadhaarId, /^CASE-\d{4}-\d{4,}$/);
  assert.equal(oneAadhaarResponse.body.data.husband.idNumber, "00••••••••00");
  assert.equal(Object.hasOwn(oneAadhaarResponse.body.data.husband, "idNumberHash"), false);
  assert.equal(oneAadhaarResponse.body.data.wife.idNumber, "");
  const storedOneAadhaar = await Couple.findOne({ coupleId: oneAadhaarId }).lean();
  assert.equal(storedOneAadhaar.husband.idNumber, "00••••••••00");
  assert.equal(storedOneAadhaar.husband.idNumberHash, crypto.createHash("sha256").update(oneAadhaarNumber).digest("hex"));
  assert.equal(JSON.stringify(storedOneAadhaar).includes(oneAadhaarNumber), false);

  const bothAadhaarResponse = await request("/api/couples", hospitalToken, "POST", {
    ...body,
    husband: { name: "Synthetic Partner One", idType: "Aadhaar", idNumber: "111111111111" },
    wife: { name: "Synthetic Partner Two", idType: "Aadhaar", idNumber: "222222222222" }
  });
  assert.equal(bothAadhaarResponse.status, 201);
  tracked.couples.push(bothAadhaarResponse.body.data.coupleId);
  assert.notEqual(bothAadhaarResponse.body.data.coupleId, oneAadhaarId);
  assert.match(bothAadhaarResponse.body.data.coupleId, /^CASE-\d{4}-\d{4,}$/);
  assert.equal(bothAadhaarResponse.body.data.husband.idNumber, "11••••••••11");
  assert.equal(bothAadhaarResponse.body.data.wife.idNumber, "22••••••••22");
});

test("vial mapping rolls back couple update if the later vial claim fails", async () => {
  const vial = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId });
  const couple = await createCouple();
  await withInjectedFailure(Vial, "updateOne", original => async function (...args) {
    await original.apply(this, args);
    throw new Error("injected mapping vial update failure");
  }, async () => {
    const response = await request("/api/mappings", hospitalToken, "POST", { coupleId: couple.coupleId, vialId: vial.vialId });
    assert.equal(response.status, 500);
    assert.equal(response.body.errorCode, "MAPPING_ERROR");
  });
  assert.deepEqual((await Couple.findOne({ coupleId: couple.coupleId })).mappedVialIds, []);
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "UNUSED_AT_HOSPITAL");
});

test("mapping accepts historical null statusHistory and appends the event", async () => {
  const vial = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId, statusHistory: null });
  const couple = await createCouple();
  assert.equal((await Vial.findOne({ vialId: vial.vialId }).lean()).statusHistory, null);

  const response = await request("/api/mappings", hospitalToken, "POST", { coupleId: couple.coupleId, vialId: vial.vialId });
  assert.equal(response.status, 201);
  const updated = await Vial.findOne({ vialId: vial.vialId }).lean();
  assert.equal(updated.status, "MAPPED_USED");
  assert.ok(Array.isArray(updated.statusHistory));
  assert.equal(updated.statusHistory.length, 1);
  assert.equal(updated.statusHistory[0].status, "MAPPED_USED");
  assert.equal(updated.statusHistory[0].coupleId, couple.coupleId);
});

test("mapping applies hospital and centre scope in database record queries", async () => {
  const vial = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId });
  const coupleInOtherCentre = await Couple.create({
    coupleId: `TEST-COUPLE-${runId}-${crypto.randomUUID()}`,
    hospitalId,
    centreId: `${centreId}-OTHER`,
    status: "REGISTERED",
    mappedVialIds: []
  });
  tracked.couples.push(coupleInOtherCentre.coupleId);

  const coupleScopeResponse = await request("/api/mappings", hospitalToken, "POST", {
    coupleId: coupleInOtherCentre.coupleId, vialId: vial.vialId
  });
  assert.equal(coupleScopeResponse.status, 404);
  assert.equal(coupleScopeResponse.body.errorCode, "HOSPITAL_SCOPE_DENIED");

  const couple = await createCouple();
  const vialInOtherCentre = await createVial({
    status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: `${centreId}-OTHER`
  });
  const vialScopeResponse = await request("/api/mappings", hospitalToken, "POST", {
    coupleId: couple.coupleId, vialId: vialInOtherCentre.vialId
  });
  assert.equal(vialScopeResponse.status, 404);
  assert.equal(vialScopeResponse.body.errorCode, "VIAL_NOT_FOUND");
  assert.deepEqual((await Couple.findOne({ coupleId: couple.coupleId })).mappedVialIds, []);
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "UNUSED_AT_HOSPITAL");
  assert.equal((await Vial.findOne({ vialId: vialInOtherCentre.vialId })).status, "UNUSED_AT_HOSPITAL");
});

test("mapping by Donor ID maps all of the donor's unused vials and a donor maps to only one couple", async () => {
  const donor = await createDonor();
  const manualDonorId = `MAP-${crypto.randomUUID().slice(0, 12)}`;
  tracked.manualDonorIds.push(manualDonorId);
  await Donor.updateOne({ donorId: donor.donorId }, { $set: { manualDonorId } });
  const first = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId, donorId: donor.donorId });
  const second = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId, donorId: donor.donorId });
  const couple = await createCouple();
  const otherCouple = await createCouple();

  const mapped = await request("/api/mappings/donor", hospitalToken, "POST", { coupleId: couple.coupleId, donor: manualDonorId.toLowerCase() });
  assert.equal(mapped.status, 201);
  assert.deepEqual([...mapped.body.data.vialIds].sort(), [first.vialId, second.vialId].sort());
  assert.equal(await Vial.countDocuments({ vialId: { $in: [first.vialId, second.vialId] }, status: "MAPPED_USED" }), 2);
  assert.deepEqual([...(await Couple.findOne({ coupleId: couple.coupleId })).mappedVialIds].sort(), [first.vialId, second.vialId].sort());

  // A later vial of the same donor cannot go to a different couple, by donor or by vial.
  const late = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId, donorId: donor.donorId });
  const byDonor = await request("/api/mappings/donor", hospitalToken, "POST", { coupleId: otherCouple.coupleId, donor: manualDonorId });
  assert.equal(byDonor.status, 409);
  assert.equal(byDonor.body.errorCode, "DONOR_ALREADY_MAPPED");
  const byVial = await request("/api/mappings", hospitalToken, "POST", { coupleId: otherCouple.coupleId, vialId: late.vialId });
  assert.equal(byVial.status, 409);
  assert.equal(byVial.body.errorCode, "DONOR_ALREADY_MAPPED");
  assert.equal((await Vial.findOne({ vialId: late.vialId })).status, "UNUSED_AT_HOSPITAL");

  // A couple holding one donor cannot take another donor's vial.
  const strangerVial = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId });
  const mixed = await request("/api/mappings", hospitalToken, "POST", { coupleId: couple.coupleId, vialId: strangerVial.vialId });
  assert.equal(mixed.status, 409);
  assert.equal(mixed.body.errorCode, "COUPLE_HAS_OTHER_DONOR");

  const unknown = await request("/api/mappings/donor", hospitalToken, "POST", { coupleId: otherCouple.coupleId, donor: "NO-SUCH-DONOR-ID" });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.errorCode, "DONOR_NOT_FOUND");
});

test("only one concurrent couple mapping can claim a shared vial", async () => {
  const vial = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId });
  const first = await createCouple();
  const second = await createCouple();
  const results = await Promise.all([
    request("/api/mappings", hospitalToken, "POST", { coupleId: first.coupleId, vialId: vial.vialId }),
    request("/api/mappings", hospitalToken, "POST", { coupleId: second.coupleId, vialId: vial.vialId })
  ]);
  assert.equal(results.filter(result => result.status === 201).length, 1);
  const loser = results.find(result => result.status !== 201);
  assert.equal(loser.status, 400);
  assert.equal(loser.body.errorCode, "VIAL_NOT_MAPPABLE");
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "MAPPED_USED");
  assert.equal(await Couple.countDocuments({ coupleId: { $in: [first.coupleId, second.coupleId] }, mappedVialIds: vial.vialId }), 1);
});

test("conditional vial status update preserves its existing response and rejects a racing stale transition", async () => {
  const vial = await createVial({ status: "AVAILABLE_AT_ART_BANK" });
  const [first, second] = await Promise.all([
    request(`/api/vials/${vial.vialId}/status`, bankToken, "PATCH", { status: "BLOCKED" }),
    request(`/api/vials/${vial.vialId}/status`, bankToken, "PATCH", { status: "BLOCKED" })
  ]);
  assert.equal([first, second].filter(result => result.status === 200).length, 1);
  assert.equal([first, second].filter(result => result.status === 409).length, 1);
  const success = first.status === 200 ? first : second;
  assert.equal(success.body.success, true);
  assert.equal(success.body.message, "Vial status updated");
  assert.equal(success.body.data.status, "BLOCKED");
});

test("vial list pagination preserves the array contract and reports exact hospital-scoped totals", async () => {
  const firstVial = await createVial({ status: "CREATED", hospital: hospitalId, centre: centreId });
  const secondVial = await createVial({ status: "CREATED", hospital: hospitalId, centre: centreId });
  const otherCentreVial = await createVial({ status: "CREATED", hospital: hospitalId, centre: `${centreId}-OTHER` });

  const donorFilter = encodeURIComponent(`TEST-DONOR-LINK-${runId}`);
  const firstPage = await request(`/api/vials?status=CREATED&donorId=${donorFilter}&limit=1&skip=0`, hospitalToken);
  assert.equal(firstPage.status, 200);
  assert.ok(Array.isArray(firstPage.body.data));
  assert.equal(firstPage.body.data.length, 1);
  assert.deepEqual(firstPage.body.pagination, { skip: 0, limit: 1, total: 2, hasMore: true });
  assert.ok([firstVial.vialId, secondVial.vialId].includes(firstPage.body.data[0].vialId));
  assert.notEqual(firstPage.body.data[0].vialId, otherCentreVial.vialId);
  // Hospitals see the donor's Donor ID and UHID, never the internal donor ID, batch ID or history.
  for (const field of ["donorId", "batchId", "statusHistory"]) assert.equal(Object.hasOwn(firstPage.body.data[0], field), false);
  for (const field of ["donorUhid", "donorManualId"]) assert.equal(Object.hasOwn(firstPage.body.data[0], field), true);
  const vialDetails = await request(`/api/vials/${encodeURIComponent(firstPage.body.data[0].vialId)}`, hospitalToken);
  assert.equal(vialDetails.status, 200);
  for (const field of ["donorId", "batchId", "statusHistory"]) assert.equal(Object.hasOwn(vialDetails.body.data, field), false);
  for (const field of ["donorUhid", "donorManualId"]) assert.equal(Object.hasOwn(vialDetails.body.data, field), true);

  const secondPage = await request(`/api/vials?status=CREATED&donorId=${donorFilter}&limit=1&skip=1`, hospitalToken);
  assert.equal(secondPage.status, 200);
  assert.equal(secondPage.body.data.length, 1);
  assert.equal(secondPage.body.pagination.hasMore, false);
  assert.notEqual(secondPage.body.data[0].vialId, firstPage.body.data[0].vialId);
  assert.notEqual(secondPage.body.data[0].vialId, otherCentreVial.vialId);
});

test("dispatch vial candidates support case-insensitive blood-group filters across pages", async () => {
  const upper = await createVial({ status: "AVAILABLE_AT_ART_BANK" });
  const lower = await createVial({ status: "AVAILABLE_AT_ART_BANK" });
  const candidateDonorId = `TEST-DISPATCH-CANDIDATE-${runId}`;
  await Vial.updateMany({ _id: { $in: [upper._id, lower._id] } }, { $set: { donorId: candidateDonorId } });
  await Vial.updateOne({ _id: upper._id }, { $set: { bloodGroup: "O+" } });
  await Vial.updateOne({ _id: lower._id }, { $set: { bloodGroup: "o+" } });

  const donorFilter = encodeURIComponent(candidateDonorId);
  const firstPage = await request(`/api/vials?status=AVAILABLE_AT_ART_BANK&bloodGroup=o%2B&donorId=${donorFilter}&limit=1&skip=0`, bankToken);
  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.body.pagination.total, 2);
  assert.equal(firstPage.body.data.length, 1);
  assert.equal(firstPage.body.pagination.hasMore, true);

  const secondPage = await request(`/api/vials?status=AVAILABLE_AT_ART_BANK&bloodGroup=O%2B&donorId=${donorFilter}&limit=1&skip=1`, bankToken);
  assert.equal(secondPage.status, 200);
  assert.equal(secondPage.body.pagination.total, 2);
  assert.equal(secondPage.body.data.length, 1);
  assert.equal(secondPage.body.pagination.hasMore, false);
  assert.notEqual(firstPage.body.data[0].vialId, secondPage.body.data[0].vialId);
});

test("donor and vial text search covers database records while retaining hospital and centre scope", async () => {
  const donor = await createDonor();
  donor.uhid = `TST${crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`;
  await donor.save();
  const vialId = `TEST-VIAL-SEARCH-${runId}-${crypto.randomUUID()}`;
  const otherCentreVialId = `TEST-VIAL-SEARCH-OTHER-${runId}-${crypto.randomUUID()}`;
  tracked.vials.push(vialId, otherCentreVialId);
  await Vial.create([
    { vialId, donorId: donor.donorId, batchId: `TEST-BATCH-SEARCH-${runId}`, bloodGroup: "O+", status: "CREATED", hospitalId, centreId, currentLocation: "Search Test Location" },
    { vialId: otherCentreVialId, donorId: donor.donorId, batchId: `TEST-BATCH-SEARCH-OTHER-${runId}`, bloodGroup: "O+", status: "CREATED", hospitalId, centreId: `${centreId}-OTHER`, currentLocation: "Search Test Location" }
  ]);

  const donorSearch = await request(`/api/donors?q=${encodeURIComponent(donor.uhid)}`, bankToken);
  assert.equal(donorSearch.status, 200);
  assert.equal(donorSearch.body.pagination.total, 1);
  assert.equal(donorSearch.body.data[0].uhid, donor.uhid);

  // Hospitals may search their own stock by the donor's UHID / Donor ID, but never see another centre's vials.
  const vialSearch = await request(`/api/vials?q=${encodeURIComponent(donor.uhid)}&limit=10`, hospitalToken);
  assert.equal(vialSearch.status, 200);
  assert.equal(vialSearch.body.pagination.total, 1);
  assert.deepEqual(vialSearch.body.data.map(vial => vial.vialId), [vialId]);
  assert.equal(vialSearch.body.data[0].donorUhid, donor.uhid);
  for (const field of ["donorId", "batchId", "statusHistory"]) assert.equal(Object.hasOwn(vialSearch.body.data[0], field), false);
  assert.equal(vialSearch.body.data.some(vial => vial.vialId === otherCentreVialId), false);
});

test("order list adds complete scoped status totals while preserving the data array", async () => {
  const pending = await createOrder({ status: "PENDING", donorId: `TEST-DONOR-PRIVATE-${runId}` });
  const dispatched = await createOrder({ status: "DISPATCHED", donorId: `TEST-DONOR-DISPATCH-${runId}` });
  const receivedId = `TEST-ORDER-${runId}-${crypto.randomUUID()}`;
  tracked.orders.push(receivedId);
  await Order.create({ orderId: receivedId, hospitalId, centreId, requestedBy: "phase1a-test", items: [{ bloodGroup: "O+", quantity: 1 }], status: "RECEIVED" });
  const outOfScopeId = `TEST-ORDER-${runId}-${crypto.randomUUID()}`;
  tracked.orders.push(outOfScopeId);
  await Order.create({ orderId: outOfScopeId, hospitalId, centreId: `${centreId}-OTHER`, requestedBy: "phase1a-test", items: [{ bloodGroup: "O+", quantity: 1 }], status: "PENDING" });

  const expectedByStatus = await Order.aggregate([
    { $match: { hospitalId, centreId } },
    { $group: { _id: "$status", count: { $sum: 1 } } },
    { $sort: { _id: 1 } }
  ]);
  const response = await request("/api/orders", hospitalToken);
  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body.data));
  assert.equal(response.body.summary.total, expectedByStatus.reduce((sum, item) => sum + item.count, 0));
  assert.deepEqual(response.body.summary.byStatus, expectedByStatus.map(item => ({ status: item._id, count: item.count })));
  assert.ok(response.body.data.some(order => order.orderId === pending.orderId));
  assert.equal(Object.hasOwn(response.body.data.find(order => order.orderId === pending.orderId), "donorId"), false);
  assert.equal(response.body.data.some(order => order.orderId === outOfScopeId), false);
  const dispatches = await request("/api/dispatches", hospitalToken);
  assert.equal(dispatches.status, 200);
  const hospitalDispatch = dispatches.body.data.find(order => order.orderId === dispatched.orderId);
  assert.ok(hospitalDispatch);
  assert.equal(Object.hasOwn(hospitalDispatch, "donorId"), false);
});

test("existing hospital scope and role restrictions remain enforced", async () => {
  const vial = await createVial({ status: "DISPATCHED", hospital: hospitalId, centre: centreId });
  const order = await createOrder({ status: "DISPATCHED", vialIds: [vial.vialId] });
  const wrongScopeUser = await User.create({ username: `phase1a-wrong-scope-${runId}`, passwordHash: "test-only", role: "HOSPITAL_USER", hospitalId: `${hospitalId}-OTHER`, centreId, sessionVersion: 1, active: true });
  tracked.users.push(wrongScopeUser._id);
  const wrongScopeResponse = await request(`/api/orders/${order.orderId}/receive`, tokenFor(wrongScopeUser, `wrong-scope-${runId}`), "POST", { vialIds: [vial.vialId] });
  assert.equal(wrongScopeResponse.status, 404);
  assert.equal(wrongScopeResponse.body.errorCode, "ORDER_NOT_FOUND");
  const forbidden = await request(`/api/batches/TEST-NONEXISTENT-${runId}/release`, hospitalToken, "POST", {});
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.errorCode, "FORBIDDEN");
  assert.equal((await Vial.findOne({ vialId: vial.vialId })).status, "DISPATCHED");
});

test("chain CEO remains aggregate-only while hospital chain scope is unconfigured", async () => {
  const vial = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId });
  const order = await createOrder({ status: "RECEIVED", vialIds: [vial.vialId] });
  const couple = await createCouple();

  const [vials, orders, dispatches, reports, couples] = await Promise.all([
    request("/api/vials", chainCeoToken),
    request("/api/orders", chainCeoToken),
    request("/api/dispatches", chainCeoToken),
    request("/api/reports", chainCeoToken),
    request("/api/couples", chainCeoToken)
  ]);

  assert.equal(vials.status, 200);
  assert.deepEqual(vials.body.data, []);
  assert.equal(orders.status, 200);
  assert.deepEqual(orders.body.data, []);
  assert.equal(dispatches.status, 200);
  assert.deepEqual(dispatches.body.data, []);
  assert.equal(reports.status, 200);
  assert.equal(reports.body.data.available, false);
  assert.equal(couples.status, 403);
  for (const response of [vials, orders, dispatches, reports, couples]) {
    assert.equal(JSON.stringify(response.body).includes(vial.vialId), false);
    assert.equal(JSON.stringify(response.body).includes(order.orderId), false);
    assert.equal(JSON.stringify(response.body).includes(couple.coupleId), false);
  }
});

test("ART Bank Admin keeps the stock export only; audit log and full-data exports are Super Admin only", async () => {
  for (const path of ["/api/audit", "/api/reports/donors.csv", "/api/reports/quarantine.csv", "/api/reports/utilization.csv", "/api/reports/export/csv", "/api/reports/export/pdf"]) {
    const denied = await fetch(`${baseUrl}${path}`, { headers: { authorization: `Bearer ${bankToken}` } });
    assert.equal(denied.status, 403, `${path} should be Super Admin only`);
  }
  const stock = await fetch(`${baseUrl}/api/reports/stock.csv`, { headers: { authorization: `Bearer ${bankToken}` } });
  assert.equal(stock.status, 200);
  assert.ok((await stock.text()).includes("Used / unused"));
  const superAudit = await fetch(`${baseUrl}/api/audit`, { headers: { authorization: `Bearer ${superAdminToken}` } });
  assert.equal(superAudit.status, 200);
});

test("chain stock breakdown and CSV are CEO-only and empty until hospitals are linked", async () => {
  const [breakdown, csv, hospitalDenied, bankDenied] = await Promise.all([
    request("/api/reports/chain-stock", chainCeoToken),
    request("/api/reports/chain-stock.csv", chainCeoToken),
    request("/api/reports/chain-stock", hospitalToken),
    request("/api/reports/chain-stock.csv", bankToken)
  ]);
  assert.equal(breakdown.status, 200);
  assert.equal(breakdown.body.data.available, false);
  assert.deepEqual(breakdown.body.data.hospitals, []);
  assert.equal(csv.status, 200);
  assert.equal(csv.body.data.available, false);
  assert.equal(hospitalDenied.status, 403);
  assert.equal(bankDenied.status, 403);
});

test("hospital report applies date filters to its unused-vial total and rejects invalid dates", async () => {
  const historicalVial = await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId });
  await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId });
  await Vial.collection.updateOne({ vialId: historicalVial.vialId }, { $set: { createdAt: new Date("2010-06-15T12:00:00.000Z") } });

  const historical = await request("/api/reports?from=2010-06-01&to=2010-06-30", hospitalToken);
  assert.equal(historical.status, 200);
  assert.equal(historical.body.data.summary.vials, 1);

  const impossibleDate = await request("/api/reports?from=2025-02-30", hospitalToken);
  assert.equal(impossibleDate.status, 400);
  assert.equal(impossibleDate.body.errorCode, "INVALID_REPORT_DATE");
  const reversedRange = await request("/api/reports?from=2025-02-02&to=2025-02-01", hospitalToken);
  assert.equal(reversedRange.status, 400);
  assert.equal(reversedRange.body.errorCode, "INVALID_REPORT_DATE");
});

test("hospital order CSV export is centre-scoped, formula-safe and audited", async () => {
  const visibleOrder = await createOrder();
  visibleOrder.purpose = "=1+1";
  await visibleOrder.save();
  const outsideScopeOrderId = `TEST-ORDER-CSV-${runId}-${crypto.randomUUID()}`;
  tracked.orders.push(outsideScopeOrderId);
  await Order.create({
    orderId: outsideScopeOrderId,
    hospitalId,
    centreId: `${centreId}-OTHER`,
    requestedBy: "phase1a-test",
    items: [{ bloodGroup: "O+", quantity: 1 }],
    purpose: "outside scope",
    status: "PENDING"
  });

  const startedAt = new Date();
  const response = await fetch(`${baseUrl}/api/reports/export/csv`, { headers: { authorization: `Bearer ${hospitalToken}` } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/csv/);
  const csv = await response.text();
  assert.ok(csv.includes(visibleOrder.orderId));
  assert.equal(csv.includes(outsideScopeOrderId), false);
  assert.ok(csv.includes("'=1+1"));
  const audit = await AuditLog.findOne({ userId: hospitalUserId, action: "REPORT_EXPORT", entity: "ORDERS_REPORT", createdAt: { $gte: startedAt } }).sort({ createdAt: -1 }).lean();
  if (audit?._id) tracked.auditIds.push(audit._id);
  assert.ok(audit);

  const excelStartedAt = new Date();
  const excelResponse = await fetch(`${baseUrl}/api/reports/export/excel`, { headers: { authorization: `Bearer ${hospitalToken}` } });
  assert.equal(excelResponse.status, 200);
  const excelCsv = await excelResponse.text();
  assert.ok(excelCsv.startsWith("\"Order ID\""), "the legacy route retains its CSV header; fetch text decoding removes the BOM");
  assert.ok(excelCsv.includes(visibleOrder.orderId));
  assert.equal(excelCsv.includes(outsideScopeOrderId), false);
  const excelAudit = await AuditLog.findOne({ userId: hospitalUserId, action: "REPORT_EXPORT", entity: "ORDERS_REPORT", createdAt: { $gte: excelStartedAt } }).sort({ createdAt: -1 }).lean();
  if (excelAudit?._id) tracked.auditIds.push(excelAudit._id);

  const pdfStartedAt = new Date();
  const pdfResponse = await fetch(`${baseUrl}/api/reports/export/pdf`, { headers: { authorization: `Bearer ${hospitalToken}` } });
  assert.equal(pdfResponse.status, 200);
  assert.match(pdfResponse.headers.get("content-type"), /application\/pdf/);
  const pdfBytes = new Uint8Array(await pdfResponse.arrayBuffer());
  assert.equal(new TextDecoder().decode(pdfBytes.slice(0, 4)), "%PDF");
  const pdfAudit = await AuditLog.findOne({ userId: hospitalUserId, action: "REPORT_EXPORT", entity: "ORDERS_REPORT", createdAt: { $gte: pdfStartedAt } }).sort({ createdAt: -1 }).lean();
  if (pdfAudit?._id) tracked.auditIds.push(pdfAudit._id);
});

test("report exports reject malformed, impossible and reversed date ranges consistently", async () => {
  const paths = [
    "/api/reports/export/csv",
    "/api/reports/export/excel",
    "/api/reports/export/pdf",
    "/api/reports/export/couples"
  ];
  for (const path of paths) {
    const token = path.endsWith("/couples") ? superAdminToken : hospitalToken;
    for (const range of ["from=not-a-date", "from=2025-02-30", "from=2025-02-02&to=2025-02-01"]) {
      const response = await fetch(`${baseUrl}${path}?${range}`, { headers: { authorization: `Bearer ${token}` } });
      const body = await response.json();
      assert.equal(response.status, 400, `${path} should reject ${range}`);
      assert.equal(body.errorCode, "INVALID_REPORT_DATE", `${path} should use the shared date error`);
    }
  }
});

test("CSV report date filters include the complete selected UTC calendar day", async () => {
  const lastMillisecondOfDay = new Date("2010-06-15T23:59:59.999Z");
  const order = await createOrder();
  await Order.collection.updateOne({ orderId: order.orderId }, { $set: { createdAt: lastMillisecondOfDay } });
  const couple = await createCouple();
  await Couple.collection.updateOne({ coupleId: couple.coupleId }, { $set: { createdAt: lastMillisecondOfDay } });

  const orderStartedAt = new Date();
  const ordersResponse = await fetch(`${baseUrl}/api/reports/export/csv?from=2010-06-15&to=2010-06-15`, { headers: { authorization: `Bearer ${hospitalToken}` } });
  assert.equal(ordersResponse.status, 200);
  assert.ok((await ordersResponse.text()).includes(order.orderId));
  const orderAudit = await AuditLog.findOne({ userId: hospitalUserId, action: "REPORT_EXPORT", entity: "ORDERS_REPORT", createdAt: { $gte: orderStartedAt } }).sort({ createdAt: -1 }).lean();
  if (orderAudit?._id) tracked.auditIds.push(orderAudit._id);

  const coupleStartedAt = new Date();
  const couplesResponse = await fetch(`${baseUrl}/api/reports/export/couples?from=2010-06-15&to=2010-06-15`, { headers: { authorization: `Bearer ${superAdminToken}` } });
  assert.equal(couplesResponse.status, 200);
  assert.ok((await couplesResponse.text()).includes(couple.coupleId));
  const coupleAudit = await AuditLog.findOne({ userId: superAdminId, action: "REPORT_EXPORT", entity: "COUPLES_PATIENTS_REPORT", createdAt: { $gte: coupleStartedAt } }).sort({ createdAt: -1 }).lean();
  if (coupleAudit?._id) tracked.auditIds.push(coupleAudit._id);
});

test("detailed couple and patient export streams every patient row and retains couples without patients", async () => {
  const withPatients = await createCouple();
  const withoutPatients = await createCouple();
  withPatients.husband = { name: "Phase 1A Export Partner", patientId: `TEST-PARTNER-${runId}` };
  await withPatients.save();
  const patientFixtures = [
    { patientId: `TEST-PATIENT-CSV-A-${runId}`, hospitalId, centreId, coupleId: withPatients.coupleId, name: "=1+1", gender: "OTHER", status: "REGISTERED" },
    { patientId: `TEST-PATIENT-CSV-B-${runId}`, hospitalId, centreId, coupleId: withPatients.coupleId, name: "Second Patient", gender: "FEMALE", status: "ACTIVE" }
  ];
  tracked.patients.push(...patientFixtures.map(patient => patient.patientId));
  await Patient.create(patientFixtures);

  const startedAt = new Date();
  const response = await fetch(`${baseUrl}/api/reports/export/couples`, { headers: { authorization: `Bearer ${superAdminToken}` } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/csv/);
  const csv = await response.text();
  assert.ok(csv.startsWith("\"coupleId\""));
  assert.ok(csv.includes(withPatients.coupleId));
  assert.ok(csv.includes(withoutPatients.coupleId));
  assert.ok(csv.includes(patientFixtures[0].patientId));
  assert.ok(csv.includes(patientFixtures[1].patientId));
  assert.ok(csv.includes("'=1+1"));
  const coupleLines = csv.split("\r\n").filter(line => line.includes(withPatients.coupleId));
  const noPatientLines = csv.split("\r\n").filter(line => line.includes(withoutPatients.coupleId));
  assert.equal(coupleLines.length, 2);
  assert.equal(noPatientLines.length, 1);

  const audit = await AuditLog.findOne({ userId: superAdminId, action: "REPORT_EXPORT", entity: "COUPLES_PATIENTS_REPORT", createdAt: { $gte: startedAt } }).sort({ createdAt: -1 }).lean();
  if (audit?._id) tracked.auditIds.push(audit._id);
  assert.ok(audit);
});

test("simultaneous hospital logins claim one session and audit the winner/block transactionally", async () => {
  const user = await User.create({
    username: `phase1a-login-race-${runId}-${crypto.randomUUID()}`,
    passwordHash: await bcrypt.hash(`test-password-${runId}`, 4),
    role: "HOSPITAL_USER", hospitalId, centreId, sessionVersion: 1, active: true
  });
  tracked.users.push(user._id);
  const body = { username: user.username, password: `test-password-${runId}` };
  const [first, second] = await Promise.all([
    request("/api/auth/login", "", "POST", body),
    request("/api/auth/login", "", "POST", body)
  ]);
  assert.equal([first, second].filter(result => result.status === 200).length, 1);
  assert.equal([first, second].filter(result => result.status === 409 && result.body.errorCode === "ACTIVE_SESSION").length, 1);
  const saved = await User.findById(user._id).lean();
  assert.ok(saved.activeSessionId);
  assert.equal(await AuditLog.countDocuments({ entityId: String(user._id), action: "LOGIN_SUCCESS" }), 1);
  assert.equal(await AuditLog.countDocuments({ entityId: String(user._id), action: "LOGIN_BLOCKED_ACTIVE_SESSION" }), 1);
});

test("failed login audit does not persist an unverified username", async () => {
  const submittedUsername = `TEST-SENSITIVE-LOGIN-${runId}-${crypto.randomUUID()}`;
  const requestAt = new Date();
  const response = await request("/api/auth/login", bankToken, "POST", { username: submittedUsername, password: "wrong-test-password" });
  assert.equal(response.status, 401);
  assert.equal(response.body.errorCode, "INVALID_LOGIN");
  // Operator injection is refused at the API edge, before the login code runs.
  const injection = await request("/api/auth/login", bankToken, "POST", { username: { $ne: "" }, password: 123 });
  assert.equal(injection.status, 400);
  assert.equal(injection.body.errorCode, "UNSAFE_INPUT");
  const malformed = await request("/api/auth/login", bankToken, "POST", { username: 123, password: 123 });
  assert.equal(malformed.status, 401);
  assert.equal(malformed.body.errorCode, "INVALID_LOGIN");
  const events = await AuditLog.find({ action: "LOGIN_FAILED", entity: "AUTH", createdAt: { $gte: requestAt } }).sort({ createdAt: 1, _id: 1 });
  assert.equal(events.length, 2);
  tracked.auditIds.push(...events.map(event => event._id));
  assert.ok(events.every(event => !Object.hasOwn(event.toObject(), "entityId")));
  assert.equal(JSON.stringify(events).includes(submittedUsername), false);
});

test("hospital registration requires a username used as the login and hospital ID", async () => {
  const hospitalName = `Phase 1A Hospital Registration ${runId}`;
  const missingUsername = await request("/api/users/hospital-registration", superAdminToken, "POST", {
    hospitalName, password: "test-only-password-1"
  });
  assert.equal(missingUsername.status, 400);
  assert.equal(missingUsername.body.errorCode, "HOSPITAL_REGISTRATION_REQUIRED");

  const loginUsername = `hospital-login-${runId}`;
  const response = await request("/api/users/hospital-registration", superAdminToken, "POST", {
    hospitalName, username: loginUsername, password: "test-only-password-1"
  });
  if (response.status === 201 && response.body?.data?._id) tracked.users.push(response.body.data._id);
  assert.equal(response.status, 201);
  assert.equal(response.body.data.username, loginUsername);
  assert.equal(response.body.data.hospitalId, loginUsername);
  assert.equal(response.body.data.centreId, `CENTRE-${loginUsername}`);
  assert.equal(response.body.data.centreName, hospitalName);
  assert.equal(response.body.data.hospitalName, hospitalName);
  assert.equal(Object.hasOwn(response.body.data, "passwordHash"), false);
  const savedHospital = await User.findById(response.body.data._id).lean();
  assert.equal(savedHospital.centreId, `CENTRE-${loginUsername}`);
  assert.equal(savedHospital.centreName, hospitalName);

  const customUsernameResponse = await request("/api/users/hospital-registration", superAdminToken, "POST", {
    hospitalName: `${hospitalName} Custom Login`, username: `hospital-custom-${runId}`, password: "test-only-password-1"
  });
  if (customUsernameResponse.status === 201 && customUsernameResponse.body?.data?._id) tracked.users.push(customUsernameResponse.body.data._id);
  assert.equal(customUsernameResponse.status, 201);
  assert.equal(customUsernameResponse.body.data.username, `hospital-custom-${runId}`);
  assert.equal(customUsernameResponse.body.data.hospitalId, `hospital-custom-${runId}`);
  assert.equal(customUsernameResponse.body.data.centreId, `CENTRE-hospital-custom-${runId}`);

  const invalidUsername = await request("/api/users/hospital-registration", superAdminToken, "POST", {
    hospitalName: `${hospitalName} Invalid Login`, username: "not a valid username", password: "test-only-password-1"
  });
  assert.equal(invalidUsername.status, 400);
  assert.equal(invalidUsername.body.errorCode, "INVALID_USERNAME");

  const duplicateUsername = await request("/api/users/hospital-registration", superAdminToken, "POST", {
    hospitalName: `${hospitalName} Duplicate Login`, username: loginUsername, password: "test-only-password-1"
  });
  assert.equal(duplicateUsername.status, 409);
  assert.equal(duplicateUsername.body.errorCode, "USERNAME_EXISTS");

  const duplicate = await request("/api/users/hospital-registration", superAdminToken, "POST", {
    hospitalName: hospitalName.toUpperCase(), username: `hospital-duplicate-${runId}`, password: "test-only-password-1"
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.errorCode, "HOSPITAL_REGISTRATION_EXISTS");
});

test("user create, role/scope updates, password changes and forced logout are audited transactionally", async () => {
  const created = await request("/api/users", superAdminToken, "POST", {
    username: `phase1a-audited-user-${runId}`,
    password: "test-only-password-1",
    name: "Phase 1A fixture user",
    role: "ART_BANK_STAFF"
  });
  if (created.status === 201 && created.body?.data?._id) tracked.users.push(created.body.data._id);
  assert.equal(created.status, 201);
  const userId = String(created.body.data._id);
  let event = await AuditLog.findOne({ entityId: userId, action: "USER_CREATED" }).lean();
  assert.ok(event);
  assert.deepEqual(event.newValues, { assignedRole: "ART_BANK_STAFF", active: true });
  assert.equal(JSON.stringify(event).includes("test-only-password-1"), false);

  const updated = await request(`/api/users/${encodeURIComponent(userId)}`, superAdminToken, "PUT", {
    role: "HOSPITAL_USER", hospitalId, centreId
  });
  assert.equal(updated.status, 200);
  event = await AuditLog.findOne({ entityId: userId, action: "USER_UPDATED" }).lean();
  assert.ok(event);
  assert.equal(event.newValues.roleChanged, "HOSPITAL_USER");
  assert.equal(event.newValues.hospitalId, hospitalId);
  assert.equal(event.newValues.centreId, centreId);

  const password = await request(`/api/users/${encodeURIComponent(userId)}/password`, superAdminToken, "PUT", { password: "another-test-only-password-2" });
  assert.equal(password.status, 200);
  event = await AuditLog.findOne({ entityId: userId, action: "USER_PASSWORD_CHANGED" }).lean();
  assert.ok(event);
  assert.equal(JSON.stringify(event).includes("another-test-only-password-2"), false);

  const logout = await request(`/api/users/${encodeURIComponent(userId)}/force-logout`, superAdminToken, "POST", {});
  assert.equal(logout.status, 200);
  assert.ok(await AuditLog.findOne({ entityId: userId, action: "USER_FORCE_LOGOUT" }).lean());
});

test("user list pagination keeps its array response and excludes session/security fields", async () => {
  const first = await request("/api/users?limit=1&skip=0", superAdminToken);
  assert.equal(first.status, 200);
  assert.equal(Array.isArray(first.body.data), true);
  assert.equal(first.body.data.length, 1);
  assert.equal(first.body.pagination.limit, 1);
  assert.ok(first.body.pagination.total >= 1);
  assert.equal(Object.hasOwn(first.body.data[0], "passwordHash"), false);
  assert.equal(Object.hasOwn(first.body.data[0], "activeSessionId"), false);
  assert.equal(Object.hasOwn(first.body.data[0], "scopeRegistryVersion"), false);
  if (first.body.pagination.hasMore) {
    const second = await request("/api/users?limit=1&skip=1", superAdminToken);
    assert.equal(second.status, 200);
    assert.equal(Array.isArray(second.body.data), true);
    assert.equal(second.body.data.length, 1);
    assert.notEqual(second.body.data[0]._id, first.body.data[0]._id);
  }
});

test("concurrent named hospital-user creation rejects distinct names that collapse to one scope ID", async () => {
  const suffix = crypto.randomUUID();
  const requests = await Promise.all([
    request("/api/users", superAdminToken, "POST", {
      username: `phase1a-scope-collision-a-${suffix}`, password: "test-only-password-1", name: "Scope fixture A", role: "HOSPITAL_USER",
      hospitalName: "St. Mary's Scope Clinic", centreName: "Main Centre"
    }),
    request("/api/users", superAdminToken, "POST", {
      username: `phase1a-scope-collision-b-${suffix}`, password: "test-only-password-1", name: "Scope fixture B", role: "HOSPITAL_USER",
      hospitalName: "St Mary's Scope Clinic", centreName: "Main Centre"
    })
  ]);
  const created = requests.filter(response => response.status === 201);
  const rejected = requests.filter(response => response.status === 409);
  for (const response of created) tracked.users.push(response.body.data._id);
  assert.equal(created.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].body.errorCode, "HOSPITAL_SCOPE_ID_COLLISION");
  assert.equal(await User.countDocuments({ username: { $in: [`phase1a-scope-collision-a-${suffix}`, `phase1a-scope-collision-b-${suffix}`] } }), 1);
});

test("hospital-user scope update cannot collide with another named facility", async () => {
  const suffix = crypto.randomUUID();
  const base = await request("/api/users", superAdminToken, "POST", {
    username: `phase1a-scope-base-${suffix}`, password: "test-only-password-1", name: "Scope base", role: "HOSPITAL_USER",
    hospitalName: `Northside Clinic ${suffix}`, centreName: "Central Centre"
  });
  if (base.status === 201) tracked.users.push(base.body.data._id);
  assert.equal(base.status, 201);
  const target = await request("/api/users", superAdminToken, "POST", {
    username: `phase1a-scope-target-${suffix}`, password: "test-only-password-1", name: "Scope target", role: "HOSPITAL_USER",
    hospitalName: `Southside Clinic ${suffix}`, centreName: "Central Centre"
  });
  if (target.status === 201) tracked.users.push(target.body.data._id);
  assert.equal(target.status, 201);

  const attempted = await request(`/api/users/${encodeURIComponent(target.body.data._id)}`, superAdminToken, "PUT", {
    hospitalName: `Northside-Clinic ${suffix}`, centreName: "Central Centre"
  });
  assert.equal(attempted.status, 409);
  assert.equal(attempted.body.errorCode, "HOSPITAL_SCOPE_ID_COLLISION");
  const unchanged = await User.findById(target.body.data._id).lean();
  assert.equal(unchanged.hospitalId, target.body.data.hospitalId);
  assert.equal(unchanged.hospitalName, `Southside Clinic ${suffix}`);
});

test("user active fields require booleans and deactivation revokes sessions permanently", async () => {
  const invalidCreate = await request("/api/users", superAdminToken, "POST", {
    username: `phase1a-invalid-active-${runId}`,
    password: "test-only-password-1",
    name: "Invalid active fixture",
    role: "ART_BANK_STAFF",
    active: "false"
  });
  assert.equal(invalidCreate.status, 400);
  assert.equal(invalidCreate.body.errorCode, "INVALID_ACTIVE_STATUS");
  assert.equal(await User.exists({ username: `phase1a-invalid-active-${runId}` }), null);

  const sessionId = `phase1a-active-session-${runId}`;
  const user = await User.create({
    username: `phase1a-active-revoke-${runId}`,
    passwordHash: "test-only",
    role: "HOSPITAL_USER",
    hospitalId,
    centreId,
    active: true,
    activeSessionId: sessionId,
    sessionVersion: 4
  });
  tracked.users.push(user._id);
  const oldToken = tokenFor(user, sessionId);

  const malformedUpdate = await request(`/api/users/${user._id}`, superAdminToken, "PUT", { active: "false" });
  assert.equal(malformedUpdate.status, 400);
  assert.equal(malformedUpdate.body.errorCode, "INVALID_ACTIVE_STATUS");
  let current = await User.findById(user._id).lean();
  assert.equal(current.active, true);
  assert.equal(current.activeSessionId, sessionId);
  assert.equal(current.sessionVersion, 4);

  const deactivated = await request(`/api/users/${user._id}`, superAdminToken, "PUT", { active: false });
  assert.equal(deactivated.status, 200);
  current = await User.findById(user._id).lean();
  assert.equal(current.active, false);
  assert.equal(current.activeSessionId, null);
  assert.equal(current.sessionVersion, 5);

  const reactivated = await request(`/api/users/${user._id}`, superAdminToken, "PUT", { active: true });
  assert.equal(reactivated.status, 200);
  const oldSession = await request("/api/reports", oldToken);
  assert.equal(oldSession.status, 401);
  assert.equal(oldSession.body.errorCode, "SESSION_REVOKED");
});

test("self logout revokes its current token transactionally without clearing a newer session", async () => {
  const sessionId = `phase1a-self-logout-${runId}`;
  const user = await User.create({
    username: `phase1a-self-logout-user-${runId}`,
    passwordHash: "test-only",
    role: "ART_BANK_STAFF",
    active: true,
    activeSessionId: sessionId,
    sessionVersion: 2
  });
  tracked.users.push(user._id);

  const token = tokenFor(user, sessionId);
  const response = await request("/api/auth/logout", token, "POST", {});
  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.loggedOut, true);

  const revoked = await User.findById(user._id).lean();
  assert.equal(revoked.activeSessionId, undefined);
  assert.equal(revoked.sessionVersion, 3);
  const audit = await AuditLog.findOne({ entityId: String(user._id), action: "LOGOUT_SUCCESS" }).lean();
  if (audit?._id) tracked.auditIds.push(audit._id);
  assert.ok(audit);
  assert.equal(Object.hasOwn(audit, "newValues"), false);

  const oldTokenRequest = await request("/api/reports", token);
  assert.equal(oldTokenRequest.status, 401);
  assert.equal(oldTokenRequest.body.errorCode, "SESSION_REVOKED");

  const newerSessionId = `phase1a-self-logout-new-${runId}`;
  const secondUser = await User.create({
    username: `phase1a-self-logout-race-${runId}`,
    passwordHash: "test-only",
    role: "ART_BANK_STAFF",
    active: true,
    activeSessionId: newerSessionId,
    sessionVersion: 7
  });
  tracked.users.push(secondUser._id);
  const staleToken = tokenFor(secondUser, `phase1a-self-logout-stale-${runId}`);
  const staleResponse = await request("/api/auth/logout", staleToken, "POST", {});
  assert.equal(staleResponse.status, 401);
  assert.equal(staleResponse.body.errorCode, "SESSION_REPLACED");
  const untouched = await User.findById(secondUser._id).lean();
  assert.equal(untouched.activeSessionId, newerSessionId);
  assert.equal(untouched.sessionVersion, 7);

  const legacyUser = await User.create({
    username: `phase1a-self-logout-legacy-${runId}`,
    passwordHash: "test-only",
    role: "ART_BANK_STAFF",
    active: true,
    sessionVersion: 3
  });
  tracked.users.push(legacyUser._id);
  const legacyToken = tokenFor(legacyUser, `phase1a-self-logout-legacy-session-${runId}`);
  const legacyResponse = await request("/api/auth/logout", legacyToken, "POST", {});
  assert.equal(legacyResponse.status, 200);
  assert.equal(legacyResponse.body.data.loggedOut, true);
  const legacyRevoked = await User.findById(legacyUser._id).lean();
  assert.equal(legacyRevoked.sessionVersion, 4);
  const legacyTokenUse = await request("/api/reports", legacyToken);
  assert.equal(legacyTokenUse.status, 401);
  assert.equal(legacyTokenUse.body.errorCode, "SESSION_REVOKED");
});

test("document search only narrows each role's visible packages", async () => {
  const marker = `SEARCHDOC${crypto.randomUUID().slice(0, 8)}`;
  const visible = `TEST-ATTACH-SEARCH-${runId}-${crypto.randomUUID()}`;
  const otherCentre = `TEST-ATTACH-SEARCH-OTHER-${runId}-${crypto.randomUUID()}`;
  tracked.attachments.push(visible, otherCentre);
  const file = name => ({ fileId: crypto.randomUUID(), originalName: `${name}.pdf`, label: name, storageName: `${crypto.randomUUID()}.enc`, mimeType: "application/pdf", size: 10 });
  await Attachment.create([
    { attachmentId: visible, hospitalId, centreId, category: "BANK_DOCUMENT", label: `Report ${marker}`, status: "SUBMITTED", files: [file("Report")] },
    { attachmentId: otherCentre, hospitalId, centreId: `${centreId}-OTHER`, category: "BANK_DOCUMENT", label: `Report ${marker}`, status: "SUBMITTED", files: [file("Report")] }
  ]);

  const bank = await request(`/api/attachments?q=${encodeURIComponent(marker)}`, superAdminToken);
  assert.equal(bank.status, 200);
  assert.deepEqual(bank.body.data.map(item => item.attachmentId).sort(), [visible, otherCentre].sort());

  const hospital = await request(`/api/attachments?q=${encodeURIComponent(marker)}`, hospitalToken);
  assert.equal(hospital.status, 200);
  assert.deepEqual(hospital.body.data.map(item => item.attachmentId), [visible]);

  const none = await request(`/api/attachments?q=${encodeURIComponent(`${marker}-nothing`)}`, superAdminToken);
  assert.equal(none.body.data.length, 0);
});

test("only Super Admin can delete an attachment file or package, and stored files are removed", async () => {
  const { storePrivateFile, readPrivateFile } = require("../middleware/privateUpload");
  const storedA = await storePrivateFile(Buffer.from("%PDF-1.4 a"));
  const storedB = await storePrivateFile(Buffer.from("%PDF-1.4 b"));
  const attachmentId = `TEST-ATTACH-DELETE-${runId}-${crypto.randomUUID()}`;
  tracked.attachments.push(attachmentId);
  const fileA = { fileId: crypto.randomUUID(), originalName: "wrong.pdf", label: "Wrong file", storageName: storedA, mimeType: "application/pdf", size: 10 };
  const fileB = { fileId: crypto.randomUUID(), originalName: "right.pdf", label: "Right file", storageName: storedB, mimeType: "application/pdf", size: 10 };
  await Attachment.create({ attachmentId, hospitalId: "ART_BANK", centreId: "ART_BANK", category: "BANK_DOCUMENT", label: "Delete test", status: "DRAFT", files: [fileA, fileB] });

  for (const token of [bankToken, hospitalToken]) {
    const denied = await request(`/api/attachments/${attachmentId}/files/${fileA.fileId}`, token, "DELETE");
    assert.equal(denied.status, 403);
  }

  const one = await request(`/api/attachments/${attachmentId}/files/${fileA.fileId}`, superAdminToken, "DELETE");
  assert.equal(one.status, 200);
  assert.equal(one.body.data.packageDeleted, false);
  assert.deepEqual((await Attachment.findOne({ attachmentId })).files.map(item => item.fileId), [fileB.fileId]);
  await assert.rejects(() => readPrivateFile(storedA), error => error.code === "ENOENT");

  // Removing the last file removes the whole package.
  const last = await request(`/api/attachments/${attachmentId}/files/${fileB.fileId}`, superAdminToken, "DELETE");
  assert.equal(last.status, 200);
  assert.equal(last.body.data.packageDeleted, true);
  assert.equal(await Attachment.countDocuments({ attachmentId }), 0);
  await assert.rejects(() => readPrivateFile(storedB), error => error.code === "ENOENT");

  const gone = await request(`/api/attachments/${attachmentId}`, superAdminToken, "DELETE");
  assert.equal(gone.status, 404);
  const audit = await AuditLog.findOne({ action: "ATTACHMENT_DELETED", entityId: attachmentId }).lean();
  assert.ok(audit);
  tracked.auditIds.push(audit._id);
});

test("ART Bank manual declaration edit creates a new audited version and masks Aadhaar", async () => {
  const Declaration = require("../models/Declaration");
  const DeclarationVersion = require("../models/DeclarationVersion");
  const Signature = require("../models/Signature");
  const declarationId = `TEST-DECL-EDIT-${runId}-${crypto.randomUUID().slice(0, 8)}`;
  const signedId = `${declarationId}-SIGNED`;
  const base = {
    coupleId: `TEST-COUPLE-${runId}`, hospitalId, centreId, declarationType: "ART_BANK", confirmations: { detailsVerified: true }, status: "SUBMITTED",
    declarationData: { registrationId: "B-ve/0000", sampleId: "", patientName: "Seema", aadhaarMasked: "95••••••••15",
      wife: { name: "Seema", idType: "Aadhaar", idNumber: "62••••••••11" }, husband: { name: "Naresh", idType: "Aadhaar", idNumber: "55••••••••07" } }
  };
  await Declaration.create([{ ...base, declarationId }, { ...base, declarationId: signedId }]);
  try {
    const body = { reason: "Husband Aadhaar entered wrongly", husband: { idType: "Aadhaar", idNumber: "123456789012" }, registrationId: "B-ve/0001" };
    for (const token of [staffToken, hospitalToken]) {
      const denied = await request(`/api/declarations/${declarationId}/details`, token, "PUT", body);
      assert.equal(denied.status, 403);
    }
    const unknownField = await request(`/api/declarations/${declarationId}/details`, superAdminToken, "PUT", { reason: "test", status: "APPROVED" });
    assert.equal(unknownField.status, 400);
    assert.equal(unknownField.body.errorCode, "INVALID_DECLARATION_EDIT");

    const edited = await request(`/api/declarations/${declarationId}/details`, bankToken, "PUT", body);
    assert.equal(edited.status, 200, JSON.stringify(edited.body));
    assert.equal(edited.body.data.currentVersion, 2);
    const saved = await Declaration.findOne({ declarationId }).lean();
    assert.equal(saved.declarationData.registrationId, "B-ve/0001");
    assert.equal(saved.declarationData.husband.idNumber, "12••••••••12");
    assert.equal(saved.declarationData.husband.name, "Naresh");
    assert.equal(JSON.stringify(saved).includes("123456789012"), false);
    assert.equal(saved.status, "SUBMITTED");
    const versions = await DeclarationVersion.find({ declarationId }).sort({ version: 1 }).lean();
    assert.deepEqual(versions.map(item => item.version), [1, 2]);
    assert.equal(versions[0].declarationData.registrationId, "B-ve/0000");
    const audit = await AuditLog.findOne({ action: "DECLARATION_EDITED", entityId: declarationId }).lean();
    assert.ok(audit);
    tracked.auditIds.push(audit._id);

    await Signature.collection.insertOne({ signatureId: `TEST-SIG-${runId}-${crypto.randomUUID()}`, declarationId: signedId, valid: true, declarationVersion: 1 });
    const signed = await request(`/api/declarations/${signedId}/details`, superAdminToken, "PUT", { reason: "test", registrationId: "X" });
    assert.equal(signed.status, 409);
    assert.equal(signed.body.errorCode, "DECLARATION_SIGNED");
  } finally {
    await Declaration.deleteMany({ declarationId: { $in: [declarationId, signedId] } });
    await DeclarationVersion.collection.deleteMany({ declarationId: { $in: [declarationId, signedId] } }); // versions are immutable through the model
    await Signature.collection.deleteMany({ declarationId: signedId });
  }
});

test("donor documents and Aadhaar packages show the donor's Donor ID and UHID", async () => {
  const donor = await createDonor();
  const manualDonorId = `DOC-${crypto.randomUUID().slice(0, 10)}`;
  tracked.manualDonorIds.push(manualDonorId);
  await Donor.updateOne({ donorId: donor.donorId }, { $set: { manualDonorId, uhid: `U${crypto.randomUUID().slice(0, 6).toUpperCase()}` } });
  const fresh = await Donor.findOne({ donorId: donor.donorId }).lean();
  const ids = [`TEST-ATTACH-DONORDOC-${runId}-${crypto.randomUUID()}`, `TEST-ATTACH-DONORAAD-${runId}-${crypto.randomUUID()}`];
  tracked.attachments.push(...ids);
  const file = { fileId: crypto.randomUUID(), originalName: "a.pdf", label: "Blood Reports", storageName: `${crypto.randomUUID()}.enc`, mimeType: "application/pdf", size: 10 };
  await Attachment.create([
    { attachmentId: ids[0], hospitalId: "ART_BANK", centreId: "ART_BANK", relatedId: donor.donorId, category: "DONOR_DOCUMENT", label: "Blood Reports", status: "SUBMITTED", files: [file] },
    { attachmentId: ids[1], hospitalId: "ART_BANK", centreId: "ART_BANK", relatedId: donor.donorId, category: "DONOR_AADHAAR", label: "Aadhaar", status: "DRAFT", files: [{ ...file, fileId: crypto.randomUUID() }] }
  ]);
  const response = await request(`/api/attachments?q=${encodeURIComponent(manualDonorId)}`, superAdminToken);
  assert.equal(response.status, 200);
  const byId = new Map(response.body.data.map(item => [item.attachmentId, item]));
  for (const id of ids) {
    assert.equal(byId.get(id)?.donorManualId, manualDonorId);
    assert.equal(byId.get(id)?.donorUhid, fresh.uhid);
  }
});

test("hospital donor lookup shows only donors in its own stock, without name, Aadhaar or internal codes", async () => {
  const inStock = await createDonor();
  const notInStock = await createDonor();
  const manualIn = `HD-${crypto.randomUUID().slice(0, 8)}`;
  const manualOut = `HD-${crypto.randomUUID().slice(0, 8)}`;
  tracked.manualDonorIds.push(manualIn, manualOut);
  await Donor.updateOne({ donorId: inStock.donorId }, { $set: { manualDonorId: manualIn, name: "Secret Name", aadhaarMasked: "12••••••••34", bloodGroup: "B-" } });
  await Donor.updateOne({ donorId: notInStock.donorId }, { $set: { manualDonorId: manualOut } });
  await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId, donorId: inStock.donorId });
  await createVial({ status: "AVAILABLE_AT_ART_BANK", donorId: notInStock.donorId });
  const docId = `TEST-ATTACH-HDONOR-${runId}-${crypto.randomUUID()}`;
  const aadhaarId = `TEST-ATTACH-HDONORAAD-${runId}-${crypto.randomUUID()}`;
  tracked.attachments.push(docId, aadhaarId);
  const file = label => ({ fileId: crypto.randomUUID(), originalName: `${label}.pdf`, label, storageName: `${crypto.randomUUID()}.enc`, mimeType: "application/pdf", size: 10 });
  await Attachment.create([
    { attachmentId: docId, hospitalId: "ART_BANK", centreId: "ART_BANK", relatedId: inStock.donorId, category: "DONOR_DOCUMENT", label: "Blood Reports", status: "SUBMITTED", files: [file("Blood Reports")] },
    { attachmentId: aadhaarId, hospitalId: "ART_BANK", centreId: "ART_BANK", relatedId: inStock.donorId, category: "DONOR_AADHAAR", label: "Aadhaar", status: "SUBMITTED", files: [file("Aadhaar card")] }
  ]);

  const search = await request(`/api/attachments/hospital-donors?q=${encodeURIComponent(manualIn)}`, hospitalToken);
  assert.equal(search.status, 200);
  assert.equal(search.body.data.length, 1);
  assert.equal(search.body.data[0].manualDonorId, manualIn);
  assert.equal(search.body.data[0].documentFiles, 1);
  const outside = await request(`/api/attachments/hospital-donors?q=${encodeURIComponent(manualOut)}`, hospitalToken);
  assert.equal(outside.body.data.length, 0);

  const profile = await request(`/api/attachments/hospital-donor?donor=${encodeURIComponent(manualIn)}`, hospitalToken);
  assert.equal(profile.status, 200);
  assert.equal(profile.body.data.donor.bloodGroup, "B-");
  assert.deepEqual(profile.body.data.documents.map(item => item.attachmentId), [docId]);
  const text = JSON.stringify(profile.body) + JSON.stringify(search.body);
  for (const secret of ["Secret Name", "12••••••••34", inStock.donorId]) assert.equal(text.includes(secret), false, `must not expose ${secret}`);

  const notMine = await request(`/api/attachments/hospital-donor?donor=${encodeURIComponent(manualOut)}`, hospitalToken);
  assert.equal(notMine.status, 404);
  const bankDenied = await request(`/api/attachments/hospital-donors?q=x`, bankToken);
  assert.equal(bankDenied.status, 403);
});

test("donor documents stay with the ART Bank until submitted, can be unsubmitted, and donor Aadhaar cards cannot be shared", async () => {
  const donor = await createDonor();
  const manualDonorId = `SH-${crypto.randomUUID().slice(0, 8)}`;
  tracked.manualDonorIds.push(manualDonorId);
  await Donor.updateOne({ donorId: donor.donorId }, { $set: { manualDonorId } });
  await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: hospitalId, centre: centreId, donorId: donor.donorId });
  const docId = `TEST-ATTACH-SHARE-${runId}-${crypto.randomUUID()}`;
  const aadhaarId = `TEST-ATTACH-SHAREAAD-${runId}-${crypto.randomUUID()}`;
  tracked.attachments.push(docId, aadhaarId);
  const file = label => ({ fileId: crypto.randomUUID(), originalName: `${label}.pdf`, label, storageName: `${crypto.randomUUID()}.enc`, mimeType: "application/pdf", size: 10 });
  await Attachment.create([
    { attachmentId: docId, hospitalId: "ART_BANK", centreId: "ART_BANK", relatedId: donor.donorId, category: "DONOR_DOCUMENT", label: "Aadhar Card", status: "DRAFT", files: [file("Aadhar Card")] },
    { attachmentId: aadhaarId, hospitalId: "ART_BANK", centreId: "ART_BANK", relatedId: donor.donorId, category: "DONOR_AADHAAR", label: "Aadhaar", status: "DRAFT", files: [file("Aadhaar")] }
  ]);
  const hospitalSees = async () => (await request(`/api/attachments/hospital-donor?donor=${encodeURIComponent(manualDonorId)}`, hospitalToken)).body.data.documents.map(item => item.attachmentId);

  assert.deepEqual(await hospitalSees(), []);
  const submitted = await request(`/api/attachments/${encodeURIComponent(docId)}/visibility`, superAdminToken, "PATCH", { status: "SUBMITTED" });
  assert.equal(submitted.status, 200);
  assert.deepEqual(await hospitalSees(), [docId]);
  const unsubmitted = await request(`/api/attachments/${encodeURIComponent(docId)}/visibility`, superAdminToken, "PATCH", { status: "DRAFT" });
  assert.equal(unsubmitted.status, 200);
  assert.deepEqual(await hospitalSees(), []);

  const aadhaar = await request(`/api/attachments/${encodeURIComponent(aadhaarId)}/visibility`, superAdminToken, "PATCH", { status: "SUBMITTED" });
  assert.equal(aadhaar.status, 409);
  assert.equal(aadhaar.body.errorCode, "DONOR_AADHAAR_NOT_SHAREABLE");
});

test("wrong passwords lock only that account; other accounts on the same network can still sign in", async () => {
  const make = async label => {
    const user = await User.create({
      username: `phase1a-lock-${label}-${runId}-${crypto.randomUUID()}`,
      passwordHash: await bcrypt.hash(`test-password-${runId}`, 4),
      role: "HOSPITAL_USER", hospitalId, centreId, sessionVersion: 1, active: true
    });
    tracked.users.push(user._id);
    return user;
  };
  const locked = await make("a");
  const other = await make("b");
  const statuses = [];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    statuses.push((await request("/api/auth/login", "", "POST", { username: locked.username, password: "wrong-test-password" })).status);
  }
  assert.deepEqual(statuses, [401, 401, 423, 423]);
  const signedIn = await request("/api/auth/login", "", "POST", { username: other.username, password: `test-password-${runId}` });
  assert.equal(signedIn.status, 200);
  assert.ok(signedIn.body.data?.token || signedIn.body.token || signedIn.body.success);
});

test("forgot password: emails a one-time link to the account's own address and never reveals which addresses exist", async () => {
  const mail = require("../services/mailService");
  const { hashToken } = require("../services/passwordResetService");
  const original = { configured: mail.isMailConfigured, send: mail.sendMail };
  const sent = [];
  mail.isMailConfigured = () => true;
  mail.sendMail = async message => { sent.push(message); };
  const waitForMail = async count => {
    for (let i = 0; i < 40 && sent.length < count; i += 1) await new Promise(resolve => setTimeout(resolve, 50));
  };
  try {
    const email = ` Reset.${runId}@Example.COM `;
    const username = `phase1a-reset-${runId}`;
    const created = await request("/api/users", superAdminToken, "POST", { username, password: "Old-pass-12345", name: "Reset Tester", role: "ART_BANK_STAFF", email });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const userId = created.body.data._id;
    tracked.users.push(userId);
    assert.equal(created.body.data.email, email.trim().toLowerCase());

    const duplicate = await request("/api/users", superAdminToken, "POST", { username: `${username}-2`, password: "Old-pass-12345", name: "Dup", role: "ART_BANK_STAFF", email: email.toUpperCase() });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.errorCode, "EMAIL_IN_USE");
    const badEmail = await request(`/api/users/${userId}`, superAdminToken, "PUT", { email: "not-an-email" });
    assert.equal(badEmail.status, 400);
    const changed = await request(`/api/users/${userId}`, superAdminToken, "PUT", { email: `Changed.${runId}@example.com` });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(changed.body.data.email, `changed.${runId}@example.com`);
    const cleared = await request(`/api/users/${userId}`, superAdminToken, "PUT", { email: "" });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.data.email, undefined);
    assert.equal((await request(`/api/users/${userId}`, superAdminToken, "PUT", { email })).status, 200);

    // Unknown address: same answer, no email.
    const unknown = await request("/api/auth/forgot-password", "", "POST", { email: `nobody-${runId}@example.com` });
    const known = await request("/api/auth/forgot-password", "", "POST", { email: email.toUpperCase() });
    assert.equal(unknown.status, 200);
    assert.equal(known.status, 200);
    assert.equal(unknown.body.message, known.body.message);
    await waitForMail(1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, email.trim().toLowerCase());
    const token = /reset-password#token=([A-Za-z0-9_-]+)/.exec(sent[0].text)?.[1];
    assert.ok(token, "email contains the reset link");
    const stored = await User.findById(userId).select("+passwordResetTokenHash +passwordResetExpiresAt sessionVersion").lean();
    assert.equal(stored.passwordResetTokenHash, hashToken(token), "only the hash is stored");
    assert.ok(stored.passwordResetExpiresAt > new Date());

    // Asking again within a minute sends nothing more.
    await request("/api/auth/forgot-password", "", "POST", { email });
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(sent.length, 1);

    // The reset fields never leave the server.
    const listed = await request("/api/users?limit=500", superAdminToken);
    const row = listed.body.data.find(item => item._id === userId);
    assert.ok(row);
    assert.equal(JSON.stringify(row).includes("passwordReset"), false);

    const weak = await request("/api/auth/reset-password", "", "POST", { token, password: "short1" });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.errorCode, "WEAK_PASSWORD");
    const wrong = await request("/api/auth/reset-password", "", "POST", { token: `${token.slice(0, -2)}xx`, password: "New-pass-67890" });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.errorCode, "RESET_LINK_INVALID");

    await User.updateOne({ _id: userId }, { $set: { failedLoginAttempts: 3, lockedUntil: new Date(Date.now() + 600000) } });
    const done = await request("/api/auth/reset-password", "", "POST", { token, password: "New-pass-67890" });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const afterReset = await User.findById(userId).select("+passwordResetTokenHash sessionVersion lockedUntil failedLoginAttempts").lean();
    assert.equal(afterReset.passwordResetTokenHash, undefined);
    assert.equal(afterReset.sessionVersion, stored.sessionVersion + 1, "other sessions are signed out");
    assert.equal(afterReset.lockedUntil, undefined, "the login lock is cleared");
    assert.equal(afterReset.failedLoginAttempts, 0);

    const reused = await request("/api/auth/reset-password", "", "POST", { token, password: "Another-pass-111" });
    assert.equal(reused.status, 400, "a link works only once");
    const oldLogin = await request("/api/auth/login", "", "POST", { username, password: "Old-pass-12345" });
    assert.equal(oldLogin.status, 401);
    await User.updateOne({ _id: userId }, { $set: { failedLoginAttempts: 0 } });
    const newLogin = await request("/api/auth/login", "", "POST", { username, password: "New-pass-67890" });
    assert.equal(newLogin.status, 200, JSON.stringify(newLogin.body));

    // An expired link is refused.
    const expiredToken = crypto.randomBytes(32).toString("base64url");
    await User.updateOne({ _id: userId }, { $set: { passwordResetTokenHash: hashToken(expiredToken), passwordResetExpiresAt: new Date(Date.now() - 1000) } });
    const expired = await request("/api/auth/reset-password", "", "POST", { token: expiredToken, password: "Expired-pass-222" });
    assert.equal(expired.status, 400);

    // Without email settings the page says so instead of pretending to send.
    mail.isMailConfigured = () => false;
    const off = await request("/api/auth/forgot-password", "", "POST", { email });
    assert.equal(off.status, 503);
    assert.equal(off.body.errorCode, "MAIL_NOT_CONFIGURED");
  } finally {
    mail.isMailConfigured = original.configured;
    mail.sendMail = original.send;
  }
});

test("signed-in users can change their own password, only with the right current password", async () => {
  const username = `phase1a-selfpw-${runId}`;
  const created = await request("/api/users", superAdminToken, "POST", { username, password: "First-pass-12345", name: "Self Change", role: "ART_BANK_STAFF" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  tracked.users.push(created.body.data._id);
  const login = await request("/api/auth/login", "", "POST", { username, password: "First-pass-12345" });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const token = login.body.data.token;

  const wrong = await request("/api/auth/change-password", token, "POST", { currentPassword: "Not-the-pass-1", newPassword: "Second-pass-6789" });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.errorCode, "CURRENT_PASSWORD_WRONG");
  const weak = await request("/api/auth/change-password", token, "POST", { currentPassword: "First-pass-12345", newPassword: "short1" });
  assert.equal(weak.body.errorCode, "WEAK_PASSWORD");
  const same = await request("/api/auth/change-password", token, "POST", { currentPassword: "First-pass-12345", newPassword: "First-pass-12345" });
  assert.equal(same.body.errorCode, "SAME_PASSWORD");
  const noAuth = await request("/api/auth/change-password", "", "POST", { currentPassword: "First-pass-12345", newPassword: "Second-pass-6789" });
  assert.equal(noAuth.status, 401);

  const changed = await request("/api/auth/change-password", token, "POST", { currentPassword: "First-pass-12345", newPassword: "Second-pass-6789" });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal((await request("/api/batches", token)).status === 401, false, "the current session keeps working");
  assert.equal((await request("/api/auth/login", "", "POST", { username, password: "First-pass-12345" })).status, 401);
  assert.equal((await request("/api/auth/login", "", "POST", { username, password: "Second-pass-6789" })).status, 200);
});

test("Super Admin can delete only accounts that were never used", async () => {
  const make = async (label, body) => {
    const username = `phase1a-del-${label}-${runId}`;
    const created = await request("/api/users", superAdminToken, "POST", { username, password: "First-pass-12345", name: `Delete ${label}`, ...body });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    tracked.users.push(created.body.data._id);
    return { id: String(created.body.data._id), username };
  };
  const remove = (id, token = superAdminToken) => request(`/api/users/${id}`, token, "DELETE");

  const unused = await make("unused", { role: "ART_BANK_STAFF" });
  assert.equal((await remove(unused.id, bankToken)).status, 403, "only the Super Admin can delete");
  assert.equal((await remove(unused.id, hospitalToken)).status, 403);
  assert.equal((await remove("not-an-id")).status, 404);
  assert.equal((await remove(String(superAdminId))).body.errorCode, "CANNOT_DELETE_SELF");

  // A wrong password typed by someone else does not count as use.
  assert.equal((await request("/api/auth/login", "", "POST", { username: unused.username, password: "Wrong-pass-1" })).status, 401);
  const gone = await remove(unused.id);
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  assert.equal(await User.exists({ _id: unused.id }), null);
  const audit = await AuditLog.findOne({ action: "USER_DELETED", entityId: unused.id }).lean();
  assert.equal(audit.newValues.deletedUsername, unused.username);
  const auditPage = await request("/api/audit?action=USER_DELETED", superAdminToken);
  const shown = auditPage.body.data.logs.find(log => log.entityId === unused.id);
  assert.equal(shown.summary, `user deleted: ${unused.username}`, "the audit page names the deleted account");
  assert.equal(shown.newValues.assignedRole, "ART_BANK_STAFF");
  assert.equal(audit.userId, String(superAdminId));
  assert.equal((await remove(unused.id)).status, 404);
  const reused = await make("unused", { role: "ART_BANK_STAFF" });

  assert.equal((await request("/api/auth/login", "", "POST", { username: reused.username, password: "First-pass-12345" })).status, 200);
  const used = await remove(reused.id);
  assert.equal(used.status, 409);
  assert.equal(used.body.errorCode, "USER_HAS_ACTIVITY");
  // Accounts from before sign-in times were stored are protected by their audit history.
  await User.updateOne({ _id: reused.id }, { $unset: { lastLoginAt: 1 } });
  assert.equal((await remove(reused.id)).body.errorCode, "USER_HAS_ACTIVITY");
  assert.ok(await User.exists({ _id: reused.id }));

  const ceo = await make("ceo", { role: "CHAIN_CEO", chainId: `CHAIN-${runId}` });
  const scope = { hospitalId: `DEL-HOSPITAL-${runId}`, centreId: `DEL-CENTRE-${runId}` };
  const hospital = await User.create({ username: `phase1a-del-hosp-${runId}`, passwordHash: "x", role: "HOSPITAL_USER", ...scope, linkedCeoId: ceo.id });
  tracked.users.push(hospital._id);
  assert.equal((await remove(ceo.id)).body.errorCode, "CEO_HAS_HOSPITALS");

  await createVial({ status: "UNUSED_AT_HOSPITAL", hospital: scope.hospitalId, centre: scope.centreId });
  assert.equal((await remove(String(hospital._id))).body.errorCode, "HOSPITAL_HAS_RECORDS");
  // With a second login for the same centre, the extra unused login can go.
  const second = await User.create({ username: `phase1a-del-hosp2-${runId}`, passwordHash: "x", role: "HOSPITAL_USER", ...scope });
  tracked.users.push(second._id);
  assert.equal((await remove(String(hospital._id))).status, 200);
  assert.equal((await remove(ceo.id)).status, 200, "a CEO with no linked hospitals can be deleted");
});
