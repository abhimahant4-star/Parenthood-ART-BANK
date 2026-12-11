"use strict";

// Forgot password by email.
//  - Anyone can ask for a link by entering an email address. The answer is always the same,
//    so nobody can use this page to find out which addresses have accounts.
//  - The link carries a random secret; only its SHA-256 hash is stored on the account.
//    It works once, for RESET_LINK_MINUTES, and asking again replaces the earlier link.
//  - Using it sets the new password, clears any login lock and signs the account out everywhere.
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const mail = require("./mailService");
const { passwordProblem } = require("./passwordPolicy");
const { recordOperationalEvent } = require("./operationalAuditService");

const RESET_LINK_MINUTES = 30;
const RESEND_AFTER_MS = 60 * 1000;
const EMAIL_PATTERN = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/;

// Returns the cleaned address, "" for an empty value, or null when it is not an email address.
function normalizeEmail(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (!email) return "";
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : null;
}

const hashToken = token => crypto.createHash("sha256").update(token).digest("hex");

function portalOrigin() {
  const fallback = process.env.NODE_ENV === "production" ? "" : "http://localhost:3000";
  return String(process.env.CLIENT_ORIGIN || fallback).split(",").map(item => item.trim()).filter(Boolean)[0] || "";
}

function resetEmail(user, link) {
  const name = user.name || user.username;
  const text = [
    `Hello ${name},`,
    "",
    `Someone asked to reset the password of your Parenthood ART Bank account (login ID: ${user.username}).`,
    `To choose a new password, open this link within ${RESET_LINK_MINUTES} minutes:`,
    "",
    link,
    "",
    "The link works only once. If you did not ask for this, ignore this email; your password stays the same.",
    "",
    "Parenthood ART Bank"
  ].join("\n");
  const escape = value => String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[ch]);
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1f2937;max-width:520px">
<p>Hello ${escape(name)},</p>
<p>Someone asked to reset the password of your Parenthood ART Bank account (login ID: <b>${escape(user.username)}</b>).</p>
<p>To choose a new password, open this link within ${RESET_LINK_MINUTES} minutes:</p>
<p><a href="${escape(link)}" style="display:inline-block;background:#0b3b68;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Choose a new password</a></p>
<p style="font-size:13px;color:#6b7280">Or copy this address into your browser:<br>${escape(link)}</p>
<p style="font-size:13px;color:#6b7280">The link works only once. If you did not ask for this, ignore this email; your password stays the same.</p>
<p>Parenthood ART Bank</p></div>`;
  return { subject: "Reset your Parenthood ART Bank password", text, html };
}

// Sends a reset link to every active account that uses this address. Never reveals the result.
async function requestPasswordReset(email, ip) {
  const users = await User.find({ email, active: true }).select("+passwordResetRequestedAt username name email role");
  const origin = portalOrigin();
  for (const user of users) {
    // One email a minute per account, so the form cannot be used to flood someone's inbox.
    if (user.passwordResetRequestedAt && Date.now() - user.passwordResetRequestedAt.getTime() < RESEND_AFTER_MS) continue;
    const token = crypto.randomBytes(32).toString("base64url");
    const now = new Date();
    await User.updateOne({ _id: user._id }, { $set: {
      passwordResetTokenHash: hashToken(token),
      passwordResetExpiresAt: new Date(now.getTime() + RESET_LINK_MINUTES * 60 * 1000),
      passwordResetRequestedAt: now
    } });
    // The secret goes after "#", so browsers never send it to any server, log or other site.
    const message = resetEmail(user, `${origin}/reset-password#token=${token}`);
    await mail.sendMail({ to: user.email, ...message });
    await recordOperationalEvent({ actorId: String(user._id), role: user.role, event: "PASSWORD_RESET_REQUESTED", entityId: String(user._id), ip });
  }
}

// Returns { ok: true } or { status, message, errorCode }.
async function resetPassword(token, password, ip) {
  const invalid = { status: 400, message: "This reset link is not valid or has expired. Ask for a new one.", errorCode: "RESET_LINK_INVALID" };
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) return invalid;
  const tokenHash = hashToken(token);
  const user = await User.findOne({ passwordResetTokenHash: tokenHash, active: true }).select("+passwordResetTokenHash +passwordResetExpiresAt username role");
  if (!user || !user.passwordResetExpiresAt || user.passwordResetExpiresAt <= new Date()) return invalid;

  const weak = passwordProblem(password, user.username);
  if (weak) return { status: 400, message: weak, errorCode: "WEAK_PASSWORD" };

  const passwordHash = await bcrypt.hash(password, 12);
  // Matching on the hash makes the link single-use even if it is opened twice at the same moment.
  const result = await User.updateOne(
    { _id: user._id, active: true, passwordResetTokenHash: tokenHash, passwordResetExpiresAt: { $gt: new Date() } },
    {
      $set: { passwordHash, failedLoginAttempts: 0, activeSessionId: null },
      $inc: { sessionVersion: 1 },
      $unset: { lockedUntil: 1, passwordResetTokenHash: 1, passwordResetExpiresAt: 1, passwordResetRequestedAt: 1 }
    }
  );
  if (result.modifiedCount !== 1) return invalid;
  await recordOperationalEvent({ actorId: String(user._id), role: user.role, event: "PASSWORD_RESET_COMPLETED", entityId: String(user._id), ip });
  return { ok: true, username: user.username };
}

module.exports = { normalizeEmail, requestPasswordReset, resetPassword, hashToken, RESET_LINK_MINUTES };
