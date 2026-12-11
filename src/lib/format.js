export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
export const DONOR_TRAIT_OPTIONS = {
  complexion: ["Fair", "Wheatish"],
  eyeColour: ["Black", "Brown"],
  hairColour: ["Black", "Brown"],
  build: ["Slim", "Moderate"]
};
export const HEIGHT_QUICK_PICKS = ["5.6 ft", "5.7 ft", "5.8 ft", "5.9 ft", "5.10 ft", "5.11 ft", "6.0 ft"];

export const ROLE_LABELS = {
  SUPER_ADMIN: "Super Admin",
  ART_BANK_ADMIN: "ART Bank Admin",
  ART_BANK_STAFF: "ART Bank Staff",
  HOSPITAL_USER: "Hospital / Centre User",
  CHAIN_CEO: "Hospital Chain CEO / Head"
};
export const roleLabel = role => ROLE_LABELS[role] || role;

export const canOperateBank = user => ["SUPER_ADMIN", "ART_BANK_ADMIN", "ART_BANK_STAFF"].includes(user?.role);
export const canReleaseBatch = user => ["SUPER_ADMIN", "ART_BANK_ADMIN"].includes(user?.role);

export const normalizeBloodGroup = value => String(value || "").trim().toUpperCase();
// Dates are shown as DD-MM-YYYY and date-times as DD-MM-YYYY, hh:mm am/pm everywhere on screen.
const pad2 = number => String(number).padStart(2, "0");
const validDate = value => { const date = value ? new Date(value) : null; return date && !Number.isNaN(date.getTime()) ? date : null; };
export const formatDate = (value, { utc = false } = {}) => {
  const date = validDate(value);
  if (!date) return "—";
  return utc
    ? `${pad2(date.getUTCDate())}-${pad2(date.getUTCMonth() + 1)}-${date.getUTCFullYear()}`
    : `${pad2(date.getDate())}-${pad2(date.getMonth() + 1)}-${date.getFullYear()}`;
};
export const formatDateTime = value => {
  const date = validDate(value);
  if (!date) return "—";
  const hours = date.getHours();
  return `${formatDate(date)}, ${pad2(hours % 12 || 12)}:${pad2(date.getMinutes())} ${hours < 12 ? "am" : "pm"}`;
};
// Calendar dates the server stores as midnight UTC (collection, quarantine, birth dates) read in UTC so they never shift a day.
export const localDate = value => formatDate(value, { utc: /T00:00:00(\.000)?Z$/.test(String(value || "")) });
export const localDateTime = value => formatDateTime(value);
export const todayIso = () => new Date().toISOString().slice(0, 10);

export function dobParts(dob) {
  if (!dob) return null;
  const text = dob instanceof Date ? dob.toISOString() : String(dob).trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  const check = new Date(parts[0], parts[1] - 1, parts[2]);
  if (check.getFullYear() !== parts[0] || check.getMonth() !== parts[1] - 1 || check.getDate() !== parts[2]) return null;
  return parts;
}

export function ageFromDob(dob) {
  const parts = dobParts(dob);
  if (!parts) return "";
  const [year, month, day] = parts;
  const now = new Date();
  let age = now.getFullYear() - year;
  if (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day)) age -= 1;
  return age >= 0 ? age : "";
}

export function displayDob(dob) {
  const parts = dobParts(dob);
  if (!parts) return "";
  const [year, month, day] = parts;
  return `${pad2(day)}-${pad2(month)}-${year}`;
}

export function subtractSixMonthsFromDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return "";
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, 1));
  date.setUTCMonth(date.getUTCMonth() - 6);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

export function addMonths(value, months) {
  const date = new Date(value);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, last));
  return date;
}

export function validUploadFile(file, imagesOnly = false) {
  if (!file) return false;
  const allowed = imagesOnly ? ["image/png", "image/jpeg"] : ["application/pdf", "image/png", "image/jpeg"];
  return allowed.includes(file.type) && file.size <= 10 * 1024 * 1024;
}

export const compactId = value => {
  const text = String(value || "");
  return text.length > 24 ? `${text.slice(0, 10)}…${text.slice(-6)}` : text || "—";
};

export const VIAL_STATUS_LABELS = {
  CREATED: "Created", QUARANTINED: "In quarantine", RELEASED: "Released", AVAILABLE_AT_ART_BANK: "Available at ART Bank",
  DISPATCHED: "Dispatched", UNUSED_AT_HOSPITAL: "Unused at hospital", RETURNED_BEFORE_MAPPING: "Returned",
  MAPPED_USED: "Mapped / used", BLOCKED: "Blocked", RECALLED: "Recalled", DISCARDED: "Discarded", EXPIRED: "Expired"
};
export const VIAL_STATUS_TONES = {
  CREATED: "gray", QUARANTINED: "yellow", RELEASED: "green", AVAILABLE_AT_ART_BANK: "green", DISPATCHED: "blue",
  UNUSED_AT_HOSPITAL: "yellow", RETURNED_BEFORE_MAPPING: "blue", MAPPED_USED: "green", BLOCKED: "red",
  RECALLED: "red", DISCARDED: "red", EXPIRED: "red"
};

// Batch IDs in the date format (M/15/26) are shown without their hidden same-day ending:
// M/15/26-2 is shown as M/15/26, like every other batch collected that day. Older IDs are unchanged.
export const displayBatchId = batchId => (/^[CDEFGHJKLMNP]\/\d{2}\/\d{2}-\d+$/.test(String(batchId || "")) ? String(batchId).replace(/-\d+$/, "") : batchId);

// Vial IDs are internal only and never shown. A vial is shown by its donor / batch and its
// number inside the batch (1 or 2), read from the end of the internal ID: ABP103-2 -> 2, ...-V01 -> 1.
export const vialNumber = vial => {
  const match = String(vial?.vialId ?? vial ?? "").match(/(\d+)$/);
  return match ? String(Number(match[1])) : "";
};
export const vialLabel = vial => {
  const number = vialNumber(vial);
  const owner = vial?.donorManualId || vial?.donorUhid || displayBatchId(vial?.batchId) || "";
  return [owner, number ? `Vial ${number}` : "Vial"].filter(Boolean).join(" · ");
};
export const vialCount = ids => {
  const count = Array.isArray(ids) ? ids.length : 0;
  return `${count} vial${count === 1 ? "" : "s"}`;
};
