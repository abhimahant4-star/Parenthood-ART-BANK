import Link from "next/link";
import { Icon } from "@/components/ui";

// The sign-in look (brand panel + card) shared by the forgot-password and reset-password pages.
export function AuthShell({ kicker, title, intro, children }) {
  return (
    <main className="login-shell">
      <section className="login-brand-panel" aria-label="Parenthood ART Bank">
        <div className="login-brand-copy">
          <span className="login-brand-eyebrow"><Icon name="shield-check" /> Parenthood ART Bank</span>
          <h1>Care workflows,<br /><em>clearly connected.</em></h1>
          <p>Donor records, vial inventory and hospital coordination in one secure workspace.</p>
        </div>
      </section>
      <section className="login-form-wrap" aria-label={title}>
        <div className="login-card">
          <div className="login-card-kicker"><Icon name="key" /> {kicker}</div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="login-logo" src="/assets/images/parenthood-art-bank-logo1.png" alt="Parenthood ART Bank" />
          <h2>{title}</h2>
          <p className="login-intro">{intro}</p>
          {children}
          <div className="login-card-footer">
            <Link href="/login">Back to sign in</Link><span aria-hidden="true">·</span><Link href="/privacy-policy">Privacy Policy</Link>
          </div>
        </div>
      </section>
    </main>
  );
}
