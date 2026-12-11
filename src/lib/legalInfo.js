// Organisation details shown in the Privacy Policy (/privacy-policy).
// Replace every value in [square brackets] with the real details before publishing.
// Any value still in square brackets is shown highlighted on the page as a blank to fill.
export const LEGAL_INFO = {
  organisation: "[Registered legal name of the ART Bank]",
  registrationNumber: "[ART Bank registration number under the ART (Regulation) Act, 2021]",
  address: "[Full registered postal address]",
  contactEmail: "[Contact email, e.g. info@parenthoodartbank.com]",
  grievanceOfficer: "[Name and designation of the Grievance Officer]",
  grievanceEmail: "[Grievance Officer email]",
  grievancePhone: "[Grievance Officer phone number]",
  lastUpdated: "11 December 2026"
};

export const isBlank = value => /^\[.*\]$/.test(String(value || "").trim());
