const router = require("../http/router").Router();
const bcrypt = require("bcryptjs");
const { passwordProblem } = require("../services/passwordPolicy");
const mongoose = require("mongoose");

const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const { requireAuth, allowRoles } = require("../middleware/auth");
const { scopeId, scopeNameKey, hasHospitalScopeNameCollision } = require("../utils/scopeIds");
const { RouteError, sendRouteError, withTransaction } = require("../services/transactionService");
const HOSPITAL_RECORD_MODELS = ["Vial", "Order", "Couple", "Patient", "Declaration", "Signature", "Attachment"].map(name => require(`../models/${name}`));
const { recordOperationalEvent } = require("../services/operationalAuditService");
const { normalizeEmail } = require("../services/passwordResetService");

const INVALID_EMAIL = { success: false, message: "Enter a valid email address, or leave it empty", errorCode: "INVALID_EMAIL" };
const EMAIL_IN_USE = { success: false, message: "Another account already uses this email address. Each account needs its own email for password resets.", errorCode: "EMAIL_IN_USE" };
async function emailTaken(email, session, excludeUserId) {
  if (!email) return false;
  const filter = { email };
  if (excludeUserId) filter._id = { $ne: excludeUserId };
  return Boolean(await User.exists(filter).session(session));
}

async function lockNamedScopeRegistry(session) {
  const locked = await User.findOneAndUpdate(
    { role: "SUPER_ADMIN", active: true },
    { $inc: { scopeRegistryVersion: 1 } },
    { new: true, session, sort: { _id: 1 } }
  );
  if (!locked) {
    const error = new Error("No active Super Admin is available to serialize hospital scope assignment");
    error.code = "HOSPITAL_SCOPE_LOCK_UNAVAILABLE";
    throw error;
  }
}

async function namedHospitalScopeCollides(session, proposed, excludeUserId) {
  await lockNamedScopeRegistry(session);
  const filter = { role: "HOSPITAL_USER", hospitalId: proposed.hospitalId };
  if (excludeUserId) filter._id = { $ne: excludeUserId };
  const existing = await User.find(filter).select("hospitalId hospitalName centreId centreName").session(session).lean();
  return hasHospitalScopeNameCollision(existing, proposed);
}

// =====================================================
// GET ALL USERS
// Super Admin only
// =====================================================

router.get(
  "/",
  requireAuth,
  allowRoles("SUPER_ADMIN"),
  async (req, res) => {
    try {
      const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 100, 1), 500);
      const skip = Math.min(Math.max(Number.parseInt(req.query.skip, 10) || 0, 0), 100000);
      const filter = {};
      const [users, total] = await Promise.all([User.find(filter)
        .select("-passwordHash -activeSessionId")
        .sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit), User.countDocuments(filter)]);

      res.json({
        success: true,
        data: users,
        pagination: { skip, limit, total, hasMore: skip + users.length < total }
      });
    } catch (error) {
      console.error(error);

      res.status(500).json({
        success: false,
        message: "Failed to fetch users",
        errorCode: "USERS_FETCH_ERROR"
      });
    }
  }
);

router.get("/ceos", requireAuth, allowRoles("SUPER_ADMIN"), async (req, res) => {
  try {
    const ceos = await User.find({ role: "CHAIN_CEO", active: true })
      .select("name username chainId")
      .sort({ name: 1, username: 1 })
      .lean();
    return res.json({ success: true, data: ceos });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ success: false, message: "Failed to fetch active CEO accounts", errorCode: "CEOS_FETCH_ERROR" });
  }
});

