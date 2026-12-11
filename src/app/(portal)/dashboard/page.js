"use client";

import Link from "next/link";
import { Inter } from "next/font/google";
import { useSession } from "@/components/SessionProvider";
import { DataTable, Icon, LoadErrors, useLoader } from "@/components/ui";
import { loadAll } from "@/lib/api";
import { RecordActions, useRecordModals } from "@/components/RecordActions";
import { VIAL_STATUS_LABELS, VIAL_STATUS_TONES, canOperateBank, displayBatchId, normalizeBloodGroup, roleLabel, vialNumber } from "@/lib/format";

// Inter (self-hosted by Next.js at build time) is used only in the dashboard welcome banner.
const heroFont = Inter({ subsets: ["latin"], display: "swap", variable: "--font-dash-hero" });

function jobsFor(role) {
  if (role === "HOSPITAL_USER") return { vials: "/vials", stock: "/stock", reports: "/reports", orders: "/orders", couples: "/couples", declarations: "/declarations" };
  if (role === "CHAIN_CEO") return { hospitals: "/hospitals", vials: "/vials", stock: "/stock", reports: "/reports" };
  return { donors: "/donors", batches: "/batches", vials: "/vials", stock: "/stock", reports: "/reports", orders: "/orders", declarations: "/declarations" };
}

function VialStatus({ status }) {
  return <span className={`activity-status ${VIAL_STATUS_TONES[status] || "gray"}`}><i />{VIAL_STATUS_LABELS[status] || "Status unavailable"}</span>;
}

// Vial IDs are internal and never shown: a vial is its batch or donor plus "Vial 1" / "Vial 2".
function VialRef({ vial, owner }) {
  const number = vialNumber(vial);
  return <span className="activity-id">{owner ? `${owner} · ` : ""}{number ? `Vial ${number}` : "Vial"}</span>;
}

function BloodGroup({ value }) {
  return <span className="blood-group-pill">{normalizeBloodGroup(value) || "—"}</span>;
}

function Shortcut({ href, icon, title, text, primary }) {
  return (
    <Link href={href} className={`dashboard-action ${primary ? "primary" : ""}`}>
      <span className="dashboard-action-icon"><Icon name={icon} /></span>
      <span><strong>{title}</strong><small>{text}</small></span>
      <Icon name="arrow-up-right" className="action-arrow" />
    </Link>
  );
}

