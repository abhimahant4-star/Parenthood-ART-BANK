const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeImportRow, parseImportDate } = require("../services/donorImportService");

test("bulk import matches loose headers and tidies values", () => {
  const row = normalizeImportRow({
    "Donor ID": " AB/6283 ", "Aadhar No": "1234 5678 9012", DOB: "07-03-1995", Age: 31,
    "Marital Status": "married", "Blood Group": "o+ve", Height: "5'8", Complexion: "FAIR",
    "Eyes Color": "black", "Hair Color": "Brown", Build: "slim"
  });
  assert.equal(row.manualDonorId, "AB/6283");
  assert.equal(row.aadhaar, "123456789012");
  assert.equal(row.dob, "1995-03-07");
  assert.equal(row.maritalStatus, "MARRIED");
  assert.equal(row.bloodGroup, "O+");
  assert.equal(row.height, "5.8 ft");
  assert.equal(row.complexion, "Fair");
  assert.equal(row.eyeColour, "Black");
  assert.equal(row.hairColour, "Brown");
  assert.equal(row.build, "Slim");
  assert.equal(row.status, "Active");
});

test("bulk import reads blood group, marital and height variants", () => {
  assert.equal(normalizeImportRow({ "Blood Group": "AB NEG" }).bloodGroup, "AB-");
  assert.equal(normalizeImportRow({ "Blood Group": "B-" }).bloodGroup, "B-");
  assert.equal(normalizeImportRow({ Marital: "Single" }).maritalStatus, "UNMARRIED");
  assert.equal(normalizeImportRow({ Height: "5.10 ft" }).height, "5.10 ft");
  assert.equal(normalizeImportRow({ Height: "6" }).height, "6.0 ft");
  assert.equal(normalizeImportRow({ Status: "inactive" }).status, "Inactive");
});

test("bulk import dates accept Excel dates, serial days, dd-mm-yyyy and ISO", () => {
  assert.equal(parseImportDate("1995-03-07T00:00:00.000Z"), "1995-03-07");
  assert.equal(parseImportDate("7/3/1995"), "1995-03-07");
  assert.equal(parseImportDate(34765), "1995-03-07");
  assert.equal(parseImportDate(""), "");
});