router.post("/hospital-registration", requireAuth, allowRoles("SUPER_ADMIN"), async (req, res) => {
  const hospitalName = typeof req.body.hospitalName === "string" ? req.body.hospitalName.trim().replace(/\s+/g, " ") : "";
  const username = typeof req.body.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const linkedCeoId = typeof req.body.linkedCeoId === "string" ? req.body.linkedCeoId.trim() : "";
  const email = normalizeEmail(req.body.email);
  if (email === null) return res.status(400).json(INVALID_EMAIL);
  if (hospitalName.length < 2 || hospitalName.length > 160 || !username || !password) {
    return res.status(400).json({ success: false, message: "A hospital/centre name, username and password are required", errorCode: "HOSPITAL_REGISTRATION_REQUIRED" });
  }
  if (linkedCeoId && !mongoose.Types.ObjectId.isValid(linkedCeoId)) {
    return res.status(400).json({ success: false, message: "Choose a valid active CEO account or leave the hospital unlinked", errorCode: "INVALID_CEO_LINK" });
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/.test(username)) {
    return res.status(400).json({ success: false, message: "Username must be 3-64 letters, numbers, dots, underscores or hyphens, and start with a letter or number", errorCode: "INVALID_USERNAME" });
  }
  const weakHospitalPassword = passwordProblem(password, username);
  if (weakHospitalPassword) return res.status(400).json({ success: false, message: weakHospitalPassword, errorCode: "WEAK_PASSWORD" });
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await withTransaction(async session => {
      await lockNamedScopeRegistry(session);
      const registrations = await User.find({ role: "HOSPITAL_USER" }).select("hospitalName name").session(session).lean();
      const nameKey = scopeNameKey(hospitalName);
      if (registrations.some(item => scopeNameKey(item.hospitalName || item.name) === nameKey)) {
        const conflict = new Error("A hospital/centre account with this name is already registered");
        conflict.code = "HOSPITAL_REGISTRATION_EXISTS";
        throw conflict;
      }

      if (await User.exists({ username }).session(session)) {
        const conflict = new Error("Username already exists");
        conflict.code = "USERNAME_EXISTS";
        throw conflict;
      }
      if (linkedCeoId && !await User.exists({ _id: linkedCeoId, role: "CHAIN_CEO", active: true }).session(session)) {
        const conflict = new Error("The selected CEO account is inactive or unavailable");
        conflict.code = "INVALID_CEO_LINK";
        throw conflict;
      }
      if (await emailTaken(email, session)) {
        const conflict = new Error("Email in use");
        conflict.code = "EMAIL_IN_USE";
        throw conflict;
      }
      const hospitalId = username;
      const centreId = `CENTRE-${username}`;

      const [created] = await User.create([{
        username, passwordHash, name: hospitalName, role: "HOSPITAL_USER", email: email || undefined,
        hospitalId, hospitalName, centreId, centreName: hospitalName,
        linkedCeoId: linkedCeoId || null,
        active: true, activeSessionId: null, sessionVersion: 1
      }], { session });
      await recordOperationalEvent({
        actorId: String(req.user.id), role: req.user.role, event: "HOSPITAL_REGISTERED", entityId: String(created._id),
        metadata: { hospitalId, centreId, ceoLinked: Boolean(linkedCeoId) }, ip: req.ip, session
      });
      return created;
    });
    const safeUser = user.toObject();
    delete safeUser.passwordHash;
    delete safeUser.activeSessionId;
    delete safeUser.scopeRegistryVersion;
    return res.status(201).json({ success: true, message: "Hospital account registered", data: safeUser });
  } catch (error) {
    if (error?.code === "EMAIL_IN_USE") return res.status(409).json(EMAIL_IN_USE);
    if (error?.code === "HOSPITAL_REGISTRATION_EXISTS") {
      return res.status(409).json({ success: false, message: error.message, errorCode: error.code });
    }
    if (error?.code === "HOSPITAL_SCOPE_LOCK_UNAVAILABLE") {
      return res.status(503).json({ success: false, message: "Hospital registration is temporarily unavailable", errorCode: error.code });
    }
    if (error?.code === "USERNAME_EXISTS") {
      return res.status(409).json({ success: false, message: error.message, errorCode: error.code });
    }
    if (error?.code === "INVALID_CEO_LINK") {
      return res.status(400).json({ success: false, message: error.message, errorCode: error.code });
    }
    if (error?.code === 11000) {
      if (username) {
        return res.status(409).json({ success: false, message: "Username already exists", errorCode: "USERNAME_EXISTS" });
      }
      return res.status(409).json({ success: false, message: "A unique hospital account value could not be assigned; retry registration", errorCode: "HOSPITAL_REGISTRATION_CONFLICT" });
    }
    console.error(error);
    return res.status(500).json({ success: false, message: "Failed to register hospital account", errorCode: "HOSPITAL_REGISTRATION_ERROR" });
  }
});


