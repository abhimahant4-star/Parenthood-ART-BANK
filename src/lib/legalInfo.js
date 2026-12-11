// Organisation details shown in the Privacy Policy (/privacy-policy).
// The name and ART registration number come from artBankDetails.json (also printed on declarations);
// the address is the one on the letterhead.
// Any value written in [square brackets] is shown highlighted on the page as a blank to fill.
import ART_BANK from "@/lib/artBankDetails.json";

export const LEGAL_INFO = {
  organisation: "Parenthood ART Bank",
  registrationNumber: ART_BANK.registrationNumber,
  address: "Plot No. 1430 (Basement), Sector 82, JLPL Industrial Area, S.A.S. Nagar (Mohali), Punjab – 140306",
  contactEmail: "parenthoodartbank@gmail.com",
  grievanceOfficer: "Rambharat, Director",
  grievanceEmail: "parenthoodartbank@gmail.com",
  grievancePhone: "+91 62833 83967",
  lastUpdated: "11 December 2026"
};

export const isBlank = value => /^\[.*\]$/.test(String(value || "").trim());
