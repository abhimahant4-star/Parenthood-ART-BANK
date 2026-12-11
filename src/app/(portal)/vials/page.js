"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/components/SessionProvider";
import { Alert, Badge, BloodPill, DataTable, Icon, IdTag, Modal, PageTitle, StockPill, statusLabel, useLoader, usePagedList } from "@/components/ui";
import { downloadFile, loadAll } from "@/lib/api";
import { RecordActions, useRecordModals } from "@/components/RecordActions";
import { MapStockVialModal } from "@/components/MapStockVialModal";
import { HospitalDonorProfileModal } from "@/components/HospitalDonorProfile";
import { CoupleCasesPanel } from "@/components/CoupleCases";
import { BLOOD_GROUPS, formatDate, displayBatchId, formatDateTime, normalizeBloodGroup, vialNumber } from "@/lib/format";

const ALL_STATUSES = ["CREATED", "QUARANTINED", "RELEASED", "AVAILABLE_AT_ART_BANK", "DISPATCHED", "UNUSED_AT_HOSPITAL", "RETURNED_BEFORE_MAPPING", "MAPPED_USED", "BLOCKED", "RECALLED", "DISCARDED", "EXPIRED"];
const EMPTY_FILTERS = { q: "", status: "", bloodGroup: "", stockClassification: "", location: "" };

function CompactId({ value, kind }) {
  const [visible, setVisible] = useState(false);
  const text = String(value || "");
  const preview = text.length > 24 ? `${text.slice(0, 18)}...${text.slice(-4)}` : text;
  const label = `${visible ? "Hide" : "Show"} full ${kind} ID`;
  return (
    <div className={`compact-id-cell ${visible ? "is-visible" : ""}`}>
      <span className="compact-id-preview" title={text}>{preview}</span>
      <button className="compact-id-toggle" type="button" aria-label={label} aria-expanded={visible} title={label} onClick={() => setVisible(current => !current)}>
        <Icon name={visible ? "eye-slash" : "eye"} />
      </button>
      <span className="compact-id-full" aria-live="polite">{text}</span>
    </div>
  );
}


const calendarDate = value => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? formatDate(date, { utc: true }) : "";
};

// Movement history: Super Admin only (the server sends it to no other role).
function VialHistoryModal({ vial, onClose }) {
  const details = [["Batch ID", displayBatchId(vial.batchId)], ["Vial", vialNumber(vial) || "—"], ["Donor ID", vial.donorManualId], ["UHID", vial.donorUhid || vial.donorId], ["Current location", vial.currentLocation], ["Status", statusLabel(vial.status)]];
  const history = vial.statusHistory || [];
  return (
    <Modal title={`Vial ${vialNumber(vial) || ""} of batch ${displayBatchId(vial.batchId)} · history`} onClose={onClose}>
      <section className="vial-history-summary row g-3 mb-4" aria-label="Vial details">
        {details.map(([label, value]) => <div className="col-sm-6" key={label}><div className="vial-history-field"><div className="detail-label">{label}</div><div className="detail-value">{value || "—"}</div></div></div>)}
      </section>
      <div className="vial-history-heading">
        <span className="vial-history-heading-icon"><Icon name="clock-history" /></span>
        <span><strong>Custody and status history</strong><small>{history.length} recorded event{history.length === 1 ? "" : "s"}</small></span>
      </div>
      <ul className="vial-history-timeline" aria-label="Vial status events">
        {history.length ? history.map((event, index) => {
          const valid = event.at && !Number.isNaN(new Date(event.at).getTime());
          // Quarantine dates are calendar days (stored as UTC midnight), so show the date only.
          const quarantine = event.status === "QUARANTINED";
          const when = !valid ? "Time unavailable" : quarantine
            ? `From ${calendarDate(event.at)}${calendarDate(event.quarantineEnd) ? ` to ${calendarDate(event.quarantineEnd)}` : ""}`
            : formatDateTime(event.at);
          return (
            <li className="vial-history-event" key={`${event.status}-${index}`}>
              <div className="vial-history-event-status"><Badge status={event.status} /></div>
              <div className="vial-history-event-meta">
                <time>{when}</time>
                <span>{event.user || event.by || event.dispatchedBy || event.receivedBy || "system"}</span>
                {event.coupleId && <span>Case {event.coupleId}</span>}
                {event.orderId && <span>Order {event.orderId}</span>}
              </div>
            </li>
          );
        }) : <li className="vial-history-empty"><Icon name="info-circle" />No status changes have been recorded yet.</li>}
      </ul>
    </Modal>
  );
}

