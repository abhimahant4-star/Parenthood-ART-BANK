"use client";

// Couple cases: create, search, open and map donors. Used on its own page and, for hospitals,
// as the "Couple cases" tab of Stock & Couples so everything is done from one place.

import { useCallback, useEffect, useState } from "react";
import { useSession } from "@/components/SessionProvider";
import { EMPTY_COUPLE_FORM, PartnerFields, coupleFromForm } from "@/components/CoupleFields";
import { Alert, Badge, DataTable, Icon, IdTag, LoadMore, Modal, PageTitle, usePagedList } from "@/components/ui";
import { apiRequest, downloadAttachment } from "@/lib/api";
import { validUploadFile, vialCount } from "@/lib/format";

const EMPTY_FORM = EMPTY_COUPLE_FORM;

function NewCoupleModal({ user, onClose, onSaved }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [partnerOneFile, setPartnerOneFile] = useState(null);
  const [partnerTwoFile, setPartnerTwoFile] = useState(null);
  const [createdId, setCreatedId] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async event => {
    event.preventDefault();
    if (saving) return;
    setError("");
    const files = [{ label: "Partner one ID", file: partnerOneFile }, { label: "Partner two ID", file: partnerTwoFile }].filter(item => item.file);
    if (files.some(item => !validUploadFile(item.file))) return setError("Uploaded identity files must be PDF, JPG or PNG and no larger than 10 MB each.");
    const { husband, wife, error: formError } = coupleFromForm(form);
    if (!createdId && formError) return setError(formError);
    setSaving(true);
    let coupleId = createdId;
    try {
      if (!coupleId) {
        const created = await apiRequest("/couples", { method: "POST", body: { hospitalId: user.hospitalId, centreId: user.centreId, husband, wife } });
        coupleId = created.data.coupleId;
        setCreatedId(coupleId);
      }
      if (files.length) {
        const formData = new FormData();
        formData.append("metadata", JSON.stringify({ hospitalId: user.hospitalId, centreId: user.centreId, relatedId: coupleId, category: "IDENTITY_DOCUMENT", label: `Identity documents for ${coupleId}`, fileLabels: files.map(item => item.label) }));
        files.forEach(item => formData.append("files", item.file));
        try { await apiRequest("/attachments", { method: "POST", formData }); }
        catch (uploadError) { throw new Error(`Couple case ${coupleId} was created, but ID upload failed. Retry the upload here: ${uploadError.message}`); }
      }
      onSaved();
    } catch (saveError) { setError(saveError.message); setSaving(false); }
  };

  return (
    <Modal title="Create couple case" onClose={createdId ? onSaved : onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={createdId ? onSaved : onClose}>Cancel</button>
      <button className="btn btn-primary" form="coupleForm" disabled={saving}>{saving ? "Saving…" : createdId ? "Retry upload" : "Create case"}</button>
    </>}>
      <Alert message={error} />
      <form id="coupleForm" onSubmit={submit}>
        <PartnerFields prefix="h" title="Partner one" form={form} setForm={setForm} setFile={setPartnerOneFile} />
        <hr />
        <PartnerFields prefix="w" title="Partner two" form={form} setForm={setForm} setFile={setPartnerTwoFile} />
      </form>
      <p className="small text-secondary mt-3 mb-0"><strong>At least one partner&apos;s ID is required</strong>: choose the ID type and enter its number (Aadhaar, passport, voter ID, driving licence or another approved ID). Aadhaar numbers are up to 12 digits and are stored masked. Uploading a scan of the ID is optional and stored privately.</p>
    </Modal>
  );
}

function CoupleDetailModal({ couple, mayViewIdentity, onClose }) {
  const [files, setFiles] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!mayViewIdentity) return undefined;
    let active = true;
    apiRequest(`/attachments?${new URLSearchParams({ relatedId: couple.coupleId, category: "IDENTITY_DOCUMENT", limit: "100" })}`)
      .then(result => { if (active) setFiles((result.data || []).filter(item => item.relatedId === couple.coupleId && item.category === "IDENTITY_DOCUMENT")); })
      .catch(loadError => { if (active) setError(loadError.message); });
    return () => { active = false; };
  }, [couple.coupleId, mayViewIdentity]);

  const identity = mayViewIdentity ? [
    ["Partner one", couple.husband?.name], ["Partner one ID type", couple.husband?.idType], ["Partner one ID number", couple.husband?.idNumber],
    ["Partner two", couple.wife?.name], ["Partner two ID type", couple.wife?.idType], ["Partner two ID number", couple.wife?.idNumber]
  ] : [];
  const details = [["Case ID", couple.coupleId], ["Hospital / centre", `${couple.hospitalId} / ${couple.centreId}`], ["Status", couple.status], ["Mapped vials", (couple.mappedVialIds || []).length ? vialCount(couple.mappedVialIds) : "None"], ...identity];
  const links = (files || []).flatMap(attachment => (attachment.files || []).map(file => ({ attachment, file })));

  return (
    <Modal title="Couple case" onClose={onClose}>
      <Alert message={error} />
      <div className="row g-3">
        {details.map(([label, value]) => <div className="col-sm-6" key={label}><div className="detail-label">{label}</div><div className="detail-value">{value || "—"}</div></div>)}
        {mayViewIdentity && (
          <div className="col-12">
            <div className="detail-label">Identity files</div>
            <div>
              {links.length ? links.map(({ attachment, file }) => (
                <button key={file.fileId} type="button" className="btn btn-link p-0 me-2" onClick={() => downloadAttachment(attachment.attachmentId, file.fileId, file.originalName).catch(downloadError => setError(downloadError.message))}>{file.label || file.originalName}</button>
              )) : files ? "No private ID files found" : "Loading…"}
            </div>
          </div>
        )}
      </div>
      {!mayViewIdentity && <div className="alert alert-info mt-3 mb-0">Couple identity data is limited to the hospital and Super Admin.</div>}
    </Modal>
  );
}

