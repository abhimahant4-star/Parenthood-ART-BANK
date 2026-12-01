"use strict";

// Minimum password rules for every account the portal creates or resets.
// Returns a plain-language problem, or null when the password is acceptable.
const MIN_LENGTH = 10;
const MAX_LENGTH = 128; // bcrypt only uses the first 72 bytes; this also stops oversized input.
const COMMON = new Set(["password123", "password1234", "admin12345", "qwerty12345", "1234567890", "welcome123", "superadmin1", "parenthood1"]);

function passwordProblem(password, username = "") {
  if (typeof password !== "string" || !password) return "A password is required";
  if (password.length < MIN_LENGTH) return `Password must be at least ${MIN_LENGTH} characters`;
  if (password.length > MAX_LENGTH) return `Password must be ${MAX_LENGTH} characters or fewer`;
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Password must contain at least one letter and one number";
  const name = String(username || "").trim().toLowerCase();
  if (name.length >= 3 && password.toLowerCase().includes(name)) return "Password must not contain the username";
  if (COMMON.has(password.toLowerCase())) return "This password is too common; choose another";
  return null;
}

module.exports = { passwordProblem, MIN_LENGTH };
