const router = require("../http/router").Router();
const path = require("path");
const crypto = require("crypto");
const { requireAuth, allowRoles } = require("../middleware/auth");
const { upload, storePrivateFile, readPrivateFile, deletePrivateFile, validateFileContent } = require("../middleware/privateUpload");
const { scanBuffer } = require("../services/malwareScanner");
const Attachment = require("../models/Attachment");
const Couple = require("../models/Couple");
const User = require("../models/User");
const Batch = require("../models/Batch");
const Donor = require("../models/Donor");
const Vial = require("../models/Vial");
const DocumentType = require("../models/DocumentType");
const { unsafeKeyIn } = require("../http/inputSafety");
const { audit } = require("../services/recordAdminService");
const { flexibleIdPattern } = require("../utils/flexibleSearch");
const { withTransaction, RouteError } = require("../services/transactionService");
const { recordOperationalEvent } = require("../services/operationalAuditService");
const { applyStaffAttachmentScope, applyHospitalAttachmentVisibility, applyAttachmentQueryFilters } = require("../services/attachmentPrivacyService");

const BANK_ROLES = ["SUPER_ADMIN", "ART_BANK_ADMIN", "ART_BANK_STAFF"];
const ALL_ROLES = [...BANK_ROLES, "HOSPITAL_USER"];
const DEFAULT_DONOR_DOCUMENT_TYPES = ["Aadhar Card", "Blood Reports", "Declaration & Affidavits"];
const documentTypeKey = name => String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
const publicFile = file => ({ fileId: file.fileId, originalName: file.originalName, label: file.label, mimeType: file.mimeType, size: file.size });
const DONOR_CATEGORIES = ["DONOR_DOCUMENT", "DONOR_AADHAAR"];
const publicPackage = record => ({ ...record.toObject(), files: record.files.map(publicFile) });

async function hospitalAttachmentFilter(user) {
  if (!user.hospitalId || !user.centreId) return null;
  const assigned = { hospitalId: user.hospitalId, centreId: user.centreId };
  applyHospitalAttachmentVisibility(assigned, user.username);
  const donorIds = await Vial.distinct("donorId", {
    hospitalId: user.hospitalId, centreId: user.centreId,
    status: { $in: ["DISPATCHED", "UNUSED_AT_HOSPITAL", "MAPPED_USED"] }
  });
  return { $or: [
    assigned,
    { category: "DONOR_DOCUMENT", relatedId: { $in: donorIds }, status: "SUBMITTED" }
  ] };
}

const escapeRegex = value => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Matches package ID, label, case / batch / donor reference, hospital, centre and file names.
// ART Bank roles can also find donor documents by the donor's UHID or manual Donor ID.
async function withAttachmentSearch(filter, req) {
  const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  if (!search) return filter;
  const pattern = new RegExp(escapeRegex(search), "i");
  const or = [
    { attachmentId: pattern }, { label: pattern }, { relatedId: pattern }, { hospitalId: pattern },
    { centreId: pattern }, { "files.label": pattern }, { "files.originalName": pattern }
  ];
  if (BANK_ROLES.includes(req.user.role)) {
    const donors = await Donor.find({ $or: [{ uhid: pattern }, { manualDonorId: pattern }] }).select("donorId").limit(200).lean();
    if (donors.length) or.push({ relatedId: { $in: donors.map(donor => donor.donorId) } });
  }
  return { $and: [filter, { $or: or }] };
}