// Letters and digits only, upper case: "ab/6283", "AB 6283" and "AB6283" all compare as "AB6283".
const compactId = value => String(value || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
const donorKey = vial => vial.donorManualId || vial.donorUhid || "";
const stockText = value => (value === "KARYOTYPE_TESTED" ? "Karyotype tested" : value === "NORMAL_STOCK" ? "Normal stock" : "Stock type not set");

// Groups unused vials by donor so the hospital picks a donor, not a single vial.
const groupByDonor = vials => {
  const groups = new Map();
  for (const vial of vials) {
    const key = donorKey(vial);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, { key, donorManualId: vial.donorManualId, donorUhid: vial.donorUhid, bloodGroup: vial.bloodGroup, stockTypes: new Set(), count: 0 });
    const group = groups.get(key);
    group.count += 1;
    group.stockTypes.add(stockText(vial.stockClassification));
  }
  return [...groups.values()];
};

function MapVialModal({ couple, onClose, onSaved }) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState([]);
  const [selected, setSelected] = useState(null);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState("Type the Donor ID (or UHID) of the donor to map.");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Searches only unused vials in this hospital's own stock, while the user types.
  const search = useCallback(async text => {
    const typed = text.trim();
    if (compactId(typed).length < 2) {
      setMatches([]);
      setStatus("Type the Donor ID (or UHID) of the donor to map.");
      return;
    }
    setSearching(true);
    try {
      const result = await apiRequest(`/vials?${new URLSearchParams({ status: "UNUSED_AT_HOSPITAL", q: typed, limit: "100" })}`);
      const donors = groupByDonor(result.data || []);
      setMatches(donors);
      const exact = donors.find(donor => [donor.donorManualId, donor.donorUhid].some(id => id && compactId(id) === compactId(typed)));
      if (exact) {
        setSelected(exact);
        setStatus(`Donor ${exact.donorManualId || exact.donorUhid} found.`);
      } else {
        setStatus(donors.length ? `${donors.length} matching donor${donors.length === 1 ? "" : "s"} with unused vials in your stock. Select one below.` : "No donor with unused vials in your stock matches this ID. Check the Donor ID and try again.");
      }
    } catch (searchError) {
      setStatus(searchError.message || "Search failed. Try again.");
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => search(query), 300);
    return () => clearTimeout(timer);
  }, [query, search]);

  const submit = async event => {
    event.preventDefault();
    if (saving || !selected) return;
    setSaving(true);
    setError("");
    try {
      await apiRequest("/mappings/donor", { method: "POST", body: { coupleId: couple.coupleId, donor: selected.donorManualId || selected.donorUhid } });
      onSaved();
    } catch (saveError) { setError(saveError.message); setSaving(false); }
  };

  const donorBadges = donor => (
    <>
      <span className="nl-donor-id"><Icon name="lock-fill" />{donor.donorManualId || "—"}</span>
      {donor.donorUhid && <IdTag value={donor.donorUhid} icon="fingerprint" tone="slate" />}
      <span className="nl-pill nl-pill-blood">{donor.bloodGroup || "—"}</span>
      <span className="small text-secondary">{[...donor.stockTypes].join(", ")}</span>
      <span className="small fw-semibold">{donor.count} vial{donor.count === 1 ? "" : "s"}</span>
    </>
  );

  return (
    <Modal title="Map donor to couple" onClose={onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" form="mapForm" disabled={!selected || saving}>{saving ? "Saving…" : selected ? `Map ${selected.count} vial${selected.count === 1 ? "" : "s"}` : "Confirm mapping"}</button>
    </>}>
      <Alert message={error} />
      <form id="mapForm" onSubmit={submit}>
        <label className="form-label" htmlFor="mapDonorSearch">Donor ID <span className="text-danger">*</span></label>
        <div className="map-vial-search">
          <Icon name="search" />
          <input id="mapDonorSearch" className="form-control" autoComplete="off" autoFocus placeholder="Enter Donor ID, e.g. AB/6283, or UHID" value={query}
            onChange={event => { setQuery(event.target.value); setSelected(null); }} aria-describedby="mapDonorStatus" />
        </div>
        <div id="mapDonorStatus" className="small text-secondary mt-2" aria-live="polite">{searching ? "Searching…" : status}</div>

        {!selected && matches.length > 0 && (
          <div className="map-vial-results" role="listbox" aria-label="Matching donors">
            {matches.map(donor => (
              <button key={donor.key} type="button" role="option" aria-selected="false" className="map-vial-option" onClick={() => { setSelected(donor); setQuery(donor.donorManualId || donor.donorUhid); setStatus(`Donor ${donor.donorManualId || donor.donorUhid} selected.`); }}>
                {donorBadges(donor)}
              </button>
            ))}
          </div>
        )}

        {selected && (
          <div className="map-vial-selected">
            <div className="d-flex flex-wrap align-items-center gap-2">
              <Icon name="check-circle-fill" className="text-success" />
              {donorBadges(selected)}
            </div>
            <div className="small mt-2">All {selected.count} unused vial{selected.count === 1 ? "" : "s"} of this donor will be mapped to case <strong>{couple.coupleId}</strong>.</div>
          </div>
        )}
      </form>
      <div className="alert alert-warning small mt-3 mb-0"><Icon name="exclamation-triangle" className="me-1" />Mapped vials are treated as used and cannot be returned to stock. A donor can be mapped to only one couple case.</div>
    </Modal>
  );
}

