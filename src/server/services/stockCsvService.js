const { csvCell } = require("./csvService");

// Vial IDs are internal and never exported; a vial is its batch plus its number (1 or 2).
const vialNumber = vialId => { const match = String(vialId || "").match(/(\d+)$/); return match ? String(Number(match[1])) : ""; };

async function* stockCsvStream(vials, hospitalUser) {
  const headers = hospitalUser
    ? ["Vial", "Blood group", "Status", "Location"]
    : ["Batch ID", "Vial", "Donor ID", "Blood group", "Hospital", "Centre", "Status", "Location"];
  yield `\uFEFF${headers.map(csvCell).join(",")}\r\n`;
  for await (const vial of vials) {
    const row = hospitalUser
      ? [vialNumber(vial.vialId), vial.bloodGroup, vial.status, vial.currentLocation]
      : [vial.batchId, vialNumber(vial.vialId), vial.donorId, vial.bloodGroup, vial.hospitalId, vial.centreId, vial.status, vial.currentLocation];
    yield `${row.map(csvCell).join(",")}\r\n`;
  }
}

module.exports = { stockCsvStream };