router.get("/", requireAuth, allowRoles(...ALL_ROLES), async (req, res) => {
  try {
    const filter = applyStaffAttachmentScope({}, req.user);
    if (req.user.role === "HOSPITAL_USER") {
      const hospitalFilter = await hospitalAttachmentFilter(req.user);
      if (!hospitalFilter) return res.status(403).json({ success: false, message: "Hospital account has no assigned hospital/centre", errorCode: "HOSPITAL_SCOPE_MISSING" });
      Object.assign(filter, hospitalFilter);
    }
    applyAttachmentQueryFilters(filter, req.query);
    // Search is added with $and so it can only narrow the role's visible packages, never widen them.
    const query = await withAttachmentSearch(filter, req);
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 500);
    const skip = Math.min(Math.max(Number.parseInt(req.query.skip, 10) || 0, 0), 100000);
    const [records, total] = await Promise.all([Attachment.find(query).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit), Attachment.countDocuments(query)]);
    // Donor documents and Aadhaar cards are linked by the internal donor reference; show the
    // donor's manual Donor ID and UHID instead, so staff can see at a glance whose file it is.
    const donorIds = [...new Set(records.filter(record => DONOR_CATEGORIES.includes(record.category)).map(record => record.relatedId).filter(Boolean))];
    const donors = donorIds.length ? await Donor.find({ donorId: { $in: donorIds } }).select("donorId uhid manualDonorId").lean() : [];
    const donorById = new Map(donors.map(donor => [donor.donorId, donor]));
    const data = records.map(record => {
      const item = publicPackage(record);
      const donor = DONOR_CATEGORIES.includes(item.category) ? donorById.get(item.relatedId) : null;
      return donor ? { ...item, donorManualId: donor.manualDonorId || "", donorUhid: donor.uhid || "" } : item;
    });
    res.json({ success: true, data, pagination: { skip, limit, total, hasMore: skip + records.length < total } });
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to fetch attachments", errorCode: "ATTACHMENTS_FETCH_ERROR" });
  }
});

// Built-in donor document types followed by the ones staff have created.
// ---------- Hospital: look up a donor of its own stock and their documents ----------
// A hospital only ever sees donors whose vials were sent to its own centre, and only the donor's
// Donor ID, UHID, blood group and physical details: never the name, Aadhaar or internal codes.
const HOSPITAL_STOCK_STATUSES = ["DISPATCHED", "UNUSED_AT_HOSPITAL", "MAPPED_USED"];
const DONOR_PROFILE_FIELDS = "donorId manualDonorId uhid bloodGroup height complexion eyeColour hairColour build";

async function hospitalStockDonorIds(user) {
  return Vial.distinct("donorId", { hospitalId: user.hospitalId, centreId: user.centreId, status: { $in: HOSPITAL_STOCK_STATUSES } });
}

async function hospitalDonorSummaries(user, donors) {
  const donorIds = donors.map(donor => donor.donorId);
  const [vialCounts, documentCounts] = await Promise.all([
    Vial.aggregate([
      { $match: { donorId: { $in: donorIds }, hospitalId: user.hospitalId, centreId: user.centreId, status: { $in: HOSPITAL_STOCK_STATUSES } } },
      { $group: { _id: { donorId: "$donorId", status: "$status" }, count: { $sum: 1 } } }
    ]),
    Attachment.aggregate([
      { $match: { relatedId: { $in: donorIds }, category: "DONOR_DOCUMENT", status: "SUBMITTED" } },
      { $group: { _id: "$relatedId", packages: { $sum: 1 }, files: { $sum: { $size: "$files" } } } }
    ])
  ]);
  const docs = new Map(documentCounts.map(row => [row._id, row]));
  return donors.map(donor => {
    const vials = { unused: 0, mapped: 0, total: 0 };
    for (const row of vialCounts) {
      if (row._id.donorId !== donor.donorId) continue;
      if (row._id.status === "MAPPED_USED") vials.mapped += row.count; else vials.unused += row.count;
      vials.total += row.count;
    }
    const { donorId, ...visible } = donor;
    return { ...visible, key: donor.manualDonorId || donor.uhid, vials, documentFiles: docs.get(donorId)?.files || 0 };
  });
}

function requireHospitalScope(req, res) {
  if (req.user.hospitalId && req.user.centreId) return true;
  res.status(403).json({ success: false, message: "Hospital account has no assigned hospital/centre", errorCode: "HOSPITAL_SCOPE_MISSING" });
  return false;
}