// =====================================================
// CREATE USER
// Super Admin only
// =====================================================

router.post(
  "/",
  requireAuth,
  allowRoles("SUPER_ADMIN"),
  async (req, res) => {
    try {
      const {
        username,
        password,
        name,
        role,
        hospitalId,
        hospitalName,
        centreId,
        centreName,
        chainId,
        active
      } = req.body;

      if (active !== undefined && typeof active !== "boolean") {
        return res.status(400).json({ success: false, message: "active must be a boolean", errorCode: "INVALID_ACTIVE_STATUS" });
      }
      const email = normalizeEmail(req.body.email);
      if (email === null) return res.status(400).json(INVALID_EMAIL);

      let assignedHospitalId = hospitalId, assignedCentreId = centreId;
      if (role === "HOSPITAL_USER" && Boolean(hospitalName) !== Boolean(centreName)) {
        return res.status(400).json({ success: false, message: "Full hospital and centre names must be provided together", errorCode: "HOSPITAL_SCOPE_REQUIRED" });
      }
      if (role === "HOSPITAL_USER" && hospitalName && centreName) {
        assignedHospitalId = scopeId("HOSP", hospitalName);
        assignedCentreId = scopeId("CENTRE", centreName);
      }
      if (role === "HOSPITAL_USER" && (!assignedHospitalId || !assignedCentreId)) {
        return res.status(400).json({ success: false, message: "Hospital users must be assigned a hospital and centre", errorCode: "HOSPITAL_SCOPE_REQUIRED" });
      }

      if (!username || !password || !name || !role) {
        return res.status(400).json({
          success: false,
          message: "Username, password, name and role are required",
          errorCode: "REQUIRED_FIELDS"
        });
      }
      const weakPassword = passwordProblem(password, username);
      if (weakPassword) return res.status(400).json({ success: false, message: weakPassword, errorCode: "WEAK_PASSWORD" });

      const passwordHash = await bcrypt.hash(password, 12);
      const userId = new mongoose.Types.ObjectId();
      const user = await withTransaction(async session => {
        if (role === "HOSPITAL_USER" && hospitalName && centreName && await namedHospitalScopeCollides(session, {
          hospitalId: assignedHospitalId, centreId: assignedCentreId, hospitalName, centreName
        })) {
          const conflict = new Error("A different hospital or centre name already resolves to this scope ID");
          conflict.code = "HOSPITAL_SCOPE_ID_COLLISION";
          throw conflict;
        }
        const existingUser = await User.findOne({ username: username.trim() }).session(session);
        if (existingUser) {
          const conflict = new Error("Username already exists");
          conflict.code = "USERNAME_EXISTS";
          throw conflict;
        }
        if (await emailTaken(email, session)) {
          const conflict = new Error("Email in use");
          conflict.code = "EMAIL_IN_USE";
          throw conflict;
        }
        const [created] = await User.create([{
          _id: userId,
          username: username.trim(),
          passwordHash,
          name,
          email: email || undefined,
          role,
          hospitalId: assignedHospitalId || null,
          hospitalName: hospitalName || null,
          centreId: assignedCentreId || null,
          centreName: centreName || null,
          chainId: chainId || null,
          active: active !== false,
          activeSessionId: null,
          sessionVersion: 1
        }], { session });
        await recordOperationalEvent({
          actorId: String(req.user.id), role: req.user.role, event: "USER_CREATED", entityId: String(userId),
          metadata: {
            assignedRole: role,
            active: active !== false,
            ...(assignedHospitalId && /^[A-Za-z0-9_.:-]{1,160}$/.test(assignedHospitalId) ? { hospitalId: assignedHospitalId } : {}),
            ...(assignedCentreId && /^[A-Za-z0-9_.:-]{1,160}$/.test(assignedCentreId) ? { centreId: assignedCentreId } : {})
          },
          ip: req.ip, session
        });
        return created;
      });

      const safeUser = user.toObject();

      delete safeUser.passwordHash;
      delete safeUser.activeSessionId;
      delete safeUser.scopeRegistryVersion;

      res.status(201).json({
        success: true,
        message: "User created successfully",
        data: safeUser
      });

    } catch (error) {
      console.error(error);

      if (error?.code === "EMAIL_IN_USE") return res.status(409).json(EMAIL_IN_USE);
      if (error?.code === "USERNAME_EXISTS" || error?.code === 11000) {
        return res.status(409).json({ success: false, message: "Username already exists", errorCode: "USERNAME_EXISTS" });
      }
      if (error?.code === "HOSPITAL_SCOPE_ID_COLLISION") {
        return res.status(409).json({ success: false, message: error.message, errorCode: "HOSPITAL_SCOPE_ID_COLLISION" });
      }
      if (error?.code === "HOSPITAL_SCOPE_LOCK_UNAVAILABLE") {
        return res.status(503).json({ success: false, message: "Hospital scope assignment is temporarily unavailable", errorCode: "HOSPITAL_SCOPE_LOCK_UNAVAILABLE" });
      }

      res.status(500).json({
        success: false,
        message: "Failed to create user",
        errorCode: "USER_CREATE_ERROR"
      });
    }
  }
);