export default function VialsPage() {
  const { user } = useSession();
  const isHospital = user.role === "HOSPITAL_USER", ceo = user.role === "CHAIN_CEO";
  const superAdmin = user.role === "SUPER_ADMIN";
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [history, setHistory] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [donorProfile, setDonorProfile] = useState("");
  const [tab, setTab] = useState("stock");
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "couples") setTab("couples");
  }, []);
  const chooseTab = next => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === "couples") url.searchParams.set("tab", "couples"); else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  };
  const [mapped, setMapped] = useState(null);
  const list = usePagedList("/vials", { ...filters, q: filters.q.trim() });
  const extras = useLoader(() => loadAll({ stock: "/stock", hospitals: ceo ? "/hospitals" : null, chain: ceo ? "/reports/chain-stock" : null }), [ceo]);
  const records = useRecordModals(() => { list.reload(); extras.reload(); });

  const stock = extras.data?.results.stock?.data;
  const hospitals = extras.data?.results.hospitals?.data || [];
  const chainRows = extras.data?.results.chain?.data?.hospitals || [];
  const [exportError, setExportError] = useState("");
  const exportChain = (mapped, filename) => {
    setExportError("");
    downloadFile(`/reports/chain-stock.csv${mapped ? `?mapped=${mapped}` : ""}`, filename).catch(error => setExportError(error.message));
  };
  const hospitalName = id => hospitals.find(item => item.hospitalId === id)?.hospitalName || id || "—";
  const counts = new Map((stock?.byStatus || []).map(item => [item.status, item.count]));
  const count = (...statuses) => statuses.reduce((total, status) => total + (counts.get(status) || 0), 0);
  const inventoryTotal = stock?.total ?? list.pagination?.total ?? list.records.length;
  const stats = isHospital
    ? [["Vials in your scope", inventoryTotal], ["Unused hospital stock", count("UNUSED_AT_HOSPITAL")], ["Mapped / used", count("MAPPED_USED")]]
    : ceo
      ? [["Vials in linked hospitals", inventoryTotal], ["Linked hospitals / centres", chainRows.length], ["Unmapped", count("UNUSED_AT_HOSPITAL")], ["Mapped / used", count("MAPPED_USED")]]
      : [["Vials in scope", inventoryTotal], ["Available at ART Bank", count("RELEASED", "AVAILABLE_AT_ART_BANK")], ["At hospitals", count("DISPATCHED", "UNUSED_AT_HOSPITAL")], ["Mapped / used", count("MAPPED_USED")]];
  const statuses = ALL_STATUSES.filter(status => !isHospital || !["CREATED", "QUARANTINED", "RELEASED", "AVAILABLE_AT_ART_BANK"].includes(status));
  const locations = [...new Set([...list.records.map(vial => vial.currentLocation), filters.location].filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b)));
  // Hospitals see one row per donor: vials of the same donor with the same status, stock type and
  // location are counted together (mapping is by donor, so they are always mapped together).
  const hospitalRows = isHospital ? [...list.records.reduce((groups, vial) => {
    const key = [vial.donorManualId || vial.donorUhid || vial.vialId, vial.status, vial.stockClassification || "", vial.currentLocation || ""].join("|");
    const group = groups.get(key);
    if (group) group.vials.push(vial); else groups.set(key, { key, vial, vials: [vial] });
    return groups;
  }, new Map()).values()] : [];
  const columns = isHospital ? ["Donor ID", "UHID", "Vials", "Blood group", "Stock type", "Location", "Status", "Action"] : ceo ? ["Vial", "Hospital", "Centre", "Blood group", "Stock type", "Location", "Status"] : ["Batch ID", "Vial", "Donor ID", "UHID", "Blood group", "Stock type", "Location", "Status", ...(superAdmin ? ["Action"] : [])];
  const setFilter = key => event => setFilters(current => ({ ...current, [key]: event.target.value }));

  return (
    <>
      <PageTitle count={isHospital && tab === "couples" ? undefined : `${inventoryTotal} vials tracked`} title={isHospital ? "Stock & Couples" : ceo ? "Linked hospital stock" : "Vial inventory"} subtitle={isHospital ? "Your vials, couple cases and mapping in one place" : ceo ? "Operational vial records for linked hospital accounts" : "Individual vial records, classification and movement history"} />
      <Alert message={list.error} />
      {mapped && <Alert type={mapped.type} message={mapped.text} onClose={() => setMapped(null)} />}
      {isHospital && (
        <div className="stock-tabs" role="tablist" aria-label="Stock and couples">
          <button type="button" role="tab" aria-selected={tab === "stock"} className={`stock-tab ${tab === "stock" ? "is-active" : ""}`} onClick={() => chooseTab("stock")}><Icon name="droplet" />My Stock<span className="stock-tab-count">{inventoryTotal}</span></button>
          <button type="button" role="tab" aria-selected={tab === "couples"} className={`stock-tab ${tab === "couples" ? "is-active" : ""}`} onClick={() => chooseTab("couples")}><Icon name="people" />Couple cases</button>
        </div>
      )}
      {isHospital && tab === "couples" ? (
        <CoupleCasesPanel embedded onChanged={() => { list.reload(); extras.reload(); }} />
      ) : (
        <>
        <div className="row g-3 mb-4">
          {stats.map(([label, value]) => <div className={`col-6 col-xl-${isHospital ? 4 : 3}`} key={label}><div className="stat-card compact-stat"><div className="stat-label">{label}</div><div className="stat-value">{value}</div></div></div>)}
        </div>
          {ceo && (
            <div className="section-card mb-4">
              <div className="card-head flex-wrap gap-2">
                <strong>Stock by hospital and centre</strong>
                <span className="ms-auto d-flex flex-wrap gap-2">
                  <button className="btn btn-sm btn-primary" type="button" onClick={() => exportChain("", "linked-hospital-stock.csv")}><Icon name="download" className="me-1" />Export all</button>
                  <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => exportChain("unmapped", "linked-hospital-unmapped-stock.csv")}>Unmapped CSV</button>
                  <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => exportChain("mapped", "linked-hospital-mapped-stock.csv")}>Mapped CSV</button>
                </span>
              </div>
              <Alert message={exportError} />
              <DataTable headers={["Hospital", "Centre", "Unmapped", "Mapped / used", "Other", "Total"]} empty={extras.loading ? "Loading…" : "No hospitals are linked to this account yet."}>
                {chainRows.map(row => (
                  <tr key={`${row.hospitalId}-${row.centreId}`}>
                    <td className="fw-semibold">{row.hospitalName}</td><td>{row.centreName}</td>
                    <td><span className="nl-count">{row.unmapped}</span></td><td><span className="nl-count">{row.mapped}</span></td>
                    <td className="text-secondary">{row.other}</td><td className="fw-semibold">{row.total}</td>
                  </tr>
                ))}
              </DataTable>
            </div>
          )}
        <div className="section-card inventory-card">
          <div className="inventory-toolbar">
            <div className="inventory-heading">
              <strong>{isHospital ? "Hospital Vial Inventory" : ceo ? "Linked Hospital Vial Inventory" : "Individual Vial Inventory & Movement Ledger"}</strong>
              <span className="inventory-count">{isHospital ? `${list.records.length} vial${list.records.length === 1 ? "" : "s"} · ${hospitalRows.length} entr${hospitalRows.length === 1 ? "y" : "ies"}` : `${list.records.length} loaded · ${list.pagination?.total ?? list.records.length} matching`}</span>
            </div>
            <div className="inventory-filters">
              <label className="inventory-search"><Icon name="search" /><input type="search" className="form-control" placeholder={isHospital ? "Search donor ID, UHID or location" : ceo ? "Search location" : "Search batch, donor ID, UHID or location"} aria-label="Search vial inventory" value={filters.q} onChange={setFilter("q")} /></label>
              <select className="form-select" aria-label="Filter by status" value={filters.status} onChange={setFilter("status")}>
                <option value="">All statuses</option>{statuses.map(status => <option key={status} value={status}>{statusLabel(status)}</option>)}
              </select>
              <select className="form-select" aria-label="Filter by blood group" value={filters.bloodGroup} onChange={setFilter("bloodGroup")}>
                <option value="">All blood groups</option>{BLOOD_GROUPS.map(group => <option key={group} value={group}>{group}</option>)}
              </select>
              <select className="form-select" aria-label="Filter by stock type" value={filters.stockClassification} onChange={setFilter("stockClassification")}>
                <option value="">All stock types</option><option value="KARYOTYPE_TESTED">Karyotype tested</option><option value="NORMAL_STOCK">Normal stock</option><option value="__UNSPECIFIED__">Not specified</option>
              </select>
              <select className="form-select" aria-label="Filter by location" value={filters.location} onChange={setFilter("location")}>
                <option value="">All locations</option>{locations.map(location => <option key={location} value={location}>{location}</option>)}
              </select>
              <button className="btn btn-outline-secondary clear-inventory-filters" type="button" onClick={() => setFilters(EMPTY_FILTERS)}><Icon name="arrow-counterclockwise" className="me-1" />Clear</button>
            </div>
          </div>
          <div className={`inventory-table-wrap ${isHospital ? "is-hospital" : ceo ? "is-ceo" : superAdmin ? "is-bank-admin" : "is-bank"}`}>
            <DataTable headers={columns} empty={list.loading ? "Loading vials…" : "No vials match these filters."}>
              {isHospital ? hospitalRows.map(({ key, vial, vials }) => (
                <tr key={key}>
                  <td>{vial.donorManualId || vial.donorUhid ? <button type="button" className="btn btn-link p-0 nl-donor-id text-decoration-none" title="Open donor profile and reports" onClick={() => setDonorProfile(vial.donorManualId || vial.donorUhid)}><Icon name="lock-fill" />{vial.donorManualId || "—"}</button> : "—"}</td>
                  <td>{vial.donorUhid ? <IdTag value={vial.donorUhid} icon="fingerprint" /> : "—"}</td>
                  <td><span className="nl-pill nl-pill-normal" title={`Vial no. ${vials.map(item => vialNumber(item) || "—").join(", ")}`}>{vials.length} vial{vials.length === 1 ? "" : "s"}</span></td>
                  <td><BloodPill value={normalizeBloodGroup(vial.bloodGroup)} /></td><td><StockPill value={vial.stockClassification} /></td><td>{vial.currentLocation || "—"}</td><td><Badge status={vial.status} /></td>
                  <td>{vial.status === "UNUSED_AT_HOSPITAL" ? <button className="btn btn-sm btn-primary" type="button" onClick={() => setMapping(vial)}><Icon name="link-45deg" className="me-1" />{vials.length > 1 ? `Map ${vials.length} vials` : "Map vial"}</button> : <span className="text-secondary small">—</span>}</td>
                </tr>
              )) : list.records.map(vial => {
                const blood = <BloodPill value={normalizeBloodGroup(vial.bloodGroup)} />;
                const number = <span className="vial-number">{vialNumber(vial) || "—"}</span>;
                const stockType = <StockPill value={vial.stockClassification} />;
                if (ceo) return <tr key={vial.vialId}><td>{number}</td><td>{hospitalName(vial.hospitalId)}</td><td>{vial.centreId || "—"}</td><td>{blood}</td><td>{stockType}</td><td>{vial.currentLocation || "—"}</td><td><Badge status={vial.status} /></td></tr>;
                return (
                  <tr key={vial.vialId}>
                    <td>{String(displayBatchId(vial.batchId)).length > 24 ? <CompactId value={displayBatchId(vial.batchId)} kind="batch" /> : <IdTag value={displayBatchId(vial.batchId)} icon="layers" tone="slate" />}</td>
                    <td><span className="vial-number">{vialNumber(vial) || "—"}</span></td>
                    <td>{vial.donorManualId ? <span className="nl-donor-id"><Icon name="lock-fill" />{vial.donorManualId}</span> : "—"}</td>
                    <td><IdTag value={vial.donorUhid || vial.donorId} icon="fingerprint" /></td><td>{blood}</td>
                    <td>{stockType}</td><td>{vial.currentLocation || "—"}</td><td><Badge status={vial.status} /></td>
                    {superAdmin && (
                      <td>
                        <div className="d-flex align-items-center gap-2">
                          <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => setHistory(vial)}><Icon name="clock-history" className="me-1" />History</button>
                          <RecordActions label={`vial ${vialNumber(vial)} of batch ${displayBatchId(vial.batchId)}`} onEdit={() => records.open("editVial", vial)} onDelete={() => records.open("deleteVial", vial)} />
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </DataTable>
          </div>
          <div className="d-flex justify-content-between align-items-center p-3">
            <span className="small text-secondary">Search and filters apply across your access scope.</span>
            {list.hasMore
              ? <button className="btn btn-outline-primary" type="button" disabled={list.loadingMore} onClick={list.loadMore}>{list.loadingMore ? "Loading…" : `Load next ${list.pagination.limit}`}</button>
              : <span className="small text-secondary">All {list.pagination?.total ?? list.records.length} records loaded</span>}
          </div>
        </div>
        </>
      )}
      {records.element}
      {donorProfile && <HospitalDonorProfileModal donorKey={donorProfile} onClose={() => setDonorProfile("")} />}
      {mapping && <MapStockVialModal vial={mapping} user={user} onClose={() => setMapping(null)} onSaved={(coupleId, warning) => { setMapping(null); setMapped({ type: warning ? "warning" : "success", text: `Donor's vials mapped to couple case ${coupleId}. Full couple details are in the Couple cases tab.${warning ? ` ${warning}` : ""}` }); list.reload(); extras.reload(); }} />}
      {history && <VialHistoryModal vial={history} onClose={() => setHistory(null)} />}
    </>
  );
}