router.get("/hospital-donors", requireAuth, allowRoles("HOSPITAL_USER"), async (req, res) => {
  try {
    if (!requireHospitalScope(req, res)) return;
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 60) : "";
    const filter = { donorId: { $in: await hospitalStockDonorIds(req.user) } };
    if (search) {
      const pattern = flexibleIdPattern(search);
      filter.$or = [{ manualDonorId: pattern }, { uhid: pattern }];
    }
    const donors = await Donor.find(filter).select(DONOR_PROFILE_FIELDS).sort({ manualDonorId: 1 }).limit(50).lean();
    res.json({ success: true, data: await hospitalDonorSummaries(req.user, donors) });
  } catch (error) {
    console.error("Hospital donor search failed", { errorName: error?.name });
    res.status(500).json({ success: false, message: "Failed to search donors", errorCode: "HOSPITAL_DONOR_SEARCH_ERROR" });
  }
});

// Donor IDs can contain "/", so the donor is passed as ?donor= rather than in the path.
router.get("/hospital-donor", requireAuth, allowRoles("HOSPITAL_USER"), async (req, res) => {
  try {
    if (!requireHospitalScope(req, res)) return;
    const key = typeof req.query.donor === "string" ? req.query.donor.trim().slice(0, 60) : "";
    if (!key) return res.status(400).json({ success: false, message: "Donor ID or UHID is required", errorCode: "DONOR_REQUIRED" });
    const exact = new RegExp(`^${escapeRegex(key)}$`, "i");
    const donor = await Donor.findOne({ donorId: { $in: await hospitalStockDonorIds(req.user) }, $or: [{ manualDonorId: exact }, { uhid: exact }] }).select(DONOR_PROFILE_FIELDS).lean();
    if (!donor) return res.status(404).json({ success: false, message: "No donor with this ID in your stock", errorCode: "DONOR_NOT_IN_STOCK" });
    const [summary] = await hospitalDonorSummaries(req.user, [donor]);
    const documents = await Attachment.find({ relatedId: donor.donorId, category: "DONOR_DOCUMENT", status: "SUBMITTED" }).sort({ createdAt: -1 });
    res.json({ success: true, data: { donor: summary, documents: documents.map(record => {
      const { relatedId, ...item } = publicPackage(record);
      return { ...item, donorManualId: donor.manualDonorId || "", donorUhid: donor.uhid || "" };
    }) } });
  } catch (error) {
    console.error("Hospital donor profile failed", { errorName: error?.name });
    res.status(500).json({ success: false, message: "Failed to load donor profile", errorCode: "HOSPITAL_DONOR_PROFILE_ERROR" });
  }
});

router.get("/document-types", requireAuth, allowRoles(...BANK_ROLES), async (req, res) => {
  try {
    const saved = await DocumentType.find({}).sort({ name: 1 }).select("name key").lean();
    const builtIn = new Set(DEFAULT_DONOR_DOCUMENT_TYPES.map(documentTypeKey));
    res.json({ success: true, data: { defaults: DEFAULT_DONOR_DOCUMENT_TYPES, custom: saved.filter(item => !builtIn.has(item.key)).map(item => item.name) } });
  } catch {
    res.status(500).json({ success: false, message: "Failed to load document types", errorCode: "DOCUMENT_TYPES_FETCH_ERROR" });
  }
});

async function rememberDocumentTypes(labels, username) {
  const builtIn = new Set(DEFAULT_DONOR_DOCUMENT_TYPES.map(documentTypeKey));
  const fresh = new Map();
  for (const label of labels) {
    const name = String(label || "").trim().replace(/\s+/g, " ").slice(0, 120);
    const key = documentTypeKey(name);
    if (name && !builtIn.has(key)) fresh.set(key, name);
  }
  await Promise.all([...fresh].map(([key, name]) => DocumentType.updateOne({ key }, { $setOnInsert: { key, name, createdBy: username } }, { upsert: true })));
}