// =====================================================
// UPDATE USER
// Super Admin only
// =====================================================

router.put(
  "/:id",
  requireAuth,
  allowRoles("SUPER_ADMIN"),
  async (req, res) => {
    try {
      const {
        name,
        role,
        hospitalId,
        hospitalName,
        centreId,
        centreName,
        chainId,
        active,
        linkedCeoId
      } = req.body;
      if (active !== undefined && typeof active !== "boolean") {
        return res.status(400).json({ success: false, message: "active must be a boolean", errorCode: "INVALID_ACTIVE_STATUS" });
      }
      // linkedCeoId: a CEO account ID to link, "" or null to unlink, or undefined to leave unchanged.
      if (linkedCeoId !== undefined && linkedCeoId !== null && (typeof linkedCeoId !== "string" || (linkedCeoId.trim() && !mongoose.Types.ObjectId.isValid(linkedCeoId.trim())))) {
        return res.status(400).json({ success: false, message: "Choose a valid active CEO account or leave the hospital unlinked", errorCode: "INVALID_CEO_LINK" });
      }
      // email: an address to set, "" or null to remove it, or undefined to leave it unchanged.
      const email = req.body.email === undefined ? undefined : normalizeEmail(req.body.email);
      if (email === null) return res.status(400).json(INVALID_EMAIL);
      const requestedCeoId = linkedCeoId === undefined ? undefined : (typeof linkedCeoId === "string" ? linkedCeoId.trim() : "");
      const assignedHospitalId = hospitalName ? scopeId("HOSP", hospitalName) : hospitalId;
      const assignedCentreId = centreName ? scopeId("CENTRE", centreName) : centreId;
      const result = await withTransaction(async session => {
        const user = await User.findById(req.params.id).session(session);
        if (!user) return { error: { status: 404, message: "User not found", errorCode: "USER_NOT_FOUND" } };
        const previousRole = user.role;
        if ((role === "HOSPITAL_USER" || user.role === "HOSPITAL_USER") && Boolean(hospitalName) !== Boolean(centreName)) {
          return { error: { status: 400, message: "Full hospital and centre names must be provided together", errorCode: "HOSPITAL_SCOPE_REQUIRED" } };
        }

        const targetRole = role === undefined ? user.role : role;
        if (targetRole === "HOSPITAL_USER" && hospitalName && centreName && await namedHospitalScopeCollides(session, {
          hospitalId: assignedHospitalId || user.hospitalId,
          centreId: assignedCentreId || user.centreId,
          hospitalName, centreName
        }, user._id)) {
          return { error: { status: 409, message: "A different hospital or centre name already resolves to this scope ID", errorCode: "HOSPITAL_SCOPE_ID_COLLISION" } };
        }

        const scopeChanged = (role !== undefined && role !== user.role) ||
          (assignedHospitalId !== undefined && (assignedHospitalId || null) !== (user.hospitalId || null)) ||
          (assignedCentreId !== undefined && (assignedCentreId || null) !== (user.centreId || null));
        if ((role === "HOSPITAL_USER" || (role === undefined && user.role === "HOSPITAL_USER")) &&
            (!(assignedHospitalId !== undefined ? assignedHospitalId : user.hospitalId) || !(assignedCentreId !== undefined ? assignedCentreId : user.centreId))) {
          return { error: { status: 400, message: "Hospital users must be assigned a hospital and centre", errorCode: "HOSPITAL_SCOPE_REQUIRED" } };
        }

        if (requestedCeoId !== undefined) {
          if (targetRole !== "HOSPITAL_USER") {
            return { error: { status: 400, message: "Only hospital accounts can be linked to a CEO", errorCode: "INVALID_CEO_LINK" } };
          }
          if (requestedCeoId && !await User.exists({ _id: requestedCeoId, role: "CHAIN_CEO", active: true }).session(session)) {
            return { error: { status: 400, message: "The selected CEO account is inactive or unavailable", errorCode: "INVALID_CEO_LINK" } };
          }
        }
        const ceoLinkChanged = requestedCeoId !== undefined && (requestedCeoId || null) !== (user.linkedCeoId || null);
        if (ceoLinkChanged) user.linkedCeoId = requestedCeoId || null;

        if (email !== undefined && email !== (user.email || "")) {
          if (await emailTaken(email, session, user._id)) return { error: { status: 409, message: EMAIL_IN_USE.message, errorCode: EMAIL_IN_USE.errorCode } };
          user.email = email || undefined;
        }
        if (name !== undefined) user.name = name;
        if (role !== undefined) user.role = role;
        if (assignedHospitalId !== undefined) user.hospitalId = assignedHospitalId || null;
        if (hospitalName !== undefined) user.hospitalName = hospitalName || null;
        if (assignedCentreId !== undefined) user.centreId = assignedCentreId || null;
        if (centreName !== undefined) user.centreName = centreName || null;
        if (chainId !== undefined) user.chainId = chainId || null;

        if (active !== undefined) {
          user.active = active;
          if (active === false) {
            user.activeSessionId = null;
            user.sessionVersion = (user.sessionVersion || 1) + 1;
          }
        }
        if (scopeChanged) {
          user.activeSessionId = null;
          user.sessionVersion = (user.sessionVersion || 1) + 1;
        }

        await user.save({ session });
        const metadata = {};
        if (role !== undefined && role !== previousRole) metadata.roleChanged = role;
        if (active !== undefined) metadata.active = user.active;
        if (assignedHospitalId && /^[A-Za-z0-9_.:-]{1,160}$/.test(assignedHospitalId)) metadata.hospitalId = assignedHospitalId;
        if (assignedCentreId && /^[A-Za-z0-9_.:-]{1,160}$/.test(assignedCentreId)) metadata.centreId = assignedCentreId;
        if (ceoLinkChanged) metadata.ceoLinked = Boolean(user.linkedCeoId);
        await recordOperationalEvent({
          actorId: String(req.user.id), role: req.user.role, event: "USER_UPDATED", entityId: String(user._id),
          metadata, ip: req.ip, session
        });
        return { user };
      });
      if (result.error) return res.status(result.error.status).json({ success: false, message: result.error.message, errorCode: result.error.errorCode });
      const user = result.user;

      const safeUser = user.toObject();

      delete safeUser.passwordHash;
      delete safeUser.activeSessionId;
      delete safeUser.scopeRegistryVersion;

      res.json({
        success: true,
        message: "User updated successfully",
        data: safeUser
      });

    } catch (error) {
      console.error(error);

      if (error?.code === "HOSPITAL_SCOPE_LOCK_UNAVAILABLE") {
        return res.status(503).json({ success: false, message: "Hospital scope assignment is temporarily unavailable", errorCode: "HOSPITAL_SCOPE_LOCK_UNAVAILABLE" });
      }

      res.status(500).json({
        success: false,
        message: "Failed to update user",
        errorCode: "USER_UPDATE_ERROR"
      });
    }
  }
);


