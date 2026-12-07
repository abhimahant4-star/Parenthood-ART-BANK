"use client";

// Hospital "My Stock": map one unused vial to an existing couple case, or create the case here first.
import { useEffect, useState } from "react";
import { COUPLE_FORM_HINT, EMPTY_COUPLE_FORM, PartnerFields, coupleFromForm } from "./CoupleFields";
import { Alert, Icon, Modal } from "./ui";
import { apiRequest, loadAll } from "@/lib/api";
import { formatDate, validUploadFile } from "@/lib/format";

const donorKey = vial => vial?.donorUhid || vial?.donorManualId || "";
const stockLabel = value => (value === "KARYOTYPE_TESTED" ? "Karyotype tested" : value === "NORMAL_STOCK" ? "Normal stock" : "Not specified");

export function MapStockVialModal({ vial, user, onClose, onSaved }) {
  const [data, setData] = useState(null);
  const [mode, setMode] = useState("existing");
  const [pick, setPick] = useState({ coupleId: "" });
  const [caseSearch, setCaseSearch] = useState("");
  const [form, setForm] = useState(EMPTY_COUPLE_FORM);
  const [createdId, setCreatedId] = useState("");
  const [wifeFile, setWifeFile] = useState(null);
  const [husbandFile, setHusbandFile] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    loadAll({ couples: "/couples?limit=500", stock: "/vials?limit=500" }).then(result => {
      if (!active) return;
      const couples = result.results.couples?.data || [];
      // A declaration needs every vial on a case to come from one donor, so only offer
      // cases that are empty or already hold vials from this vial's donor.
      const donorOfVial = new Map((result.results.stock?.data || []).map(item => [item.vialId, donorKey(item)]));
      const donorsOf = couple => new Set((couple.mappedVialIds || []).map(id => donorOfVial.get(id) || "unknown"));
      // A donor already mapped to a case may only go to that same case.
      const homeCase = couples.find(couple => donorsOf(couple).has(donorKey(vial)));
      const options = couples.map(couple => {
        const donors = donorsOf(couple);
        const sameDonor = homeCase ? couple.coupleId === homeCase.coupleId : !donors.size;
        return { couple, sameDonor };
      });
      const donorVials = (result.results.stock?.data || []).filter(item => item.status === "UNUSED_AT_HOSPITAL" && donorKey(item) === donorKey(vial)).length;
      setData({ options, errors: result.errors, donorVials: Math.max(donorVials, 1), homeCaseId: homeCase?.coupleId || "" });
      const firstOk = options.find(option => option.sameDonor);
      setPick({ coupleId: firstOk?.couple.coupleId || "" });
      if (!firstOk) setMode("new");
    }).catch(loadError => { if (active) { setData({ options: [], errors: [] }); setError(loadError.message); } });
    return () => { active = false; };
  }, [vial]);

  const submit = async event => {
    event.preventDefault();
    if (saving) return;
    setError("");
    let coupleId = mode === "existing" ? pick.coupleId : createdId;
    if (mode === "existing" && !coupleId) return setError("Choose a couple case, or create a new one.");
    if (mode === "new" && data?.homeCaseId) return setError(`This donor is already mapped to couple case ${data.homeCaseId}. Choose that case under "Existing couple case".`);
    const files = mode === "new" ? [{ label: "Wife ID", file: wifeFile }, { label: "Husband ID", file: husbandFile }].filter(item => item.file) : [];
    if (files.some(item => !validUploadFile(item.file))) return setError("ID documents must be PDF, JPG or PNG and no larger than 10 MB each.");
    let parsed;
    if (mode === "new" && !createdId) {
      parsed = coupleFromForm(form);
      if (parsed.error) return setError(parsed.error);
    }
    setSaving(true);
    try {
      if (mode === "new" && !createdId) {
        const created = await apiRequest("/couples", { method: "POST", body: { hospitalId: user.hospitalId, centreId: user.centreId, husband: parsed.husband, wife: parsed.wife } });
        coupleId = created.data.coupleId;
        setCreatedId(coupleId);
      }
      try {
        // Mapping is by donor: every unused vial of this donor in the hospital's stock goes to the case.
        await apiRequest("/mappings/donor", { method: "POST", body: { coupleId, donor: vial.donorManualId || vial.donorUhid } });
      } catch (mapError) {
        throw new Error(mode === "new" ? `Couple case ${coupleId} was created, but the vial was not mapped: ${mapError.message} Press "Map vial" to try again.` : mapError.message);
      }
      let warning = "";
      if (files.length) {
        try {
          const formData = new FormData();
          formData.append("metadata", JSON.stringify({ hospitalId: user.hospitalId, centreId: user.centreId, relatedId: coupleId, category: "IDENTITY_DOCUMENT", label: `Identity documents for ${coupleId}`, fileLabels: files.map(item => item.label) }));
          files.forEach(item => formData.append("files", item.file));
          await apiRequest("/attachments", { method: "POST", formData });
        } catch (uploadError) {
          warning = `The vial was mapped, but the ID documents did not upload (${uploadError.message}). Upload them again from Couple Cases.`;
        }
      }
      onSaved(coupleId, warning);
    } catch (saveError) { setError(saveError.message); setSaving(false); }
  };

  // Cases the hospital can pick come first, newest first; search matches the case ID or either partner's name.
  const typed = caseSearch.trim().toLowerCase();
  const choices = (data?.options || [])
    .map(({ couple, sameDonor }) => ({
      value: couple.coupleId,
      disabled: !sameDonor,
      names: [couple.wife?.name, couple.husband?.name].filter(Boolean).join(" W/O "),
      count: (couple.mappedVialIds || []).length,
      created: couple.createdAt ? new Date(couple.createdAt) : null
    }))
    .sort((a, b) => Number(a.disabled) - Number(b.disabled) || (b.created?.getTime() || 0) - (a.created?.getTime() || 0));
  const shown = typed ? choices.filter(choice => `${choice.value} ${choice.names}`.toLowerCase().includes(typed)) : choices;
  const createdLabel = date => formatDate(date);

  return (
    <Modal title="Map donor to couple" onClose={createdId ? () => onSaved(createdId) : onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={createdId ? () => onSaved(createdId) : onClose}>Cancel</button>
      <button className="btn btn-primary" form="stockMapForm" disabled={saving || !data}>{saving ? "Saving…" : "Map vial"}</button>
    </>}>
      <Alert message={error} />
      <div className="map-vial-selected mb-3">
        <div className="d-flex flex-wrap align-items-center gap-2">
          <Icon name="droplet-half" />
          <span className="nl-donor-id"><Icon name="lock-fill" />{vial.donorManualId || "—"}</span>
          <span className="small">UHID <strong>{vial.donorUhid || "—"}</strong></span>
          <span className="nl-pill nl-pill-blood">{vial.bloodGroup || "—"}</span>
          <span className="small text-secondary">{stockLabel(vial.stockClassification)}</span>
        </div>
        {data && <div className="small mt-2">All {data.donorVials} unused vial{data.donorVials === 1 ? "" : "s"} of this donor will be mapped together. A donor can be mapped to only one couple case.</div>}
      </div>
      <form id="stockMapForm" onSubmit={submit}>
        <div className="btn-group w-100 mb-3" role="group" aria-label="Couple case">
          <button type="button" className={`btn ${mode === "existing" ? "btn-primary" : "btn-outline-primary"}`} disabled={Boolean(createdId)} onClick={() => setMode("existing")}>Existing couple case</button>
          <button type="button" className={`btn ${mode === "new" ? "btn-primary" : "btn-outline-primary"}`} disabled={Boolean(createdId) || Boolean(data?.homeCaseId)} title={data?.homeCaseId ? `This donor is already mapped to ${data.homeCaseId}` : undefined} onClick={() => setMode("new")}>New couple case</button>
        </div>
        {!data && <p className="small text-secondary">Loading couple cases…</p>}
        {data?.homeCaseId && <div className="alert alert-info small py-2">This donor is already mapped to couple case <strong>{data.homeCaseId}</strong>, so their vials can only go to that case.</div>}
        {data && mode === "existing" && (
          <div className="row g-3">
            {choices.length ? (
              <div className="col-12">
                <label className="form-label" htmlFor="stockMapCaseSearch">Couple case</label>
                <div className="map-vial-search is-text mb-2">
                  <Icon name="search" />
                  <input id="stockMapCaseSearch" className="form-control" type="search" autoComplete="off" placeholder="Search by case ID or partner name" value={caseSearch} onChange={event => setCaseSearch(event.target.value)} />
                </div>
                <div className="map-case-list" role="radiogroup" aria-label="Couple cases">
                  {shown.length ? shown.map(choice => (
                    <label key={choice.value} className={`map-case-option ${pick.coupleId === choice.value ? "is-selected" : ""} ${choice.disabled ? "is-disabled" : ""}`}>
                      <input type="radio" name="stockMapCouple" className="form-check-input" value={choice.value} checked={pick.coupleId === choice.value} disabled={choice.disabled} onChange={() => setPick({ coupleId: choice.value })} />
                      <span className="map-case-main">
                        <strong>{choice.value}</strong>
                        <span>{choice.names || "Names not recorded"}</span>
                      </span>
                      <span className="map-case-meta">
                        <span>Created {createdLabel(choice.created)}</span>
                        <span>{choice.count} vial{choice.count === 1 ? "" : "s"}{choice.disabled ? " · other donor" : ""}</span>
                      </span>
                    </label>
                  )) : <div className="small text-secondary p-2">No couple case matches &quot;{caseSearch.trim()}&quot;.</div>}
                </div>
                <div className="form-text">A donor maps to one couple case only, and a case holds one donor (a declaration covers one donor), so other cases are greyed out.</div>
              </div>
            ) : <p className="small text-secondary mb-0">No couple cases yet. Choose &quot;New couple case&quot;.</p>}
          </div>
        )}
        {data && mode === "new" && (
          createdId
            ? <div className="alert alert-info small mb-0">Couple case <strong>{createdId}</strong> is created. Press &quot;Map vial&quot; to map the vial to it.</div>
            : <>
              <div className="alert alert-info small py-2 mb-3"><Icon name="info-circle" className="me-1" />{COUPLE_FORM_HINT}</div>
              <PartnerFields prefix="w" title="Partner two (wife)" form={form} setForm={setForm} setFile={setWifeFile} />
              <hr />
              <PartnerFields prefix="h" title="Partner one (husband)" form={form} setForm={setForm} setFile={setHusbandFile} />
              <p className="small text-secondary mt-3 mb-0">Attaching the ID documents is optional; they are stored privately with the couple case.</p>
            </>
        )}
      </form>
      <div className="alert alert-warning small mt-3 mb-0"><Icon name="exclamation-triangle" className="me-1" />Mapped vials are treated as used and cannot be returned to stock.</div>
    </Modal>
  );
}