router.post("/", requireAuth, allowRoles(...ALL_ROLES), (req, res, next) => {
  upload.array("files", 5)(req, res, async error => {
    if (!error) return next();
    if (error.code === "LIMIT_FILE_SIZE") return res.status(413).json({ success: false, message: "Each uploaded file must be no larger than 10 MB", errorCode: "UPLOAD_FILE_TOO_LARGE" });
    if (error.code === "LIMIT_FILE_COUNT") return res.status(400).json({ success: false, message: "An attachment package can contain at most 5 files", errorCode: "UPLOAD_FILE_COUNT_EXCEEDED" });
    return res.status(400).json({ success: false, message: error.message || "Upload rejected", errorCode: "INVALID_UPLOAD" });
  });
}, async (req, res) => {
  const storedFiles = [];
  try {
    let metadata;
    try { metadata = JSON.parse(req.body.metadata || "{}"); }
    catch { return res.status(400).json({ success: false, message: "Attachment metadata must be valid JSON", errorCode: "INVALID_ATTACHMENT_METADATA" }); }
    // Metadata arrives inside the upload, so it gets the same operator / type checks as JSON bodies.
    const textFields = ["hospitalId", "centreId", "relatedId", "category", "label"];
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) || unsafeKeyIn(metadata)
        || textFields.some(field => metadata[field] !== undefined && typeof metadata[field] !== "string")
        || (metadata.share !== undefined && typeof metadata.share !== "boolean")
        || (metadata.fileLabels !== undefined && (!Array.isArray(metadata.fileLabels) || metadata.fileLabels.some(item => typeof item !== "string")))) {
      return res.status(400).json({ success: false, message: "Attachment details are not valid", errorCode: "INVALID_ATTACHMENT_METADATA" });
    }
    let { hospitalId, centreId, relatedId = "", category, label, fileLabels = [], share = false } = metadata;
    if (!category || !label || !req.files?.length || (category !== "DONOR_DOCUMENT" && (!hospitalId || !centreId))) {
      return res.status(400).json({ success: false, message: "Hospital, centre, category, package label and at least one file are required", errorCode: "ATTACHMENT_DATA_REQUIRED" });
    }
    if (req.files.reduce((total, file) => total + file.size, 0) > 50 * 1024 * 1024) {
      return res.status(413).json({ success: false, message: "A package cannot exceed 50 MB in total", errorCode: "ATTACHMENT_PACKAGE_TOO_LARGE" });
    }
    if (category === "BATCH_DOCUMENT" && !relatedId) return res.status(400).json({ success: false, message: "Batch ID is required for batch documents", errorCode: "BATCH_ID_REQUIRED" });
    if (category === "DONOR_DOCUMENT") {
      if (!BANK_ROLES.includes(req.user.role)) return res.status(403).json({ success: false, message: "Only ART Bank roles may upload donor documents", errorCode: "ATTACHMENT_TYPE_DENIED" });
      if (!relatedId || !await Donor.exists({ donorId: relatedId })) return res.status(404).json({ success: false, message: "Donor not found", errorCode: "DONOR_NOT_FOUND" });
      hospitalId = "ART_BANK";
      centreId = "ART_BANK";
    }
    if (req.user.role === "HOSPITAL_USER") {
      if (!req.user.hospitalId || !req.user.centreId || hospitalId !== req.user.hospitalId || centreId !== req.user.centreId) {
        return res.status(403).json({ success: false, message: "You may upload only for your assigned hospital and centre", errorCode: "HOSPITAL_SCOPE_DENIED" });
      }
      if (category === "BATCH_DOCUMENT" && !BANK_ROLES.includes(req.user.role)) return res.status(403).json({ success: false, message: "Only ART Bank staff may upload batch documents", errorCode: "ATTACHMENT_TYPE_DENIED" });
      const assignedScope = category === "BATCH_DOCUMENT" ? true : await User.exists({ role: "HOSPITAL_USER", active: true, hospitalId, centreId });
      if (!assignedScope) return res.status(400).json({ success: false, message: "No active hospital user is assigned to the selected hospital and centre", errorCode: "HOSPITAL_SCOPE_NOT_FOUND" });
      if (category !== "IDENTITY_DOCUMENT" || !relatedId) return res.status(403).json({ success: false, message: "Hospital users may upload identity documents only for their own couple cases", errorCode: "ATTACHMENT_TYPE_DENIED" });
      const couple = await Couple.findOne({ coupleId: relatedId, hospitalId, centreId }).select("coupleId").lean();
      if (!couple) return res.status(404).json({ success: false, message: "Couple case not found in this hospital/centre", errorCode: "COUPLE_NOT_FOUND" });
    }
    if (!BANK_ROLES.includes(req.user.role) && req.user.role !== "HOSPITAL_USER") return res.status(403).json({ success: false, message: "Permission denied", errorCode: "FORBIDDEN" });

    const labels = Array.isArray(fileLabels) ? fileLabels : [];
    for (const file of req.files) {
      validateFileContent(file);
      await scanBuffer(file.buffer);
      storedFiles.push(await storePrivateFile(file.buffer));
    }
    const attachmentId = `ATT-${crypto.randomUUID()}`;
    const files = req.files.map((file, index) => ({ fileId: crypto.randomUUID(), originalName: path.basename(String(file.originalname || "").replace(/\\/g, "/")), label: String(labels[index] || "").slice(0, 120), storageName: storedFiles[index], mimeType: file.mimetype, size: file.size }));
    const record = await withTransaction(async session => {
      if (category === "BATCH_DOCUMENT" && !await Batch.findOne({ batchId: relatedId }).select("_id").session(session).lean()) {
        throw new RouteError(404, "Batch not found", "BATCH_NOT_FOUND");
      }
      const [created] = await Attachment.create([{
        attachmentId, hospitalId, centreId, relatedId,
        // Donor documents stay with the ART Bank until shared ("Share with hospitals now" or Submit later).
        category, label, status: category === "DONOR_DOCUMENT" && share ? "SUBMITTED" : "DRAFT",
        ...(category === "DONOR_DOCUMENT" && share ? { submittedBy: req.user.username, submittedAt: new Date() } : {}),
        createdBy: req.user.username, files
      }], { session });
      if (category === "BATCH_DOCUMENT") {
        const linked = await Batch.updateOne({ batchId: relatedId }, { $set: { documentsVerified: true }, $push: { attachments: created._id } }, { session });
        if (linked.matchedCount !== 1) throw new RouteError(404, "Batch not found", "BATCH_NOT_FOUND");
      }
      await recordOperationalEvent({ actorId: String(req.user.id), role: req.user.role, event: "ATTACHMENT_UPLOADED", entityId: attachmentId, metadata: { attachmentId, hospitalId, centreId, category, relatedId, count: files.length }, ip: req.ip, session });
      return created;
    });
    if (category === "DONOR_DOCUMENT") {
      await rememberDocumentTypes(files.map(file => file.label), req.user.username).catch(error => console.error("Saving document types failed", { errorName: error?.name }));
    }
    res.status(201).json({ success: true, data: publicPackage(record) });
  } catch (error) {
    await Promise.all(storedFiles.map(file => deletePrivateFile(file).catch(() => {})));
    if (error instanceof RouteError) return res.status(error.status).json({ success: false, message: error.message, errorCode: error.errorCode });
    if (error.code === "FILE_CONTENT_MISMATCH") return res.status(400).json({ success: false, message: "File contents do not match the declared file type", errorCode: "INVALID_FILE_CONTENT" });
    if (error.code === "MALWARE_DETECTED") return res.status(422).json({ success: false, message: "The uploaded file was rejected by malware scanning", errorCode: "MALWARE_DETECTED" });
    if (error.code === "SCANNER_UNAVAILABLE") return res.status(503).json({ success: false, message: "File scanning is temporarily unavailable; try again later", errorCode: "FILE_SCANNER_UNAVAILABLE" });
    console.error("Attachment upload failed", { errorName: error?.name || "Error", errorCode: error?.code || "ATTACHMENT_UPLOAD_ERROR" });
    res.status(500).json({ success: false, message: "Failed to save uploaded files", errorCode: "ATTACHMENT_UPLOAD_ERROR" });
  }
});

