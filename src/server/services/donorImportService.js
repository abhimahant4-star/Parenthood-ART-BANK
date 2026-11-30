// Turns one spreadsheet row ({ header: cell }) into the fields donor registration expects.
// Headers match loosely ("Aadhar No", "AADHAAR", "aadhaar_number"), values are tidied (O+ve -> O+, 5'8 -> 5.8 ft).
const IMPORT_HEADERS = {
  manualDonorId: ["manualdonorid", "donorid", "manualid", "donorno", "donornumber"],
  aadhaar: ["aadhaar", "aadhar", "aadhaarno", "aadharno", "aadhaarnumber", "aadharnumber"],
  dob: ["dob", "dateofbirth", "birthdate"],
  maritalStatus: ["maritalstatus", "marital"],
  bloodGroup: ["bloodgroup", "bloodgp", "blood"],
  height: ["height"],
  complexion: ["complexion", "skintone", "skin"],
  eyeColour: ["eyecolour", "eyecolor", "eyescolour", "eyescolor", "eyes", "eye"],
  hairColour: ["haircolour", "haircolor", "hair"],
  build: ["build", "bodybuild"],
  status: ["status", "donorstatus"],
  name: ["name", "donorname", "fullname"],
  unitNumber: ["unitnumber", "unitno"]
};
const headerKey = header => String(header || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const titleCase = value => String(value || "").trim().toLowerCase().replace(/^./, letter => letter.toUpperCase());
const MAX_IMPORT_ROWS = 500;

function parseImportDate(value) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value === "number" && value > 59 && value < 80000) return new Date(Math.round((value - 25569) * 86400000)).toISOString().slice(0, 10); // Excel serial day
  const text = String(value).trim();
  const dayFirst = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/); // dd-mm-yyyy (Indian format)
  if (dayFirst) return `${dayFirst[3]}-${dayFirst[2].padStart(2, "0")}-${dayFirst[1].padStart(2, "0")}`;
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  return text;
}

function normalizeImportRow(raw) {
  const row = {};
  for (const [header, value] of Object.entries(raw || {})) {
    const key = headerKey(header);
    const field = Object.keys(IMPORT_HEADERS).find(name => IMPORT_HEADERS[name].includes(key));
    if (field && row[field] === undefined) row[field] = value;
  }
  const text = value => (value === undefined || value === null ? "" : String(value).trim());
  const marital = text(row.maritalStatus).toLowerCase();
  const blood = text(row.bloodGroup).toUpperCase().replace(/\s+/g, "").match(/^(AB|A|B|O)(\+|-|\+VE|-VE|POS|NEG|POSITIVE|NEGATIVE)$/);
  const heightText = text(row.height).replace(/['’]\s*/, ".").replace(/["”]|\s*(ft|feet)$/i, "").trim();
  const status = titleCase(row.status);
  return {
    manualDonorId: text(row.manualDonorId),
    aadhaar: text(row.aadhaar).replace(/\D/g, ""),
    dob: parseImportDate(row.dob),
    maritalStatus: ["married", "m"].includes(marital) ? "MARRIED" : ["unmarried", "single", "u", "s"].includes(marital) ? "UNMARRIED" : text(row.maritalStatus).toUpperCase(),
    bloodGroup: blood ? `${blood[1]}${/^(\+|\+VE|POS|POSITIVE)$/.test(blood[2]) ? "+" : "-"}` : text(row.bloodGroup),
    height: heightText ? (/^\d+\.\d{1,2}$|^\d+$/.test(heightText) ? `${heightText.includes(".") ? heightText : `${heightText}.0`} ft` : text(row.height)) : "",
    complexion: row.complexion ? titleCase(row.complexion) : "",
    eyeColour: row.eyeColour ? titleCase(row.eyeColour) : "",
    hairColour: row.hairColour ? titleCase(row.hairColour) : "",
    build: row.build ? titleCase(row.build) : "",
    status: status || "Active",
    name: text(row.name),
    unitNumber: text(row.unitNumber)
  };
}

module.exports = { IMPORT_HEADERS, MAX_IMPORT_ROWS, parseImportDate, normalizeImportRow };
