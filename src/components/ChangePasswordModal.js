"use client";

import { useState } from "react";
import { Alert, Modal } from "@/components/ui";
import { apiRequest } from "@/lib/api";

// Lets the signed-in user replace their own password (opened from the header).
export function ChangePasswordModal({ onClose }) {
  const [form, setForm] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = name => event => setForm(current => ({ ...current, [name]: event.target.value }));

  const submit = async event => {
    event.preventDefault();
    if (saving) return;
    setError("");
    if (form.newPassword !== form.confirm) return setError("The two new passwords do not match.");
    setSaving(true);
    try {
      await apiRequest("/auth/change-password", { method: "POST", body: { currentPassword: form.currentPassword, newPassword: form.newPassword } });
      setDone(true);
    } catch (saveError) { setError(saveError.message); }
    finally { setSaving(false); }
  };

  if (done) {
    return (
      <Modal title="Change password" onClose={onClose} footer={<button className="btn btn-primary" type="button" onClick={onClose}>Done</button>}>
        <div className="alert alert-success mb-0">Your password has been changed. Use the new password next time you sign in.</div>
      </Modal>
    );
  }

  return (
    <Modal title="Change password" onClose={onClose} footer={<>
      <button className="btn btn-light" type="button" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" form="changePasswordForm" disabled={saving}>{saving ? "Saving…" : "Change password"}</button>
    </>}>
      <Alert message={error} />
      <form id="changePasswordForm" className="row g-3" onSubmit={submit}>
        <div className="col-12">
          <label className="form-label" htmlFor="currentPassword">Current password</label>
          <input className="form-control" id="currentPassword" type="password" autoComplete="current-password" required value={form.currentPassword} onChange={set("currentPassword")} />
        </div>
        <div className="col-md-6">
          <label className="form-label" htmlFor="newOwnPassword">New password</label>
          <input className="form-control" id="newOwnPassword" type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={form.newPassword} onChange={set("newPassword")} />
          <div className="form-text">At least 10 characters, with a letter and a number, not containing your login ID.</div>
        </div>
        <div className="col-md-6">
          <label className="form-label" htmlFor="confirmOwnPassword">Type the new password again</label>
          <input className="form-control" id="confirmOwnPassword" type="password" autoComplete="new-password" required minLength={10} maxLength={128} value={form.confirm} onChange={set("confirm")} />
        </div>
      </form>
    </Modal>
  );
}