router.patch("/:attachmentId/visibility", requireAuth, allowRoles(...BANK_ROLES), async (req, res) => {
  try {
    if (!["SUBMITTED", "DRAFT"].includes(req.body.status)) return res.status(400).json({ success: false, message: "Visibility status must be SUBMITTED or DRAFT", errorCode: "INVALID_ATTACHMENT_STATUS" });
    const attachment = await withTransaction(async session => {
      const current = await Attachment.findOne(applyStaffAttachmentScope({ attachmentId: req.params.attachmentId }, req.user)).session(session);
      if (!current) throw new RouteError(404, "Attachment package not found", "ATTACHMENT_NOT_FOUND");
      // Donor Aadhaar cards from donor registration are never shared with hospitals.
      if (current.category === "DONOR_AADHAAR") throw new RouteError(409, "Donor Aadhaar cards stay with the ART Bank and cannot be shared with hospitals", "DONOR_AADHAAR_NOT_SHAREABLE");
      current.status = req.body.status;
      current.submittedBy = req.body.status === "SUBMITTED" ? req.user.username : undefined;
      current.submittedAt = req.body.status === "SUBMITTED" ? new Date() : undefined;
      await current.save({ session });
      await recordOperationalEvent({ actorId: String(req.user.id), role: req.user.role, event: req.body.status === "SUBMITTED" ? "ATTACHMENT_SUBMITTED" : "ATTACHMENT_UNSUBMITTED", entityId: current.attachmentId, metadata: { attachmentId: current.attachmentId, status: current.status, hospitalId: current.hospitalId, centreId: current.centreId }, ip: req.ip, session });
      return current;
    });
    res.json({ success: true, data: publicPackage(attachment) });
  } catch (error) {
    if (error instanceof RouteError) return res.status(error.status).json({ success: false, message: error.message, errorCode: error.errorCode });
    res.status(500).json({ success: false, message: "Failed to update attachment visibility", errorCode: "ATTACHMENT_VISIBILITY_ERROR" });
  }
});