export function CoupleCasesPanel({ embedded = false, onChanged }) {
  const { user } = useSession();
  const hospital = user.role === "HOSPITAL_USER";
  const mayViewIdentity = ["HOSPITAL_USER", "SUPER_ADMIN"].includes(user.role);
  const [search, setSearch] = useState("");
  const list = usePagedList("/couples", { q: search.trim() });
  const [modal, setModal] = useState(null);
  const finish = () => { setModal(null); list.reload(); onChanged?.(); };
  const newButton = hospital && <button className="btn btn-primary" type="button" onClick={() => setModal({ type: "new" })}><Icon name="plus-lg" className="me-1" />New couple case</button>;

  return (
    <>
      {!embedded && <PageTitle count={list.pagination ? `${list.pagination.total} cases` : undefined} title="Couple cases" subtitle="Hospital-owned cases and vial mapping" action={newButton} />}
      <Alert message={list.error} />
      <div className="section-card">
        <div className="card-head flex-wrap gap-2">
          <label className="inventory-search mb-0" style={{ maxWidth: 380, flex: "1 1 260px" }}>
            <Icon name="search" />
            <input type="search" className="form-control" placeholder={mayViewIdentity ? "Search case ID or partner name" : "Search case ID"} aria-label="Search couple cases" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <span className="small text-secondary">{list.pagination ? `${list.pagination.total} case${list.pagination.total === 1 ? "" : "s"}` : ""}</span>
          {embedded && <span className="ms-auto">{newButton}</span>}
        </div>
        <DataTable headers={["Case ID", "Partners", "Created", "Vials mapped", "Status", "Action"]} empty={list.loading ? "Loading cases…" : search.trim() ? "No case matches this search" : "No records yet"}>
          {list.records.map(couple => (
            <tr key={couple.coupleId}>
              <td><IdTag value={couple.coupleId} icon="people" /></td>
              <td>{[couple.wife?.name, couple.husband?.name].filter(Boolean).join(" W/O ") || "—"}</td>
              <td>{couple.createdAt ? new Date(couple.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}</td>
              <td>{(couple.mappedVialIds || []).length ? <span className="nl-count">{vialCount(couple.mappedVialIds)}</span> : <span className="text-secondary">None</span>}</td>
              <td><Badge status={couple.status} /></td>
              <td>
                <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => setModal({ type: "view", couple })}>Open</button>{" "}
                {hospital && couple.status !== "MAPPED_USED" && <button className="btn btn-sm btn-primary" type="button" onClick={() => setModal({ type: "map", couple })}>Map donor</button>}
              </td>
            </tr>
          ))}
        </DataTable>
        <LoadMore list={list} label="cases" />
      </div>
      {modal?.type === "new" && <NewCoupleModal user={user} onClose={() => setModal(null)} onSaved={finish} />}
      {modal?.type === "view" && <CoupleDetailModal couple={modal.couple} mayViewIdentity={mayViewIdentity} onClose={() => setModal(null)} />}
      {modal?.type === "map" && <MapVialModal couple={modal.couple} onClose={() => setModal(null)} onSaved={finish} />}
    </>
  );
}