// =====================================================
// CHANGE PASSWORD
// Super Admin only
// =====================================================

router.put(
  "/:id/password",
  requireAuth,
  allowRoles("SUPER_ADMIN"),
  async (req, res) => {
    try {
      const { password } = req.body;

      if (!password) {
        return res.status(400).json({
          success: false,
          message: "Password is required",
          errorCode: "PASSWORD_REQUIRED"
        });
      }
      const target = await User.findById(req.params.id).select("username").lean().catch(() => null);
      const weakReset = passwordProblem(password, target?.username);
      if (weakReset) return res.status(400).json({ success: false, message: weakReset, errorCode: "WEAK_PASSWORD" });

      const passwordHash = await bcrypt.hash(password, 12);
      const updated = await withTransaction(async session => {
        const user = await User.findById(req.params.id).session(session);
        if (!user) return false;
        user.passwordHash = passwordHash;
        user.failedLoginAttempts = 0;
        user.lockedUntil = undefined;
        // A password set by a Super Admin cancels any emailed reset link.
        user.passwordResetTokenHash = undefined;
        user.passwordResetExpiresAt = undefined;
        user.passwordResetRequestedAt = undefined;
        user.activeSessionId = null;
        user.sessionVersion = (user.sessionVersion || 1) + 1;
        await user.save({ session });
        await recordOperationalEvent({
          actorId: String(req.user.id), role: req.user.role, event: "USER_PASSWORD_CHANGED", entityId: String(user._id), ip: req.ip, session
        });
        return true;
      });

      if (!updated) {
        return res.status(404).json({
          success: false,
          message: "User not found",
          errorCode: "USER_NOT_FOUND"
        });
      }

      res.json({
        success: true,
        message: "Password changed successfully"
      });

    } catch (error) {
      console.error(error);

      res.status(500).json({
        success: false,
        message: "Failed to change password",
        errorCode: "PASSWORD_CHANGE_ERROR"
      });
    }
  }
);


