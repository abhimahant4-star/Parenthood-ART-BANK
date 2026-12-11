"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Icon } from "@/components/ui";
import { apiRequest } from "@/lib/api";

export default function ResetPasswordPage() {
  const [token, setToken] = useState(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);

  // The emailed link is /reset-password#token=...; the part after "#" never leaves the browser.
  // Read it once, then remove it from the address bar and history.
  useEffect(() => {
    const value = new URLSearchParams(window.location.hash.slice(1)).get("token") || "";
    if (value) window.history.replaceState(null, "", window.location.pathname);
    setToken(value);
  }, []);

  const submit = async event => {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (password !== confirm) return setError("The two passwords do not match.");
    setBusy(true);
    try {
      const result = await apiRequest("/auth/reset-password", { method: "POST", body: { token, password } });
      setDone(result.message);
    } catch (resetError) {
      setError(resetError.message);
    } finally {
      setBusy(false);
    }
  };

  if (token === null) return <AuthShell kicker="Password help" title="Choose a new password" intro="Loading…" />;

  if (!token) {
    return (
      <AuthShell kicker="Password help" title="Link not complete" intro="This page needs the full link from the password-reset email.">
        <div className="alert alert-warning">Open the link from the email again, or ask for a new one.</div>
        <Link className="btn btn-primary login-submit" href="/forgot-password"><span>Ask for a new link</span><Icon name="arrow-right" /></Link>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell kicker="Password help" title="Password changed" intro="You can now sign in with your new password.">
        <div className="alert alert-success" aria-live="polite">{done}</div>
        <Link className="btn btn-primary login-submit" href="/login"><span>Go to sign in</span><Icon name="arrow-right" /></Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell kicker="Password help" title="Choose a new password" intro="At least 10 characters, with a letter and a number, not containing your login ID.">
      <form onSubmit={submit}>
        <div className="login-field">
          <label className="form-label" htmlFor="newPassword">New password</label>
          <div className="login-password-wrap">
            <input className="form-control" id="newPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={10} maxLength={128} value={password} onChange={event => setPassword(event.target.value)} />
            <button className="login-password-toggle" type="button" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>
              <Icon name={showPassword ? "eye-slash" : "eye"} />
            </button>
          </div>
        </div>
        <div className="login-field">
          <label className="form-label" htmlFor="confirmPassword">Type it again</label>
          <input className="form-control" id="confirmPassword" type={showPassword ? "text" : "password"} autoComplete="new-password" required minLength={10} maxLength={128} value={confirm} onChange={event => setConfirm(event.target.value)} />
        </div>
        <div aria-live="polite">{error && <div className="alert alert-danger">{error}</div>}</div>
        {error && /not valid or has expired/.test(error) && <p className="small mb-3"><Link href="/forgot-password">Ask for a new link</Link></p>}
        <button className="btn btn-primary login-submit" disabled={busy}>
          {busy ? "Saving..." : <><span>Save new password</span><Icon name="check2" /></>}
        </button>
      </form>
    </AuthShell>
  );
}