router.get("/:attachmentId/files/:fileId", requireAuth, allowRoles(...ALL_ROLES), async (req, res) => {
  try {
    const filter = applyStaffAttachmentScope({ attachmentId: req.params.attachmentId }, req.user);
    if (req.user.role === "HOSPITAL_USER") {
      const hospitalFilter = await hospitalAttachmentFilter(req.user);
      if (!hospitalFilter) return res.status(404).json({ success: false, message: "Attachment file not found", errorCode: "ATTACHMENT_NOT_FOUND" });
      Object.assign(filter, hospitalFilter);
    }
    const attachment = await Attachment.findOne(filter);
    if (!attachment) return res.status(404).json({ success: false, message: "Attachment package not found", errorCode: "ATTACHMENT_NOT_FOUND" });
    const file = attachment.files.find(item => item.fileId === req.params.fileId);
    if (!file) return res.status(404).json({ success: false, message: "Attachment file not found", errorCode: "ATTACHMENT_FILE_NOT_FOUND" });
    await recordOperationalEvent({ actorId: String(req.user.id), role: req.user.role, event: "ATTACHMENT_DOWNLOADED", entityId: attachment.attachmentId, metadata: { attachmentId: attachment.attachmentId, hospitalId: attachment.hospitalId, centreId: attachment.centreId }, ip: req.ip });
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `attachment; filename="${path.basename(file.originalName).replace(/[\"\r\n]/g, "_")}"`);
    res.send(await readPrivateFile(file.storageName));
  } catch (error) {
    if (error.code === "ENOENT") return res.status(404).json({ success: false, message: "Attachment file is missing from private storage", errorCode: "ATTACHMENT_FILE_MISSING" });
    res.status(500).json({ success: false, message: "Failed to retrieve attachment", errorCode: "ATTACHMENT_DOWNLOAD_ERROR" });
  }
});

