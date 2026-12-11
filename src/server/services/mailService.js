"use strict";

// Outgoing email (password-reset links). Configured with environment variables:
//   SMTP_HOST   smtp.gmail.com (Gmail) or smtp.hostinger.com (Hostinger mailbox)
//   SMTP_PORT   465 (SSL, default) or 587 (STARTTLS)
//   SMTP_USER   the sending address, e.g. yourname@gmail.com
//   SMTP_PASS   for Gmail: a 16-letter App Password (not the normal Gmail password)
//   MAIL_FROM   optional display sender, e.g. "Parenthood ART Bank <yourname@gmail.com>"
// When these are missing, email is switched off and callers must say so instead of pretending to send.
const nodemailer = require("nodemailer");

let cachedTransport = null;
let cachedKey = "";

function mailSettings() {
  const host = String(process.env.SMTP_HOST || "").trim();
  const user = String(process.env.SMTP_USER || "").trim();
  // Google shows App Passwords in groups of four ("abcd efgh ijkl mnop"); spaces are not part of it.
  const rawPass = String(process.env.SMTP_PASS || "");
  const pass = /gmail\.com$/i.test(host) ? rawPass.replace(/\s+/g, "") : rawPass;
  const port = Number.parseInt(process.env.SMTP_PORT, 10) || 465;
  const from = String(process.env.MAIL_FROM || "").trim() || (user ? `Parenthood ART Bank <${user}>` : "");
  return { host, user, pass, port, from };
}

function isMailConfigured() {
  const { host, user, pass, from } = mailSettings();
  return Boolean(host && user && pass && from);
}

function transport() {
  const settings = mailSettings();
  const key = `${settings.host}|${settings.port}|${settings.user}|${settings.pass}`;
  if (!cachedTransport || cachedKey !== key) {
    cachedTransport = nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      secure: settings.port === 465,
      requireTLS: settings.port !== 465,
      auth: { user: settings.user, pass: settings.pass },
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000
    });
    cachedKey = key;
  }
  return cachedTransport;
}

async function sendMail({ to, subject, text, html }) {
  if (!isMailConfigured()) throw Object.assign(new Error("Email is not configured"), { code: "MAIL_NOT_CONFIGURED" });
  return transport().sendMail({ from: mailSettings().from, to, subject, text, html });
}

// Checks the login with the mail server without sending anything (used by `npm run mail:check`).
async function verifyMail() {
  if (!isMailConfigured()) throw Object.assign(new Error("Email is not configured"), { code: "MAIL_NOT_CONFIGURED" });
  return transport().verify();
}

module.exports = { isMailConfigured, sendMail, verifyMail };
