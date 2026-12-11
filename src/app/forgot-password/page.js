"use client";

import { useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Icon } from "@/components/ui";
import { apiRequest } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await apiRequest("/auth/forgot-password", { method: "POST", body: { email: email.trim() } });
      setSent(result.message);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell kicker="Password help" title="Forgot password?" intro="Enter the email address saved on your account. We will send you a link to choose a new password.">
      {sent ? (
        <div aria-live="polite">
          <div className="alert alert-success">{sent}</div>
          <button className="btn btn-outline-primary w-100" type="button" onClick={() => { setSent(""); setEmail(""); }}>Use a different email</button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <div className="login-field">
            <label className="form-label" htmlFor="resetEmail">Email address</label>
            <input className="form-control" id="resetEmail" type="email" autoComplete="email" placeholder="name@example.com" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} />
          </div>
          <div aria-live="polite">{error && <div className="alert alert-danger">{error}</div>}</div>
          <button className="btn btn-primary login-submit" disabled={busy}>
            {busy ? "Sending..." : <><span>Send reset link</span><Icon name="envelope" /></>}
          </button>
          <p className="small text-secondary mt-3 mb-0">No email saved on your account? Ask a Super Admin to reset your password.</p>
        </form>
      )}
    </AuthShell>
  );
}