// ---------- Super Admin: remove a wrong attachment ----------
// The database change is saved first; the encrypted files are removed from disk only afterwards.
async function removeStoredFiles(storageNames) {
  for (const storageName of storageNames) {
    await deletePrivateFile(storageName).catch(error => console.error("Could not remove attachment file", { errorName: error?.name }));
  }
}

// Delete one file from a package. Removing the last file removes the whole package.
router.delete("/:attachmentId/files/:fileId", requireAuth, allowRoles("SUPER_ADMIN"), async (req, res) => {
  try {
    const removed = [];
    const result = await withTransaction(async session => {
      const attachment = await Attachment.findOne({ attachmentId: req.params.attachmentId }).session(session);
      if (!attachment) throw new RouteError(404, "Attachment package not found", "ATTACHMENT_NOT_FOUND");
      const file = attachment.files.find(item => item.fileId === req.params.fileId);
      if (!file) throw new RouteError(404, "Attachment file not found", "ATTACHMENT_FILE_NOT_FOUND");
      removed.push(file.storageName);
      const packageGone = attachment.files.length === 1;
      if (packageGone) {
        await Attachment.deleteOne({ _id: attachment._id }, { session });
        await Batch.updateMany({ attachments: attachment._id }, { $pull: { attachments: attachment._id } }, { session });
      } else {
        await Attachment.updateOne({ _id: attachment._id }, { $pull: { files: { fileId: file.fileId } } }, { session });
      }
      await audit(req, session, packageGone ? "ATTACHMENT_DELETED" : "ATTACHMENT_FILE_DELETED", "Attachment", attachment.attachmentId,
        packageGone ? "Attachment package deleted by Super Admin (last file removed)" : "Attachment file deleted by Super Admin",
        { category: attachment.category, fileLabel: file.label || "", relatedId: attachment.relatedId || "" });
      return { attachmentId: attachment.attachmentId, fileId: file.fileId, packageDeleted: packageGone };
    });
    await removeStoredFiles(removed);
    res.json({ success: true, message: result.packageDeleted ? "File deleted; the package had no other files, so it was removed" : "File deleted", data: result });
  } catch (error) {
    if (error instanceof RouteError) return res.status(error.status).json({ success: false, message: error.message, errorCode: error.errorCode });
    console.error("Attachment file delete failed", { errorName: error?.name });
    res.status(500).json({ success: false, message: "Failed to delete the file", errorCode: "ATTACHMENT_DELETE_ERROR" });
  }
});

// Delete a whole package and all of its files.
router.delete("/:attachmentId", requireAuth, allowRoles("SUPER_ADMIN"), async (req, res) => {
  try {
    const removed = [];
    const result = await withTransaction(async session => {
      const attachment = await Attachment.findOne({ attachmentId: req.params.attachmentId }).session(session);
      if (!attachment) throw new RouteError(404, "Attachment package not found", "ATTACHMENT_NOT_FOUND");
      removed.push(...attachment.files.map(file => file.storageName));
      await Attachment.deleteOne({ _id: attachment._id }, { session });
      await Batch.updateMany({ attachments: attachment._id }, { $pull: { attachments: attachment._id } }, { session });
      await audit(req, session, "ATTACHMENT_DELETED", "Attachment", attachment.attachmentId, "Attachment package deleted by Super Admin",
        { category: attachment.category, files: attachment.files.length, relatedId: attachment.relatedId || "" });
      return { attachmentId: attachment.attachmentId, filesDeleted: attachment.files.length };
    });
    await removeStoredFiles(removed);
    res.json({ success: true, message: "Attachment package deleted", data: result });
  } catch (error) {
    if (error instanceof RouteError) return res.status(error.status).json({ success: false, message: error.message, errorCode: error.errorCode });
    console.error("Attachment delete failed", { errorName: error?.name });
    res.status(500).json({ success: false, message: "Failed to delete the attachment", errorCode: "ATTACHMENT_DELETE_ERROR" });
  }
});

module.exports = router;
