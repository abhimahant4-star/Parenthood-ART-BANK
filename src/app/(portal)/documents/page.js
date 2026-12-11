"use client";

import { useEffect, useRef, useState } from "react";
import { AttachmentSlots, addSlot, newSlots } from "@/components/AttachmentSlots";
import { HospitalDonorFinder } from "@/components/HospitalDonorProfile";
import { useSession } from "@/components/SessionProvider";
import { Alert, Badge, DataTable, Field, Icon, IdTag, LoadMore, Modal, PageTitle, useLoader, usePagedList } from "@/components/ui";
import { apiRequest, downloadAttachment } from "@/lib/api";
import { canOperateBank, displayBatchId, validUploadFile } from "@/lib/format";

const DEFAULT_DOCUMENT_TYPES = ["Aadhar Card", "Blood Reports", "Declaration & Affidavits"];

async function uploadPackage(metadata, chosen) {
  const formData = new FormData();
  formData.append("metadata", JSON.stringify({ ...metadata, fileLabels: chosen.map(slot => slot.label.trim()) }));
  chosen.forEach(slot => formData.append("files", slot.file));
  await apiRequest("/attachments", { method: "POST", formData });
}

const chosenHasAadhaar = slots => slots.some(slot => slot.file && /a{1,2}dh?a{1,2}r/i.test(slot.label || ""));

function checkSlots(slots) {
  const chosen = slots.filter(slot => slot.file);
  if (!chosen.length) throw new Error("Add at least one PDF, JPG or PNG file.");
  if (chosen.some(slot => !validUploadFile(slot.file))) throw new Error("Attachments must be PDF, JPG or PNG and no larger than 10 MB each.");
  return chosen;
}

function NewPackageModal({ hospitals, onClose, onSaved }) {
  const [form, setForm] = useState({ hospitalId: hospitals[0].hospitalId, centreId: hospitals[0].centres?.[0]?.centreId || "", relatedId: "", label: "" });
  const [slots, setSlots] = useState(newSlots());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const selected = hospitals.find(item => item.hospitalId === form.hospitalId);

  const chooseHospital = value => {
    const hospital = hospitals.find(item => item.hospitalId === value);
    setForm(current => ({ ...current, centreId: hospital?.centres?.[0]?.centreId || "" }));
    return value;
  };
  const submit = async event => {
    event.preventDefault();
    if (saving) return;
    setError("");
    setSaving(true);
    try {
      await uploadPackage({ hospitalId: form.hospitalId, centreId: form.centreId, relatedId: form.relatedId.trim(), category: "BANK_DOCUMENT", label: form.label.trim() }, checkSlots(slots));
      onSaved();
    } catch (saveError) { setError(saveError.message); setSaving(false); }
  };

  const fieldProps = { form, setForm };
  return (
    <Modal title="New attachment package" onClose={onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" form="attachmentForm" disabled={saving}>{saving ? "Saving…" : "Upload package"}</button>
    </>}>
      <Alert message={error} />
      <form id="attachmentForm" onSubmit={submit}>
        <div className="row g-3 mb-3">
          <Field {...fieldProps} label="Hospital" name="hospitalId" required onValue={chooseHospital} choices={hospitals.map(item => ({ value: item.hospitalId, label: item.hospitalName || item.name }))} />
          <Field {...fieldProps} label="Centre" name="centreId" required choices={(selected?.centres || []).map(item => ({ value: item.centreId, label: item.centreName || item.name }))} />
          <Field {...fieldProps} label="Related vial / case ID (optional)" name="relatedId" />
          <Field {...fieldProps} label="Package label" name="label" required />
        </div>
        <div className="d-flex justify-content-between align-items-center mb-2">
          <strong>Private attachments</strong>
          <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => addSlot(slots, setSlots, setError)}>Add file slot</button>
        </div>
        <AttachmentSlots slots={slots} setSlots={setSlots} />
        <p className="small text-secondary">Uploads are saved outside the public web directory. Hospital users can access only their own submitted packages.</p>
      </form>
    </Modal>
  );
}