// =====================================================
// FORCE LOGOUT
// Super Admin only
// =====================================================

router.post(
  "/:id/force-logout",
  requireAuth,
  allowRoles("SUPER_ADMIN"),
  async (req, res) => {
    try {
      const updated = await withTransaction(async session => {
        const user = await User.findById(req.params.id).session(session);
        if (!user) return false;
        user.activeSessionId = null;
        user.sessionVersion = (user.sessionVersion || 1) + 1;
        await user.save({ session });
        await recordOperationalEvent({
          actorId: String(req.user.id), role: req.user.role, event: "USER_FORCE_LOGOUT", entityId: String(user._id), ip: req.ip, session
        });
        return true;
      });

      if (!updated) {
        return res.status(404).json({
          success: false,
          message: "User not found",
          errorCode: "USER_NOT_FOUND"
        });
      }

      res.json({
        success: true,
        message: "User session invalidated successfully"
      });

    } catch (error) {
      console.error(error);

      res.status(500).json({
        success: false,
        message: "Failed to force logout",
        errorCode: "FORCE_LOGOUT_ERROR"
      });
    }
  }
);

// Super Admin: unlock an account that was locked after 3 wrong passwords.
router.post("/:id/unlock", requireAuth, allowRoles("SUPER_ADMIN"), async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: "User not found", errorCode: "USER_NOT_FOUND" });
    const user = await User.findByIdAndUpdate(req.params.id, { $set: { failedLoginAttempts: 0 }, $unset: { lockedUntil: 1 } }, { new: true }).select("username").lean();
    if (!user) return res.status(404).json({ success: false, message: "User not found", errorCode: "USER_NOT_FOUND" });
    await AuditLog.create({ userId: String(req.user.id), role: req.user.role, action: "ACCOUNT_UNLOCKED", entity: "USER", entityId: String(user._id), summary: "Account unlocked by Super Admin", ip: req.ip });
    return res.json({ success: true, message: `${user.username} can sign in again` });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ success: false, message: "Failed to unlock the account", errorCode: "UNLOCK_ERROR" });
  }
});

