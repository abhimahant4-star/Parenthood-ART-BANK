"use client";

// Super Admin: register many donors from an Excel (.xlsx) or CSV file. Rows are checked first
// (nothing saved), then imported. Aadhaar scans are uploaded afterwards from the donor list.
import { useState } from "react";
import { Alert, Icon, Modal } from "./ui";
import { apiRequest } from "@/lib/api";

const TEMPLATE_HEADERS = ["Donor ID", "Aadhaar No", "DOB", "Age", "Marital Status", "Blood Group", "Height", "Complexion", "Eye Color", "Hair Color", "Build", "Status"];
const TEMPLATE_SAMPLE = ["AB/1001", "123412341234", "15-08-1996", "30", "Unmarried", "O+", "5.8", "Fair", "Black", "Black", "Moderate", "Active"];
const MAX_ROWS = 500;

function downloadTemplate() {
  const csv = [TEMPLATE_HEADERS, TEMPLATE_SAMPLE].map(row => row.map(cell => `"${cell}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: "donor-import-template.csv" });
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// Small CSV reader: quoted cells, commas and new lines inside quotes.
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === "\"" && text[index + 1] === "\"") { cell += "\""; index += 1; }
      else if (char === "\"") quoted = false;
      else cell += char;
    } else if (char === "\"") quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function readRows(file) {
  let table;
  if (/\.csv$/i.test(file.name)) {
    table = parseCsv((await file.text()).replace(/^﻿/, ""));
  } else if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import("read-excel-file/browser");
    table = await readSheet(file);
  } else {
    throw new Error("Choose an Excel (.xlsx) or CSV file. Old .xls files: open in Excel and Save As .xlsx.");
  }
  const [headers = [], ...body] = table;
  const names = headers.map(header => String(header ?? "").trim());
  return body
    .filter(cells => cells.some(cell => cell !== null && cell !== undefined && String(cell).trim() !== ""))
    .map(cells => Object.fromEntries(names.map((name, index) => {
      const value = cells[index];
      return [name, value instanceof Date ? value.toISOString() : value ?? ""];
    }).filter(([name]) => name)));
}

export function BulkDonorImportModal({ onClose, onImported }) {
  const [rows, setRows] = useState(null);
  const [fileName, setFileName] = useState("");
  const [check, setCheck] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const chooseFile = async event => {
    const file = event.target.files?.[0];
    setRows(null); setCheck(null); setDone(null); setError("");
    if (!file) return;
    setFileName(file.name);
    setBusy("Reading file…");
    try {
      const read = await readRows(file);
      if (!read.length) throw new Error("No donor rows found under the header row.");
      if (read.length > MAX_ROWS) throw new Error(`The file has ${read.length} rows. Import at most ${MAX_ROWS} donors at a time.`);
      setRows(read);
      setBusy("Checking rows…");
      setCheck((await apiRequest("/donors/bulk-import", { method: "POST", body: { rows: read, dryRun: true } })).data);
    } catch (readError) {
      setError(readError.message);
    } finally {
      setBusy("");
    }
  };

  const runImport = async () => {
    if (!rows || busy) return;
    setBusy("Importing donors…");
    setError("");
    try {
      const result = (await apiRequest("/donors/bulk-import", { method: "POST", body: { rows } })).data;
      setDone(result);
      if (result.ok) onImported();
    } catch (importError) {
      setError(importError.message);
    } finally {
      setBusy("");
    }
  };

  const shown = done || check;
  const readyCount = check?.ok || 0;
  return (
    <Modal title="Bulk import donors" onClose={onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={onClose}>{done ? "Close" : "Cancel"}</button>
      {!done && <button className="btn btn-primary" type="button" disabled={!readyCount || Boolean(busy)} onClick={runImport}>{busy === "Importing donors…" ? busy : `Import ${readyCount} donor${readyCount === 1 ? "" : "s"}`}</button>}
    </>}>
      <Alert message={error} />
      <ol className="small text-secondary ps-3">
        <li>Download the template, or use your own sheet with these column headings: {TEMPLATE_HEADERS.join(", ")}. Name is optional.</li>
        <li>DOB as dd-mm-yyyy (or an Excel date). Age is worked out from DOB. Donors must be 21–55.</li>
        <li>Choose the file. Rows are checked first and nothing is saved until you press Import.</li>
        <li>Afterwards, search a donor in the list and use <strong>Upload</strong> in the Aadhaar PDF column to add the Aadhaar card.</li>
      </ol>
      <div className="d-flex flex-wrap gap-2 align-items-center mb-3">
        <button className="btn btn-outline-primary" type="button" onClick={downloadTemplate}><Icon name="download" className="me-1" />Download template</button>
        <label className="btn btn-primary mb-0">
          <Icon name="file-earmark-spreadsheet" className="me-1" />Choose Excel / CSV file
          <input type="file" className="d-none" accept=".xlsx,.csv" disabled={Boolean(busy)} onChange={chooseFile} />
        </label>
        {fileName && <span className="small text-secondary">{fileName}{rows ? ` · ${rows.length} rows` : ""}</span>}
      </div>
      {busy && <div className="small text-secondary mb-2" aria-live="polite">{busy}</div>}
      {shown && (
        <>
          <div className={`alert ${shown.failed ? "alert-warning" : "alert-success"} py-2 small`}>
            {done
              ? `${done.ok} donor${done.ok === 1 ? "" : "s"} imported${done.failed ? `, ${done.failed} row${done.failed === 1 ? "" : "s"} skipped` : ""}.`
              : `${check.ok} row${check.ok === 1 ? "" : "s"} ready to import${check.failed ? `, ${check.failed} with problems (these will be skipped; fix them and import again)` : ""}.`}
          </div>
          <div className="table-responsive" style={{ maxHeight: 320 }}>
            <table className="table table-sm align-middle small mb-0">
              <thead><tr><th>Row</th><th>Donor ID</th><th>UHID</th><th>Result</th></tr></thead>
              <tbody>
                {shown.results.map(item => (
                  <tr key={item.row}>
                    <td>{item.row}</td>
                    <td className="nl-mono">{item.manualDonorId || "—"}</td>
                    <td className="nl-mono">{item.uhid || "—"}</td>
                    <td className={item.ok ? "text-success" : "text-danger"}><Icon name={item.ok ? "check-circle" : "x-circle"} className="me-1" />{item.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
