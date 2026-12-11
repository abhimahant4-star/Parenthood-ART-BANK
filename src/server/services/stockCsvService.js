const { csvCell } = require("./csvService");
const { displayBatchId } = require("./batchRules");

// Vial IDs are internal and never exported; a vial is its batch plus its number (1 or 2).
const vialNumber = vialId => { const match = String(vialId || "").match(/(\d+)$/); return match ? String(Number(match[1])) : ""; };
const stockType = value => (value === "KARYOTYPE_TESTED" ? "Karyotype tested" : value === "NORMAL_STOCK" ? "Normal stock" : "");
const statusText = value => String(value || "").replaceAll("_", " ").toLowerCase().replace(/^./, letter => letter.toUpperCase()).replace(/\bart\b/gi, "ART");
// "Used" means mapped to a couple case; everything else is still unused stock.
const usedText = status => (status === "MAPPED_USED" ? "Used" : "Unused");

// Stock snapshot: where each vial is and whether it is used. No donor or couple details.
async function* stockCsvStream(vials, hospitalUser) {
  const headers = hospitalUser
    ? ["Vial", "Blood group", "Stock type", "Used / unused", "Status", "Location"]
    : ["Batch ID", "Vial", "Blood group", "Stock type", "Used / unused", "Status", "Hospital", "Centre", "Location"];
  yield `﻿${headers.map(csvCell).join(",")}\r\n`;
  for await (const vial of vials) {
    const common = [vial.bloodGroup, stockType(vial.stockClassification), usedText(vial.status), statusText(vial.status)];
    const row = hospitalUser
      ? [vialNumber(vial.vialId), ...common, vial.currentLocation]
      : [displayBatchId(vial.batchId), vialNumber(vial.vialId), ...common, vial.hospitalId || "", vial.centreId || "", vial.currentLocation];
    yield `${row.map(csvCell).join(",")}\r\n`;
  }
}

module.exports = { stockCsvStream };