// Audit entries that other people can cause on an account nobody has signed in to yet.
const NOT_ACCOUNT_USE = ["LOGIN_FAILED", "ACCOUNT_LOCKED", "PASSWORD_RESET_REQUESTED", "PASSWORD_RESET_COMPLETED"];

// Super Admin: delete an account that has never been used. A used account can only be deactivated,
// so donor, order, declaration and audit records always keep the person they belong to.
router.delete("/:id", requireAuth, allowRoles("SUPER_ADMIN"), async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) throw new RouteError(404, "User not found", "USER_NOT_FOUND");
    if (id === String(req.user.id)) throw new RouteError(409, "You cannot delete your own account", "CANNOT_DELETE_SELF");
    const deleted = await withTransaction(async session => {
      // Same lock as hospital registration, so a hospital scope cannot be assigned while this runs.
      await lockNamedScopeRegistry(session);
      const user = await User.findById(id).session(session).lean();
      if (!user) throw new RouteError(404, "User not found", "USER_NOT_FOUND");
      if (user.lastLoginAt || await AuditLog.exists({ userId: id, action: { $nin: NOT_ACCOUNT_USE } }).session(session)) {
        throw new RouteError(409, "This account has been used, so it cannot be deleted. Deactivate it instead.", "USER_HAS_ACTIVITY");
      }
      if (user.role === "CHAIN_CEO" && await User.exists({ linkedCeoId: id }).session(session)) {
        throw new RouteError(409, "Hospitals are linked to this CEO account. Unlink them first, or deactivate the account instead.", "CEO_HAS_HOSPITALS");
      }
      if (user.role === "HOSPITAL_USER" && user.hospitalId) {
        const scope = { hospitalId: user.hospitalId, centreId: user.centreId };
        // Another login for the same centre keeps its records reachable.
        if (!await User.exists({ ...scope, role: "HOSPITAL_USER", _id: { $ne: user._id } }).session(session)) {
          for (const Model of HOSPITAL_RECORD_MODELS) {
            if (await Model.exists(scope).session(session)) {
              throw new RouteError(409, "This hospital already has stock, orders or other records, and this is its only account. Deactivate it instead.", "HOSPITAL_HAS_RECORDS");
            }
          }
        }
      }
      await User.deleteOne({ _id: user._id }, { session });
      await AuditLog.create([{
        userId: String(req.user.id), role: req.user.role, action: "USER_DELETED", entity: "User", entityId: id,
        summary: `Unused account deleted: ${user.username}`, newValues: { deletedUsername: user.username, assignedRole: user.role }, ip: req.ip
      }], { session });
      return user;
    });
    return res.json({ success: true, message: `${deleted.username} was deleted` });
  } catch (error) {
    return sendRouteError(res, error, { message: "Failed to delete the user", errorCode: "USER_DELETE_ERROR" });
  }
});

module.exports = router;
