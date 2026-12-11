import Link from "next/link";
import { LEGAL_INFO, isBlank } from "@/lib/legalInfo";

export const metadata = {
  title: "Privacy Policy | Parenthood ART Bank",
  description: "How Parenthood ART Bank collects, uses, protects and keeps personal data in its portal."
};

function Info({ value }) {
  return isBlank(value) ? <mark className="legal-blank">{value}</mark> : <>{value}</>;
}

function Mail({ value }) {
  return isBlank(value) ? <Info value={value} /> : <a href={`mailto:${value}`}>{value}</a>;
}

const SECTIONS = [
  ["who", "Who we are"],
  ["scope", "What this policy covers"],
  ["data", "Personal data we handle"],
  ["use", "Why we use it"],
  ["sharing", "Who can see it"],
  ["security", "How we protect it"],
  ["retention", "How long we keep it"],
  ["storage", "Cookies and browser storage"],
  ["rights", "Your rights"],
  ["grievance", "Grievance Officer and contact"],
  ["changes", "Changes to this policy"]
];

export default function PrivacyPolicyPage() {
  const info = LEGAL_INFO;
  return (
    <main className="legal-page">
      <header className="legal-header">
        <Link href="/login" className="legal-brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/assets/images/parenthood-art-bank-logo1.png" alt="" />
          <span>Parenthood <b>ART Bank</b></span>
        </Link>
        <Link href="/login" className="btn btn-sm btn-outline-primary">Sign in</Link>
      </header>

      <article className="legal-card">
        <p className="legal-kicker">Legal</p>
        <h1>Privacy Policy</h1>
        <p className="legal-updated">Last updated: {info.lastUpdated}</p>

        <nav className="legal-toc" aria-label="Contents">
          <ol>{SECTIONS.map(([id, label]) => <li key={id}><a href={`#${id}`}>{label}</a></li>)}</ol>
        </nav>

        <section id="who">
          <h2>1. Who we are</h2>
          <p>
            The Parenthood ART Bank portal (parenthoodartbank.com) is run by <Info value={info.organisation} />,
            an Assisted Reproductive Technology (ART) bank registered under the Assisted Reproductive Technology
            (Regulation) Act, 2021 (registration number: <Info value={info.registrationNumber} />),
            with its registered address at <Info value={info.address} />.
          </p>
          <p>
            For the personal data described here we act as the <b>Data Fiduciary</b> under India&apos;s Digital
            Personal Data Protection Act, 2023 (&quot;DPDP Act&quot;).
          </p>
        </section>

        <section id="scope">
          <h2>2. What this policy covers</h2>
          <p>
            The portal is a private, invitation-only system. It is used by our ART bank staff and by the hospitals and
            ART clinics we supply, to keep the records the law requires: donor registration, collection batches,
            quarantine, vial stock, orders and dispatch, couple mapping and declarations. There is no public sign-up.
          </p>
          <p>This policy explains what personal data the portal holds, why, who can see it, how it is protected and what rights people have.</p>
        </section>

        <section id="data">
          <h2>3. Personal data we handle</h2>
          <h3>Portal users (staff, hospitals, clinic chains)</h3>
          <ul>
            <li>Name, login ID, role, and the hospital, centre or chain the account belongs to.</li>
            <li>An email address, if one is added, used only to send password-reset links.</li>
            <li>Password, stored only as a one-way encrypted hash. Nobody, including us, can read it.</li>
            <li>Sign-in times, the network (IP) address used, and a record of actions taken in the portal.</li>
          </ul>
          <h3>Donors</h3>
          <ul>
            <li>Name, UHID, donor ID, date of birth, blood group and marital status.</li>
            <li>Aadhaar number, of which only a masked form is shown, and a copy of the Aadhaar card.</li>
            <li>Screening and medical documents, collection dates, batch and vial details, and quarantine and release status.</li>
          </ul>
          <h3>Recipient couples (entered by hospitals)</h3>
          <ul>
            <li>The details a hospital records to map a vial to a couple, and the declarations and documents for that use.</li>
          </ul>
          <h3>Authorised signers</h3>
          <ul>
            <li>Name, designation and signature image, printed on declarations and letters.</li>
          </ul>
        </section>

        <section id="use">
          <h2>4. Why we use it</h2>
          <ul>
            <li>To meet our duties under the ART (Regulation) Act, 2021 and its Rules: keeping records, tracing every vial from donor to use, and keeping the required quarantine period.</li>
            <li>To supply hospitals and ART clinics, and to record orders, dispatch, receipt and use.</li>
            <li>To give each person only the access their role needs, and to keep accounts secure.</li>
            <li>To answer lawful requests from the National Registry, the National and State ART and Surrogacy Boards, and other authorities.</li>
          </ul>
          <p>
            We process this data to comply with the law and, for donors, on the basis of the written consent each donor
            gives before donating. We do not use it for advertising or marketing, we do not sell it, and we make no automated decisions about people.
          </p>
        </section>

        <section id="sharing">
          <h2>5. Who can see it</h2>
          <ul>
            <li><b>Our ART bank staff:</b> only what their role needs.</li>
            <li><b>Hospitals and ART clinics:</b> only the stock, orders and vials supplied to them, and the couples and declarations they enter themselves. As the law requires, donor identity is kept confidential from recipient couples.</li>
            <li><b>Clinic-chain heads (CEOs):</b> the stock, orders and dispatch status of hospitals linked to them. They cannot see patient, couple or declaration details.</li>
            <li><b>Authorities:</b> when the law requires it or on a lawful order.</li>
            <li><b>Service providers:</b> our server host (Hostinger), which stores the portal&apos;s data, and Google (Gmail), which delivers password-reset emails. They handle data only to run the portal, under our instructions.</li>
          </ul>
        </section>

        <section id="security">
          <h2>6. How we protect it</h2>
          <ul>
            <li>All traffic is encrypted (HTTPS).</li>
            <li>Uploaded documents are virus-scanned and stored encrypted, and can be opened only by allowed roles.</li>
            <li>Passwords are stored only as hashes. An account locks after 3 wrong passwords in a row.</li>
            <li>Access is by role, and important actions are written to an audit log that cannot be edited.</li>
            <li>Password-reset links work only once and expire after 30 minutes.</li>
          </ul>
          <p>
            No system is perfectly secure. If a personal data breach happens, we will inform the Data Protection Board of
            India and the people affected, as the DPDP Act requires.
          </p>
        </section>

        <section id="retention">
          <h2>7. How long we keep it</h2>
          <p>
            Donor, batch, vial and use records are kept for as long as the ART (Regulation) Act, 2021 and its Rules
            require, and are then handled as those Rules direct. Portal accounts are kept while they are in use, and
            audit records for as long as they are needed for legal and security purposes. Other personal data is deleted
            once it is no longer needed and no law requires us to keep it.
          </p>
        </section>

        <section id="storage">
          <h2>8. Cookies and browser storage</h2>
          <p>
            The portal uses no advertising or analytics cookies, and no tracking. Your browser stores a sign-in token
            only for the current browser session, and remembers basic account details (name and role) so pages can load.
            Signing out removes them. Page styles and icons are loaded from the jsDelivr content network, which sees
            your network address when it serves them.
          </p>
        </section>

        <section id="rights">
          <h2>9. Your rights</h2>
          <p>Under the DPDP Act you can ask us:</p>
          <ul>
            <li>for a summary of your personal data that we process, and who we have shared it with;</li>
            <li>to correct, complete or update your data;</li>
            <li>to erase your data, unless the law requires us to keep it, as the ART (Regulation) Act does for donor and vial records;</li>
            <li>to withdraw consent you gave, which does not affect processing already done or records the law requires us to keep;</li>
            <li>to name a person who can use these rights for you if you die or cannot act;</li>
            <li>to resolve a complaint about how we handle your data.</li>
          </ul>
          <p>
            Contact our Grievance Officer (below). We will reply within 30 days. If you are not satisfied with the reply,
            you can complain to the Data Protection Board of India.
          </p>
        </section>

        <section id="grievance">
          <h2>10. Grievance Officer and contact</h2>
          <dl className="legal-contact">
            <dt>Grievance Officer</dt><dd><Info value={info.grievanceOfficer} /></dd>
            <dt>Email</dt><dd><Mail value={info.grievanceEmail} /></dd>
            <dt>Phone</dt><dd>{isBlank(info.grievancePhone) ? <Info value={info.grievancePhone} /> : <a href={`tel:${info.grievancePhone.replace(/\s+/g, "")}`}>{info.grievancePhone}</a>}</dd>
            <dt>Address</dt><dd><Info value={info.address} /></dd>
            <dt>General contact</dt><dd><Mail value={info.contactEmail} /></dd>
          </dl>
        </section>

        <section id="changes">
          <h2>11. Changes to this policy</h2>
          <p>
            We may update this policy when the law or the portal changes. The date at the top shows the latest version.
          </p>
        </section>
      </article>

      <footer className="legal-footer">© {new Date().getFullYear()} Parenthood ART Bank · <Link href="/login">Sign in</Link></footer>
    </main>
  );
}
