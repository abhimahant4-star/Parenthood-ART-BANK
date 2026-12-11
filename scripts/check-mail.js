// Checks the email settings (SMTP_*) and optionally sends a test email.
//   npm run mail:check                       -> only checks the login with the mail server
//   npm run mail:check -- someone@example.com -> also sends a test email to that address
require("dotenv").config({ path: process.env.NODE_ENV === "production" ? ".env.production" : ".env.local" });

const { isMailConfigured, verifyMail, sendMail } = require("../src/server/services/mailService");

(async () => {
  if (!isMailConfigured()) {
    console.error("Email is not set up: add SMTP_HOST, SMTP_PORT, SMTP_USER and SMTP_PASS to the env file.");
    process.exitCode = 1;
    return;
  }
  await verifyMail();
  console.log(`Signed in to ${process.env.SMTP_HOST} as ${process.env.SMTP_USER}.`);
  const to = process.argv[2];
  if (to) {
    await sendMail({ to, subject: "Parenthood ART Bank: test email", text: "Email from the Parenthood ART Bank portal is working.", html: "<p>Email from the Parenthood ART Bank portal is working.</p>" });
    console.log(`Test email sent to ${to}.`);
  }
})().catch(error => {
  const hint = error?.responseCode === 535 || /auth/i.test(error?.message || "")
    ? " Gmail refused the login: SMTP_PASS must be a 16-letter App Password, and 2-Step Verification must be on."
    : "";
  console.error(`Email check failed: ${error?.message || error}.${hint}`);
  process.exitCode = 1;
});