export default function DashboardPage() {
  const { user } = useSession();
  const { data, reload } = useLoader(() => loadAll(jobsFor(user.role)), [user.role]);
  const superAdmin = user.role === "SUPER_ADMIN";
  const records = useRecordModals(reload);
  const results = data?.results || {};
  const bank = canOperateBank(user), hospital = user.role === "HOSPITAL_USER", ceo = user.role === "CHAIN_CEO";

  const vials = results.vials?.data || [];
  const hospitals = results.hospitals?.data || [];
  const stockData = results.stock?.data;
  const stockByStatus = new Map((stockData?.byStatus || []).map(item => [item.status, item.count]));
  const statusCount = (...statuses) => statuses.reduce((total, status) => total + (stockByStatus.get(status) || 0), 0);
  const stockTotal = stockData?.total ?? vials.length;
  const summary = results.reports?.data?.summary || {};
  const orderCounts = new Map((results.orders?.summary?.byStatus || []).map(item => [item.status, item.count]));
  const pendingOrders = orderCounts.get("PENDING") || 0;
  const awaitingReceipt = orderCounts.get("DISPATCHED") || 0;
  const declarationSummary = results.declarations?.summary;
  const declarationCounts = new Map((declarationSummary?.byStatus || []).map(item => [item.status, item.count]));
  const releaseEligible = results.batches?.summary?.releaseEligible ?? 0;

  const stats = hospital ? [
    ["Unused stock", statusCount("UNUSED_AT_HOSPITAL"), "droplet", "vials", "Available at your centre"],
    ["Mapped / used", statusCount("MAPPED_USED"), "check-circle", "vials", "Assigned to couple cases"],
    ["Couple cases", summary.couples ?? (results.couples?.data || []).length, "people", "vials?tab=couples", "Cases in your centre"],
    ["Total in your stock", stockTotal, "box-seam", "vials", "Delivered by the ART Bank"]
  ] : ceo ? [
    ["Linked branches", hospitals.length, "hospital", "hospitals", "Hospital accounts connected to you"],
    ["Vials in scope", stockTotal, "droplet", "vials", "Across linked hospitals"],
    ["Unmapped stock", statusCount("UNUSED_AT_HOSPITAL"), "droplet", "vials", "At hospitals, not yet mapped"],
    ["Mapped / used", statusCount("MAPPED_USED"), "check-circle", "vials", "Mapped to couple cases"]
  ] : [
    ["Donor registry", summary.donors ?? (results.donors?.data || []).length, "people", "donors", "Registered donor records"],
    ["Collection batches", summary.batches ?? (results.batches?.data || []).length, "collection", "batches", "Recorded collections"],
    ["Total vials", stockTotal, "droplet", "vials", "Across current inventory"],
    ["In quarantine", statusCount("QUARANTINED"), "hourglass-split", "batches", "Awaiting release eligibility"],
    ["Available at bank", statusCount("RELEASED", "AVAILABLE_AT_ART_BANK"), "check-circle", "vials", "Ready for allocation"],
    ["At hospitals", statusCount("DISPATCHED", "UNUSED_AT_HOSPITAL"), "hospital", "vials", "In hospital custody"],
    ["Mapped / used", statusCount("MAPPED_USED"), "person-check", "vials", "Linked to couple cases"],
    ["Open orders", pendingOrders, "truck", "dispatch", "Waiting to be dispatched"]
  ];

  const pending = bank ? [
    ["Quarantine release reviews", releaseEligible, "batches", "hourglass-split"],
    ["Orders waiting to dispatch", pendingOrders, "dispatch", "truck"],
    ["Older shipments to mark delivered", awaitingReceipt, "dispatch", "box-seam"],
    ["Unsigned drafts", declarationCounts.get("DRAFT") ?? 0, "declarations", "file-earmark-text"]
  ] : hospital ? [
    ["Declarations awaiting signature", declarationSummary?.unsignedSubmitted ?? 0, "declarations", "pen"],
    ["Unused vials to map", statusCount("UNUSED_AT_HOSPITAL"), "vials", "droplet"]
  ] : [
    ["Unmapped vials at linked hospitals", statusCount("UNUSED_AT_HOSPITAL"), "vials", "droplet"],
    ["Mapped vials at linked hospitals", statusCount("MAPPED_USED"), "vials", "check-circle"]
  ];

  const mix = hospital ? [
    ["Unused hospital stock", statusCount("UNUSED_AT_HOSPITAL"), "hospital"], ["Mapped / used", statusCount("MAPPED_USED"), "used"]
  ] : ceo ? [
    ["Unmapped at hospitals", statusCount("UNUSED_AT_HOSPITAL"), "hospital"], ["Mapped / used", statusCount("MAPPED_USED"), "used"]
  ] : [
    ["At ART Bank", statusCount("RELEASED", "AVAILABLE_AT_ART_BANK"), "bank"], ["In quarantine", statusCount("QUARANTINED"), "quarantine"],
    ["At hospitals", statusCount("DISPATCHED", "UNUSED_AT_HOSPITAL"), "hospital"], ["Mapped / used", statusCount("MAPPED_USED"), "used"]
  ];
  const mixTotal = mix.reduce((sum, [, count]) => sum + count, 0);

  const hospitalName = id => hospitals.find(item => item.hospitalId === id)?.hospitalName || id || "—";
  const columns = hospital ? ["Donor ID / vial", "Blood group", "Current status"] : ceo ? ["Vial", "Hospital", "Centre", "Blood group", "Current status"] : ["Batch / vial", "Donor UHID", "Blood group", "Location", "Current status", ...(superAdmin ? ["Action"] : [])];
  const hour = new Date().getHours();
  const now = new Date();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const heroIntro = hospital ? "Your centre's stock, couple cases and declarations at a glance."
    : ceo ? "Stock, orders and dispatch across your linked hospitals."
      : "Live overview of donors, quarantine, stock and orders across the ART Bank.";
  const displayName = user.name || user.username || "there";
  // Long hospital names get a smaller size so they stay on one or two tidy lines.
  const nameSize = displayName.length > 48 ? "is-xlong" : displayName.length > 28 ? "is-long" : "";

  return (
    <>
      <section className={`dash-hero ${heroFont.variable}`}>
        <svg className="dash-hero-waves" viewBox="0 0 1200 200" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 150 C 260 95, 520 205, 820 140 S 1100 80, 1200 120 L1200 200 L0 200 Z" fill="rgba(255,255,255,.05)" />
          <path d="M0 165 C 300 115, 560 215, 860 150 S 1120 100, 1200 135" fill="none" stroke="rgba(237,23,99,.75)" strokeWidth="3" />
          <path d="M0 182 C 320 140, 600 220, 900 168 S 1130 128, 1200 152" fill="none" stroke="rgba(89,190,255,.45)" strokeWidth="2" />
        </svg>
        <div className="dash-hero-main">
          <span className="dash-hero-chip"><span className="dash-hero-pulse" aria-hidden="true" />{roleLabel(user.role)} workspace</span>
          <p className="dash-hero-greet">{greeting},</p>
          <h1 className={`dash-hero-name ${nameSize}`} title={displayName}>{displayName}</h1>
          <p className="dash-hero-intro">{heroIntro}</p>
        </div>
        <div className="dash-hero-date" aria-label={now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}>
          <span className="dash-hero-day" aria-hidden="true">{String(now.getDate()).padStart(2, "0")}</span>
          <span className="dash-hero-month" aria-hidden="true">
            <strong>{now.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</strong>
            <small>{now.toLocaleDateString("en-IN", { weekday: "long" })}</small>
          </span>
        </div>
      </section>
      <LoadErrors errors={data?.errors} />
      {ceo && data && !hospitals.length && (
        <div className="alert alert-info border-0 shadow-sm"><strong>No hospitals are linked to this CEO account.</strong> Ask a Super Admin to connect a hospital account.</div>
      )}
      <div className="dashboard-stats" style={{ "--stat-count": stats.length }}>
        {stats.map(([label, count, icon, target, hint], index) => (
          <Link key={label} href={`/${target}`} className={`dashboard-stat tone-${index % 4}`}>
            <span className="dashboard-stat-icon"><Icon name={icon} /></span>
            <span className="dashboard-stat-arrow"><Icon name="arrow-up-right" /></span>
            <span className="dashboard-stat-value">{count}</span>
            <span className="dashboard-stat-label">{label}</span>
            <span className="dashboard-stat-hint">{hint}</span>
          </Link>
        ))}
      </div>
      <div className="dashboard-main-grid">
        <section className="dashboard-panel activity-panel">
          <div className="dashboard-panel-head">
            <div><div className="panel-kicker">INVENTORY</div><h2>Recent stock activity</h2><p>Latest vial records in your role scope</p></div>
            <Link className="btn btn-light dashboard-view-all" href="/vials">View inventory <Icon name="arrow-right" /></Link>
          </div>
          <div className="dashboard-table-wrap">
            <DataTable headers={columns} empty={ceo ? "No vial activity is available for linked hospitals." : "No vial activity is available yet."}>
              {vials.slice(0, 8).map(vial => (
                <tr key={vial.vialId}>
                  {hospital ? (
                    <><td><VialRef vial={vial} owner={vial.donorManualId || vial.donorUhid} /></td><td><BloodGroup value={vial.bloodGroup} /></td></>
                  ) : ceo ? (
                    <><td><VialRef vial={vial} /></td><td>{hospitalName(vial.hospitalId)}</td><td>{vial.centreId || "—"}</td><td><BloodGroup value={vial.bloodGroup} /></td></>
                  ) : (
                    <>
                      <td><VialRef vial={vial} owner={displayBatchId(vial.batchId)} />{vial.donorManualId && <span className="activity-meta">Donor ID {vial.donorManualId}</span>}</td>
                      <td><span className="donor-uhid">{vial.donorUhid || vial.donorId || "—"}</span></td>
                      <td><BloodGroup value={vial.bloodGroup} /></td>
                      <td>{vial.currentLocation || "—"}</td>
                    </>
                  )}
                  <td><VialStatus status={vial.status} /></td>
                  {superAdmin && !hospital && !ceo && <td className="text-end"><RecordActions label={`vial ${vialNumber(vial)} of batch ${displayBatchId(vial.batchId)}`} onEdit={() => records.open("editVial", vial)} onDelete={() => records.open("deleteVial", vial)} /></td>}
                </tr>
              ))}
            </DataTable>
          </div>
          <div className="activity-footer">
            <span><Icon name="shield-check" /> Showing up to 8 recent records</span>
            <Link href="/vials">Open full inventory <Icon name="arrow-right" /></Link>
          </div>
        </section>
        <aside className="dashboard-side">
          <section className="dashboard-panel next-steps-panel">
            <div className="dashboard-panel-head compact"><div><div className="panel-kicker">WORKSPACE</div><h2>Next steps</h2><p>Shortcuts for your daily workflow</p></div></div>
            <div className="dashboard-actions">
              {bank ? (
                <>
                  <Shortcut primary href="/donors" icon="person-plus" title="Register donor" text="Add a donor to the registry" />
                  <Shortcut href="/batches" icon="box-seam" title="Create collection batch" text="Record collection and generate vials" />
                  <Shortcut href="/dispatch" icon="truck" title="Send stock to hospital" text="Dispatch vials straight into a hospital's stock" />
                </>
              ) : hospital ? (
                <>
                  <Shortcut primary href="/vials?tab=couples" icon="people" title="Open couple cases" text="Create, search and map in Stock & Couples" />
                  <Shortcut href="/vials" icon="droplet" title="My stock" text="Vials delivered by the ART Bank" />
                  <Shortcut href="/declarations" icon="file-earmark-text" title="Review declarations" text="Check documents awaiting signature" />
                </>
              ) : (
                <>
                  <Shortcut primary href="/vials" icon="droplet" title="Linked hospital stock" text="Mapped and unmapped vials by hospital and centre" />
                  <Shortcut href="/reports" icon="bar-chart-line" title="Export stock" text="Download linked hospital stock as CSV" />
                </>
              )}
            </div>
          </section>
          <section className="dashboard-panel pending-panel">
            <div className="dashboard-panel-head compact"><div><div className="panel-kicker">ATTENTION</div><h2>Pending actions</h2></div></div>
            <div className="pending-action-list">
              {pending.map(([label, count, target, icon]) => (
                <Link key={label} href={`/${target}`} className="pending-action">
                  <span className="pending-icon"><Icon name={icon} /></span><span>{label}</span><strong>{count}</strong><Icon name="chevron-right" />
                </Link>
              ))}
            </div>
          </section>
        </aside>
      </div>
      <section className="dashboard-panel mix-panel mix-strip">
        <div className="dashboard-panel-head compact">
          <div><div className="panel-kicker">{ceo ? "LINKED HOSPITAL STOCK" : "STOCK POSITION"}</div><h2>Inventory overview</h2></div>
          <div className="d-flex align-items-center gap-3">
            <span className="mix-total">{mixTotal} <small>vials</small></span>
            <Link className="mix-footer" href="/vials">{ceo ? "Explore linked stock" : "Explore vial inventory"} <Icon name="arrow-right" /></Link>
          </div>
        </div>
        <div className="mix-strip-grid" style={{ "--mix-count": mix.length }}>
          {mix.map(([label, count, tone]) => {
            const percent = mixTotal ? Math.round(count / mixTotal * 100) : 0;
            return (
              <div className="mix-tile" key={label}>
                <div className="mix-label"><span>{label}</span><small>{percent}%</small></div>
                <strong className="mix-count">{count}</strong>
                <div className="mix-track"><span className={tone} style={{ width: `${percent}%` }} /></div>
              </div>
            );
          })}
        </div>
      </section>
      {records.element}
    </>
  );
}
