"use client";

import { useState } from "react";
import { Alert, Badge, DataTable, Field, IdTag, LoadMore, Modal, PageTitle, useLoader, usePagedList } from "@/components/ui";
import { DeleteRecordModal } from "@/components/RecordActions";
import { useSession } from "@/components/SessionProvider";
import { apiRequest } from "@/lib/api";
import { roleLabel } from "@/lib/format";

const CREATE_ROLES = ["SUPER_ADMIN", "ART_BANK_ADMIN", "ART_BANK_STAFF", "CHAIN_CEO"];

function scopeIdPreview(prefix, name) {
  const slug = String(name || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug ? `${prefix}-${slug}` : "";
}

function HospitalRegistrationModal({ ceos, onClose, onDone }) {
  const [form, setForm] = useState({ hospitalName: "", username: "", password: "", email: "", ceo: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  const submit = async event => {
    event.preventDefault();
    if (saving) return;
    setError("");
    if (!form.ceo) return setError("Choose whether this hospital should be connected to a CEO account.");
    setSaving(true);
    try {
      const saved = await apiRequest("/users/hospital-registration", { method: "POST", body: { hospitalName: form.hospitalName.trim(), username: form.username.trim(), password: form.password, email: form.email.trim(), linkedCeoId: form.ceo === "NONE" ? null : form.ceo } });
      const ceo = ceos.find(item => item._id === form.ceo);
      setResult({ ...saved.data, ceoLabel: ceo ? `${ceo.name || ceo.username} (${ceo.username})` : "Not linked" });
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  };

  if (result) {
    return (
      <Modal title="Register hospital" onClose={onDone} footer={<button className="btn btn-primary" type="button" onClick={onDone}>Done</button>}>
        <div className="alert alert-success">Hospital account registered successfully.</div>
        <dl className="row">
          <dt className="col-sm-4">Hospital</dt><dd className="col-sm-8">{result.hospitalName}</dd>
          <dt className="col-sm-4">Username / Login ID / Hospital ID</dt><dd className="col-sm-8"><code>{result.username}</code></dd>
          <dt className="col-sm-4">Email</dt><dd className="col-sm-8">{result.email || "Not added"}</dd>
          <dt className="col-sm-4">Centre ID</dt><dd className="col-sm-8"><code>{result.centreId}</code></dd>
          <dt className="col-sm-4">CEO connection</dt><dd className="col-sm-8">{result.ceoLabel}</dd>
        </dl>
        <p className="small text-secondary mb-0">Use this username as the hospital&apos;s Login ID and Hospital ID. The Centre ID is based on the username.</p>
      </Modal>
    );
  }

  const fieldProps = { form, setForm, col: "col-12" };
  return (
    <Modal title="Register hospital" onClose={onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" form="hospitalRegistrationForm" disabled={saving}>{saving ? "Saving…" : "Register hospital"}</button>
    </>}>
      <Alert message={error} />
      <form id="hospitalRegistrationForm" className="row g-3" onSubmit={submit}>
        <Field {...fieldProps} label="Hospital name" name="hospitalName" maxLength={160} required />
        <Field {...fieldProps} label="Username / Hospital ID (Login ID)" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} minLength={3} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,63}" title="Use 3-64 letters, numbers, dots, underscores or hyphens; start with a letter or number." required />
        <Field {...fieldProps} label="Password" name="password" type="password" autoComplete="new-password" required minLength={10} maxLength={128} hint="At least 10 characters, with a letter and a number, not containing the username." />
        <Field {...fieldProps} label="Email (optional)" name="email" type="email" autoComplete="off" maxLength={254} hint="Used only to send a password-reset link when the hospital forgets its password." />
        <Field {...fieldProps} label="Connect to a CEO account?" name="ceo" required hint="When connected, only the selected CEO can view this hospital's name, stock, orders and dispatch status. Patient, couple and declaration details remain private." choices={[{ value: "", label: "Choose whether to connect" }, { value: "NONE", label: "Do not connect to a CEO" }, ...ceos.map(ceo => ({ value: ceo._id, label: `${ceo.name || ceo.username} (${ceo.username})` }))]} />
      </form>
      <p className="small text-secondary mt-3">The username is also the hospital&apos;s Login ID and Hospital ID. Centre ID is generated from the username (CENTRE-&lt;username&gt;). Duplicate usernames and hospital names are rejected.</p>
    </Modal>
  );
}

function UserModal({ existing, hospitals, ceos = [], onClose, onSaved }) {
  const editing = Boolean(existing);
  const legacyScope = editing && (!existing.hospitalName || !existing.centreName);
  const [form, setForm] = useState({
    name: existing?.name || "", username: existing?.username || "", email: existing?.email || "", password: "", role: existing?.role || "",
    hospitalName: existing?.hospitalName || "", centreName: existing?.centreName || "", chainId: existing?.chainId || "",
    linkedCeoId: existing?.linkedCeoId || ""
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const hospitalUser = form.role === "HOSPITAL_USER";
  const keepingLegacyScope = legacyScope && !form.hospitalName.trim() && !form.centreName.trim();
  const knownHospital = hospitals.find(item => (item.hospitalName || item.name).toLowerCase() === form.hospitalName.trim().toLowerCase());
  const centres = knownHospital?.centres || [];
  const knownCentre = centres.find(item => (item.centreName || item.name).toLowerCase() === form.centreName.trim().toLowerCase());
  const hospitalIdPreview = form.hospitalName.trim() ? knownHospital?.hospitalId || scopeIdPreview("HOSP", form.hospitalName) : existing?.hospitalId || "";
  const centreIdPreview = form.centreName.trim() ? knownCentre?.centreId || scopeIdPreview("CENTRE", form.centreName) : existing?.centreId || "";

  const submit = async event => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    // When editing, send the hospital and centre only if they changed, so saving a CEO link
    // or name never re-derives (and moves) an existing hospital's ID.
    const scopeUnchanged = editing && form.hospitalName.trim() === (existing.hospitalName || "") && form.centreName.trim() === (existing.centreName || "");
    const sendScope = hospitalUser && !scopeUnchanged;
    const body = {
      name: form.name.trim(), role: form.role, email: form.email.trim(),
      hospitalId: sendScope && keepingLegacyScope ? hospitalIdPreview : undefined,
      centreId: sendScope && keepingLegacyScope ? centreIdPreview : undefined,
      hospitalName: sendScope && !keepingLegacyScope ? form.hospitalName.trim() : undefined,
      centreName: sendScope && !keepingLegacyScope ? form.centreName.trim() : undefined,
      chainId: form.role === "CHAIN_CEO" ? form.chainId.trim() : undefined,
      linkedCeoId: editing && hospitalUser ? form.linkedCeoId : undefined
    };
    try {
      if (editing) await apiRequest(`/users/${encodeURIComponent(existing._id)}`, { method: "PUT", body });
      else await apiRequest("/users", { method: "POST", body: { ...body, username: form.username.trim(), password: form.password } });
      onSaved();
    } catch (saveError) { setError(saveError.message); setSaving(false); }
  };

  const roles = editing ? [...CREATE_ROLES, "HOSPITAL_USER"] : CREATE_ROLES;
  const fieldProps = { form, setForm };
  const scopeRequired = hospitalUser && !keepingLegacyScope;
  return (
    <Modal title={editing ? (hospitalUser ? "Edit hospital user" : "Edit user") : "Create user"} onClose={onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" form="userForm" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Create account"}</button>
    </>}>
      <Alert message={error} />
      <form id="userForm" className="row g-3" onSubmit={submit}>
        <Field {...fieldProps} label="Full name" name="name" required />
        <Field {...fieldProps} label="Username" name="username" required disabled={editing} />
        <Field {...fieldProps} label="Email (optional)" name="email" type="email" autoComplete="off" maxLength={254} hint="Used only to send a password-reset link. Each account needs its own email." />
        {!editing && <Field {...fieldProps} label="Temporary password" name="password" type="password" required autoComplete="new-password" minLength={10} maxLength={128} hint="At least 10 characters, with a letter and a number, not containing the username." />}
        <Field {...fieldProps} label="Role" name="role" required disabled={editing} choices={[{ value: "", label: "Select role" }, ...roles.map(value => ({ value, label: roleLabel(value) }))]} />
        {hospitalUser && <>
        <div className="col-md-6">
          <label className="form-label" htmlFor="userHospital">Full hospital name</label>
          <input className="form-control" id="userHospital" list="knownHospitals" autoComplete="off" required={scopeRequired} value={form.hospitalName} onChange={event => setForm(current => ({ ...current, hospitalName: event.target.value }))} />
          <datalist id="knownHospitals">{hospitals.map(item => <option key={item.hospitalId} value={item.hospitalName || item.name} />)}</datalist>
          <label className="form-label mt-2" htmlFor="userHospitalId">Assigned Hospital ID</label>
          <input className="form-control" id="userHospitalId" readOnly value={hospitalIdPreview} />
        </div>
        <div className="col-md-6">
          <label className="form-label" htmlFor="userCentre">Full centre name</label>
          <input className="form-control" id="userCentre" list="knownCentres" autoComplete="off" required={scopeRequired} value={form.centreName} onChange={event => setForm(current => ({ ...current, centreName: event.target.value }))} />
          <datalist id="knownCentres">{centres.map(item => <option key={item.centreId} value={item.centreName || item.name} />)}</datalist>
          <label className="form-label mt-2" htmlFor="userCentreId">Assigned Centre ID</label>
          <input className="form-control" id="userCentreId" readOnly value={centreIdPreview} />
        </div>
        </>}
        {editing && hospitalUser ? (
          <Field {...fieldProps} label="Linked CEO" name="linkedCeoId" hint="The linked CEO can see this hospital's name, stock, orders and dispatch status. Patient, couple and declaration details stay private." choices={[
            { value: "", label: "Not linked to a CEO" },
            ...ceos.map(ceo => ({ value: ceo._id, label: `${ceo.name || ceo.username} (${ceo.username})` })),
            ...(form.linkedCeoId && !ceos.some(ceo => ceo._id === form.linkedCeoId) ? [{ value: form.linkedCeoId, label: "Inactive or removed CEO account" }] : [])
          ]} />
        ) : form.role === "CHAIN_CEO" ? <Field {...fieldProps} label="Chain ID" name="chainId" /> : null}
      </form>
      {hospitalUser && <p className="small text-secondary mt-3">Enter the full hospital and centre names. IDs are assigned automatically and shared by users with matching names. Legacy scopes remain unchanged until their names are recorded. Changing scope revokes this user&apos;s current session.</p>}
    </Modal>
  );
}

// A used account cannot be deleted: its records must keep their owner. Offer Deactivate instead.
function UsedAccountModal({ account, onClose, onDeactivate }) {
  return (
    <Modal title="This user cannot be deleted" onClose={onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={onClose}>Close</button>
      {account.active && <button className="btn btn-primary" type="button" onClick={onDeactivate}>Deactivate user</button>}
    </>}>
      <p><strong>{account.name || account.username}</strong> has already signed in, so the account must stay for the audit trail and past records.</p>
      <p className="mb-0">{account.active ? "Deactivate it instead: the user is signed out and can no longer sign in. You can activate it again later." : "It is already deactivated, so nobody can sign in with it."}</p>
    </Modal>
  );
}

export default function UsersPage() {
  const { user: signedIn } = useSession();
  const list = usePagedList("/users");
  const hospitals = useLoader(async () => (await apiRequest("/hospitals")).data || [], []);
  const ceos = useLoader(async () => (await apiRequest("/users/ceos")).data || [], []);
  const ceoName = id => {
    const ceo = (ceos.data || []).find(item => item._id === id);
    return ceo ? ceo.name || ceo.username : "Inactive CEO";
  };
  const [modal, setModal] = useState(null);
  const [message, setMessage] = useState("");

  const finish = () => { setModal(null); list.reload(); hospitals.reload(); ceos.reload(); };
  const registerHospital = async () => {
    setMessage("");
    try { setModal({ type: "hospital", ceos: (await apiRequest("/users/ceos")).data || [] }); }
    catch (error) { setMessage(error.message); }
  };
  const unlock = async account => {
    setMessage("");
    try {
      await apiRequest(`/users/${encodeURIComponent(account._id)}/unlock`, { method: "POST", body: {} });
      list.reload();
    } catch (error) { setMessage(error.message); }
  };
  const setActive = async (account, active) => {
    setMessage("");
    try {
      await apiRequest(`/users/${encodeURIComponent(account._id)}`, { method: "PUT", body: { active } });
      list.reload();
    } catch (error) { setMessage(error.message); }
  };

  return (
    <>
      <PageTitle count={list.pagination ? `${list.pagination.total} users` : undefined} title="User management" subtitle="Create accounts with explicit hospital and centre assignments" action={<div>
        <button className="btn btn-outline-primary me-2" type="button" onClick={registerHospital}>Register hospital</button>
        <button className="btn btn-primary" type="button" onClick={() => setModal({ type: "user" })}>Create user</button>
      </div>} />
      <Alert message={message || list.error || (ceos.error ? `Could not load CEO accounts: ${ceos.error}` : "")} />
      <div className="section-card">
        <DataTable headers={["Name", "Username", "Email", "Role", "Data scope", "Status", "Action"]} empty={list.loading ? "Loading users…" : "No records yet"}>
          {list.records.map(account => (
            <tr key={account._id}>
              <td className="fw-semibold">{account.name || ""}</td>
              <td><IdTag value={account.username} icon="person" tone="slate" /></td>
              <td>{account.email ? <span className="text-break">{account.email}</span> : <span className="text-secondary">Not added</span>}</td>
              <td><span className="nl-pill nl-pill-role">{roleLabel(account.role)}</span></td>
              <td>
                {account.hospitalId ? <span className="nl-mono">{account.hospitalId} / {account.centreId || "Unassigned"}</span> : <span className="text-secondary">{account.chainId || "Global"}</span>}
                {account.role === "HOSPITAL_USER" && <div className="nl-mono-muted mt-1">{account.linkedCeoId ? `Linked CEO: ${ceoName(account.linkedCeoId)}` : "No linked CEO"}</div>}
              </td>
              <td>
                <Badge status={account.active ? "ACTIVE" : "INACTIVE"} />
                {account.lockedUntil && new Date(account.lockedUntil) > new Date() && <div className="mt-1"><Badge status="BLOCKED" label={`Locked until ${new Date(account.lockedUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`} /></div>}
              </td>
              <td>
                <div className="d-flex flex-wrap gap-2">
                <button className="btn btn-sm btn-outline-primary" type="button" onClick={() => setModal({ type: "user", existing: account })}>Edit</button>
                {account.lockedUntil && new Date(account.lockedUntil) > new Date() && <button className="btn btn-sm btn-outline-danger" type="button" onClick={() => unlock(account)}>Unlock</button>}
                <button className="btn btn-sm btn-outline-secondary" type="button" onClick={() => setActive(account, !account.active)}>{account.active ? "Deactivate" : "Activate"}</button>
                {account.username !== signedIn?.username && <button className="btn btn-sm btn-outline-danger" type="button" aria-label={`Delete user ${account.username}`} onClick={() => setModal({ type: account.lastLoginAt ? "used" : "delete", account })}>Delete</button>}
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
        <LoadMore list={list} label="users" />
      </div>
      {modal?.type === "hospital" && <HospitalRegistrationModal ceos={modal.ceos} onClose={() => setModal(null)} onDone={finish} />}
      {modal?.type === "used" && <UsedAccountModal account={modal.account} onClose={() => setModal(null)} onDeactivate={() => { setModal(null); setActive(modal.account, false); }} />}
      {modal?.type === "delete" && <DeleteRecordModal kind="user" id={modal.account.username} path={`/users/${encodeURIComponent(modal.account._id)}`} consequence="The account is removed and its username and email can be used again." onClose={() => setModal(null)} onDeleted={finish} />}
      {modal?.type === "user" && <UserModal existing={modal.existing} hospitals={hospitals.data || []} ceos={ceos.data || []} onClose={() => setModal(null)} onSaved={finish} />}
    </>
  );
}