function DonorDocumentsModal({ onClose, onSaved }) {
  const [search, setSearch] = useState("");
  const [donors, setDonors] = useState(null);
  const [donorHint, setDonorHint] = useState("Search for a donor first");
  const [donorId, setDonorId] = useState("");
  const [slots, setSlots] = useState(newSlots());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [types, setTypes] = useState(DEFAULT_DOCUMENT_TYPES);
  const [share, setShare] = useState(false);
  const version = useRef(0);

  useEffect(() => {
    apiRequest("/attachments/document-types")
      .then(result => setTypes([...(result.data?.defaults || DEFAULT_DOCUMENT_TYPES), ...(result.data?.custom || [])]))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const query = search.trim();
    const current = ++version.current;
    setDonorId("");
    setDonors(null);
    if (!query) { setDonorHint("Search for a donor first"); return undefined; }
    if (query.length < 2) { setDonorHint("Type at least 2 characters"); return undefined; }
    setDonorHint("Searching donors…");
    const timer = setTimeout(async () => {
      try {
        const records = (await apiRequest(`/donors?q=${encodeURIComponent(query)}&limit=100`)).data || [];
        if (current !== version.current) return;
        setDonors(records);
        setDonorHint(records.length ? "Select donor" : "No matching donors");
      } catch (searchError) {
        if (current === version.current) { setDonorHint("Could not load donors"); setError(searchError.message); }
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  const submit = async event => {
    event.preventDefault();
    if (saving) return;
    setError("");
    setSaving(true);
    try {
      const chosen = checkSlots(slots);
      if (chosen.some(slot => !slot.label.trim())) throw new Error("Choose a document type for each file, or create a new one.");
      // The package is named from the chosen document types and the donor, e.g. "Blood Reports, Aadhar Card · B-ve/0000".
      const donor = (donors || []).find(item => item.donorId === donorId);
      const types = [...new Set(chosen.map(slot => slot.label.trim()))].join(", ");
      const label = [types, donor?.manualDonorId || donor?.uhid].filter(Boolean).join(" · ").slice(0, 160);
      await uploadPackage({ hospitalId: "ART_BANK", centreId: "ART_BANK", relatedId: donorId, category: "DONOR_DOCUMENT", label, share }, chosen);
      onSaved();
    } catch (saveError) { setError(saveError.message); setSaving(false); }
  };

  return (
    <Modal title="Upload donor documents" onClose={onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" form="attachmentForm" disabled={saving}>{saving ? "Saving…" : "Upload documents"}</button>
    </>}>
      <Alert message={error} />
      <form id="attachmentForm" className="row g-3" onSubmit={submit}>
        <div className="col-12">
          <label className="form-label" htmlFor="docDonorSearch">Search donor by number, UHID, or name</label>
          <input id="docDonorSearch" className="form-control" type="search" autoComplete="off" placeholder="Type at least 2 characters" required value={search} onChange={event => setSearch(event.target.value)} />
          <select className="form-select mt-2" aria-label="Donor" required value={donorId} onChange={event => setDonorId(event.target.value)}>
            <option value="">{donorHint}</option>
            {(donors || []).map(donor => <option key={donor.donorId} value={donor.donorId}>{[donor.manualDonorId || donor.uhid || donor.donorId, donor.manualDonorId && donor.uhid, donor.name].filter(Boolean).join(" · ")}</option>)}
          </select>
        </div>
        <div className="col-12">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <strong>Donor documents</strong>
            <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => addSlot(slots, setSlots, setError)}>Add file</button>
          </div>
          <AttachmentSlots slots={slots} setSlots={setSlots} labelTitle="Document type" typeOptions={types} />
        </div>
        <div className="col-12">
          <div className="form-check">
            <input id="docShare" className="form-check-input" type="checkbox" checked={share} onChange={event => setShare(event.target.checked)} />
            <label className="form-check-label" htmlFor="docShare">Share with hospitals now <span className="text-secondary">(hospitals holding this donor&apos;s vials can view and download)</span></label>
          </div>
          {share && chosenHasAadhaar(slots) && <div className="alert alert-warning small py-2 mt-2 mb-0"><Icon name="exclamation-triangle" className="me-1" />An Aadhaar card is in this upload. Hospitals will be able to see it.</div>}
        </div>
        <p className="small text-secondary mb-0">Files are privately stored and linked to the donor ID. If not shared now, they stay with the ART Bank until you press <strong>Submit to hospitals</strong> in the list. A hospital sees shared files only when that donor&apos;s vial has been sent to its centre.</p>
      </form>
    </Modal>
  );
}

// Whose document is this? Donor files show the donor's Donor ID and UHID; couple ID files the case;
// other packages their hospital and centre.
function LinkedTo({ item }) {
  if (["DONOR_DOCUMENT", "DONOR_AADHAAR"].includes(item.category)) {
    return (
      <div className="document-linked">
        <span className="document-linked-kind">{item.category === "DONOR_AADHAAR" ? "Donor · Aadhaar" : "Donor"}</span>
        <div className="d-flex flex-wrap align-items-center gap-1">
          {item.donorManualId ? <span className="nl-donor-id"><Icon name="lock-fill" />{item.donorManualId}</span> : null}
          {item.donorUhid ? <IdTag value={item.donorUhid} icon="fingerprint" tone="slate" /> : null}
          {!item.donorManualId && !item.donorUhid && <span className="text-secondary small">Donor record not found</span>}
        </div>
      </div>
    );
  }
  if (item.category === "IDENTITY_DOCUMENT") {
    return (
      <div className="document-linked">
        <span className="document-linked-kind">Couple case</span>
        <div className="d-flex flex-wrap align-items-center gap-1">{item.relatedId && <IdTag value={item.relatedId} icon="people" tone="slate" />}<span className="small text-secondary">{item.hospitalId}</span></div>
      </div>
    );
  }
  return (
    <div className="document-linked">
      <span className="document-linked-kind">{item.category === "BATCH_DOCUMENT" ? "Batch" : "Hospital / centre"}</span>
      <div className="d-flex flex-wrap align-items-center gap-1">
        {item.category === "BATCH_DOCUMENT" && item.relatedId ? <IdTag value={displayBatchId(item.relatedId)} icon="layers" tone="slate" /> : <IdTag value={`${item.hospitalId} / ${item.centreId}`} icon="hospital" tone="slate" />}
      </div>
    </div>
  );
}

function PackageId({ id }) {
  const [visible, setVisible] = useState(false);
  const text = String(id || "");
  const label = `${visible ? "Hide" : "Show"} full package ID`;
  return (
    <div className={`compact-id-cell document-package-id ${visible ? "is-visible" : ""}`}>
      <span className="compact-id-preview" title={text}>{text.length > 24 ? `${text.slice(0, 17)}...${text.slice(-4)}` : text}</span>
      <button className="compact-id-toggle" type="button" aria-label={label} aria-expanded={visible} title={label} onClick={() => setVisible(current => !current)}><Icon name={visible ? "eye-slash" : "eye"} /></button>
      <span className="compact-id-full" aria-live="polite">{text}</span>
    </div>
  );
}

export default function DocumentsPage() {
  const { user } = useSession();
  const hospital = user.role === "HOSPITAL_USER", bank = canOperateBank(user), superAdmin = user.role === "SUPER_ADMIN";
  const [search, setSearch] = useState("");
  const list = usePagedList("/attachments", { q: search.trim() });
  const hospitals = useLoader(async () => (bank ? (await apiRequest("/hospitals")).data || [] : []), [bank]);
  const [modal, setModal] = useState(null);
  const [message, setMessage] = useState(null);

  const finish = () => { setModal(null); list.reload(); };
  const startPackage = () => {
    setMessage(null);
    if (!(hospitals.data || []).length) return setMessage({ type: "warning", text: "No hospital/centre assignments are configured yet." });
    setModal("package");
  };
  const toggle = async item => {
    setMessage(null);
    const sharingAadhaar = item.status !== "SUBMITTED" && item.category === "DONOR_DOCUMENT" && chosenHasAadhaar((item.files || []).map(file => ({ file: true, label: `${file.label || ""} ${file.originalName || ""}` })));
    if (sharingAadhaar && !window.confirm("This package contains an Aadhaar card. Hospitals holding this donor's vials will be able to see it.\n\nSubmit it to hospitals?")) return;
    try {
      await apiRequest(`/attachments/${encodeURIComponent(item.attachmentId)}/visibility`, { method: "PATCH", body: { status: item.status === "SUBMITTED" ? "DRAFT" : "SUBMITTED" } });
      list.reload();
    } catch (error) { setMessage({ type: "danger", text: error.message }); }
  };

  // Super Admin only: remove a wrongly attached file, or a whole package. Cannot be undone.
  const removeFile = async (item, file) => {
    const last = (item.files || []).length === 1;
    if (!window.confirm(`Delete "${file.label || file.originalName}" from "${item.label || item.attachmentId}"?${last ? "\n\nIt is the only file, so the whole package will be removed." : ""}\n\nThis cannot be undone.`)) return;
    setMessage(null);
    try {
      const result = await apiRequest(`/attachments/${encodeURIComponent(item.attachmentId)}/files/${encodeURIComponent(file.fileId)}`, { method: "DELETE" });
      setMessage({ type: "success", text: result.message });
      list.reload();
    } catch (error) { setMessage({ type: "danger", text: error.message }); }
  };
  const removePackage = async item => {
    const count = (item.files || []).length;
    if (!window.confirm(`Delete the whole package "${item.label || item.attachmentId}" and its ${count} file${count === 1 ? "" : "s"}?\n\nThis cannot be undone.`)) return;
    setMessage(null);
    try {
      const result = await apiRequest(`/attachments/${encodeURIComponent(item.attachmentId)}`, { method: "DELETE" });
      setMessage({ type: "success", text: result.message });
      list.reload();
    } catch (error) { setMessage({ type: "danger", text: error.message }); }
  };

  return (
    <>
      <PageTitle title={hospital ? "My submitted documents" : "Documents"} subtitle={hospital ? "Your centre's files and donor documents for stock in your care" : "Private file storage with hospital-scoped visibility"} action={bank && <div>
        <button className="btn btn-outline-primary me-2" type="button" onClick={() => setModal("donor")}>Upload donor documents</button>
        <button className="btn btn-primary" type="button" onClick={startPackage}>New package</button>
      </div>} />
      <Alert message={message?.text} type={message?.type} onClose={() => setMessage(null)} />
      <Alert message={list.error} />
      {hospital && <HospitalDonorFinder />}
      <div className="section-card documents-list-card">
        <div className="card-head flex-wrap gap-2">
          <label className="inventory-search mb-0" style={{ maxWidth: 420, flex: "1 1 280px" }}>
            <Icon name="search" />
            <input type="search" className="form-control" aria-label="Search documents" placeholder={hospital ? "Search label, case ID or file name" : "Search label, case / batch ID, donor UHID or ID, hospital or file name"} value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <span className="small text-secondary">{list.pagination ? `${list.pagination.total} package${list.pagination.total === 1 ? "" : "s"}` : ""}</span>
        </div>
        <DataTable headers={["Package", "Label", "Linked to", "Files", "Sharing", ...(bank ? ["Actions"] : [])]} empty={list.loading ? "Loading documents…" : search.trim() ? "No documents match this search" : "No records yet"}>
          {list.records.map(item => (
            <tr key={item.attachmentId}>
              <td><PackageId id={item.attachmentId} /></td>
              <td><div className="document-label">{item.label || item.category}</div></td>
              <td><LinkedTo item={item} /></td>
              <td>
                <div className="document-file-list">
                  {(item.files || []).length ? item.files.map(file => (
                    <span key={file.fileId} className="document-file-row">
                      <button className="btn btn-sm document-file-link" type="button" title={`Download ${file.originalName}`} onClick={() => downloadAttachment(item.attachmentId, file.fileId, file.originalName).catch(error => setMessage({ type: "danger", text: error.message }))}>
                        <Icon name="download" /><span>{file.label || file.originalName}</span>
                      </button>
                      {superAdmin && <button type="button" className="record-action-btn danger" title={`Delete file ${file.label || file.originalName}`} aria-label={`Delete file ${file.label || file.originalName}`} onClick={() => removeFile(item, file)}><Icon name="x-lg" /></button>}
                    </span>
                  )) : "No files"}
                </div>
              </td>
              <td>
                {/* Shared = the hospital can see it; everything else stays with the ART Bank. */}
                {item.status === "SUBMITTED" && item.category !== "DONOR_AADHAAR"
                  ? <Badge status="SUBMITTED" label={item.category === "DONOR_DOCUMENT" ? "Visible to hospitals" : "Visible to centre"} />
                  : <Badge status="DRAFT" label="ART Bank only" />}
              </td>
              {bank && <td>
                <div className="document-actions">
                  {bank && item.category !== "DONOR_AADHAAR" && (
                    <button className={`btn btn-sm ${item.status === "SUBMITTED" ? "btn-outline-primary" : "btn-primary"}`} type="button" onClick={() => toggle(item)}
                      title={item.status === "SUBMITTED" ? "Hide from hospitals again" : item.category === "DONOR_DOCUMENT" ? "Share with hospitals holding this donor's vials" : "Share with the hospital centre"}>
                      <Icon name={item.status === "SUBMITTED" ? "eye-slash" : "send"} className="me-1" />{item.status === "SUBMITTED" ? "Unsubmit" : "Submit"}
                    </button>
                  )}
                  {bank && item.category === "DONOR_AADHAAR" && <span className="small text-secondary" title="Donor Aadhaar cards from registration are never shared">Not shareable</span>}
                  {superAdmin && <button type="button" className="record-action-btn danger" title="Delete this package and all its files" aria-label={`Delete package ${item.label || item.attachmentId}`} onClick={() => removePackage(item)}><Icon name="trash3" /></button>}
                </div>
              </td>}
            </tr>
          ))}
        </DataTable>
        <LoadMore list={list} label="packages" />
      </div>
      {modal === "package" && <NewPackageModal hospitals={hospitals.data} onClose={() => setModal(null)} onSaved={finish} />}
      {modal === "donor" && <DonorDocumentsModal onClose={() => setModal(null)} onSaved={finish} />}
    </>
  );
}
