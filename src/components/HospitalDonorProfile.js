"use client";

// Hospital: find a donor of its own stock by Donor ID / UHID and open their profile with all
// reports and affidavits the ART Bank shared, each downloadable. The server limits this to donors
// whose vials were sent to the hospital's own centre, and never sends name, Aadhaar or internal codes.
import { useEffect, useState } from "react";
import { Alert, IdTag, Icon, Modal } from "./ui";
import { apiRequest, downloadAttachment } from "@/lib/api";
import { formatDate } from "@/lib/format";

const titleCase = value => (value ? String(value).replace(/\b\w/g, letter => letter.toUpperCase()) : "—");

export function HospitalDonorProfileModal({ donorKey, onClose }) {
  const [state, setState] = useState({ loading: true, error: "", donor: null, documents: [] });
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    apiRequest(`/attachments/hospital-donor?${new URLSearchParams({ donor: donorKey })}`)
      .then(result => { if (active) setState({ loading: false, error: "", donor: result.data.donor, documents: result.data.documents || [] }); })
      .catch(error => { if (active) setState({ loading: false, error: error.message, donor: null, documents: [] }); });
    return () => { active = false; };
  }, [donorKey]);

  const { donor, documents } = state;
  const details = donor ? [
    ["Donor ID", donor.manualDonorId || "—"], ["UHID", donor.uhid || "—"], ["Blood group", donor.bloodGroup || "—"],
    ["Height", donor.height || "—"], ["Complexion", titleCase(donor.complexion)], ["Eye colour", titleCase(donor.eyeColour)],
    ["Hair colour", titleCase(donor.hairColour)], ["Build", titleCase(donor.build)],
    ["Vials at your centre", `${donor.vials.total} (${donor.vials.unused} unused, ${donor.vials.mapped} mapped)`]
  ] : [];
  const files = documents.flatMap(item => (item.files || []).map(file => ({ item, file })));

  return (
    <Modal title={`Donor ${donorKey}`} onClose={onClose} footer={<button className="btn btn-light" type="button" onClick={onClose}>Close</button>}>
      <Alert message={state.error || message} />
      {state.loading && <p className="text-secondary small">Loading donor…</p>}
      {donor && (
        <>
          <div className="row g-3 mb-4">
            {details.map(([label, value]) => <div className="col-sm-6 col-lg-4" key={label}><div className="detail-label">{label}</div><div className="detail-value">{value}</div></div>)}
          </div>
          <h6 className="mb-2"><Icon name="paperclip" className="me-1" />Reports and documents <span className="text-secondary fw-normal">({files.length})</span></h6>
          {files.length ? (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead><tr><th>Document</th><th>File</th><th>Shared on</th><th /></tr></thead>
                <tbody>
                  {files.map(({ item, file }) => (
                    <tr key={file.fileId}>
                      <td className="fw-semibold">{file.label || item.label}</td>
                      <td className="small text-secondary text-break">{file.originalName}</td>
                      <td className="small">{formatDate(item.submittedAt || item.createdAt)}</td>
                      <td className="text-end">
                        <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => { setMessage(""); downloadAttachment(item.attachmentId, file.fileId, file.originalName).catch(error => setMessage(error.message)); }}>
                          <Icon name="download" className="me-1" />Download
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="small text-secondary mb-0">The ART Bank has not shared any reports for this donor yet.</p>}
        </>
      )}
    </Modal>
  );
}

// Search box + results list for the hospital's Documents page.
export function HospitalDonorFinder() {
  const [search, setSearch] = useState("");
  const [state, setState] = useState({ loading: false, error: "", donors: null });
  const [open, setOpen] = useState("");

  useEffect(() => {
    const typed = search.trim();
    if (!typed) { setState({ loading: false, error: "", donors: null }); return undefined; }
    setState(current => ({ ...current, loading: true }));
    const timer = setTimeout(() => {
      apiRequest(`/attachments/hospital-donors?${new URLSearchParams({ q: typed })}`)
        .then(result => setState({ loading: false, error: "", donors: result.data || [] }))
        .catch(error => setState({ loading: false, error: error.message, donors: [] }));
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  return (
    <div className="section-card mb-4">
      <div className="card-head flex-wrap gap-2">
        <strong><Icon name="person-vcard" className="me-1" />Find a donor&apos;s reports</strong>
        <span className="small text-secondary">Donors whose vials were sent to your centre</span>
      </div>
      <div className="p-3 pt-0">
        <label className="inventory-search mb-2" style={{ maxWidth: 460 }}>
          <Icon name="search" />
          <input type="search" className="form-control" aria-label="Search donor by Donor ID or UHID" placeholder="Type the Donor ID or UHID, e.g. B-ve/0000 or 6V4B7" value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <Alert message={state.error} />
        {state.loading && <div className="small text-secondary">Searching…</div>}
        {!state.loading && state.donors && !state.donors.length && <div className="small text-secondary">No donor in your stock matches &quot;{search.trim()}&quot;.</div>}
        {!state.loading && state.donors?.length > 0 && (
          <div className="d-grid gap-2">
            {state.donors.map(donor => (
              <button key={donor.key} type="button" className="map-vial-option justify-content-between flex-wrap" onClick={() => setOpen(donor.key)}>
                <span className="d-flex flex-wrap align-items-center gap-2">
                  <span className="nl-donor-id"><Icon name="lock-fill" />{donor.manualDonorId || "—"}</span>
                  {donor.uhid && <IdTag value={donor.uhid} icon="fingerprint" tone="slate" />}
                  <span className="nl-pill nl-pill-blood">{donor.bloodGroup || "—"}</span>
                  <span className="small text-secondary">{donor.vials.total} vial{donor.vials.total === 1 ? "" : "s"} · {donor.documentFiles} report{donor.documentFiles === 1 ? "" : "s"}</span>
                </span>
                <span className="small fw-semibold">Open profile <Icon name="chevron-right" /></span>
              </button>
            ))}
          </div>
        )}
      </div>
      {open && <HospitalDonorProfileModal donorKey={open} onClose={() => setOpen("")} />}
    </div>
  );
}
