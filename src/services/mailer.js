/**
 * Outgoing email (verification codes only).
 *
 * Uses Brevo's HTTPS API rather than SMTP, because Render's free web services
 * block outbound SMTP ports.
 */
const API_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

function codeMessage(code, minutes) {
  return {
    subject: `${code} is your ProjectMate verification code`,
    textContent: [
      `Your ProjectMate verification code is ${code}.`,
      `It expires in ${minutes} minutes.`,
      'If you did not try to create a ProjectMate account, ignore this email and do not share the code.',
    ].join('\n\n'),
    htmlContent: `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#f7f8fa;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#202124">
<div style="max-width:420px;margin:0 auto;padding:28px;background:#ffffff;border-radius:16px">
<p style="margin:0 0 16px">Your ProjectMate verification code is</p>
<p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:6px">${code}</p>
<p style="margin:0 0 16px">It expires in ${minutes} minutes.</p>
<p style="margin:0;color:#737780;font-size:13px">If you did not try to create a ProjectMate account, ignore this email and do not share the code.</p>
</div></body></html>`,
  };
}

/** Sends real email. Returns null when email is not configured. */
function createBrevoMailer({ brevoApiKey, emailFrom, emailFromName }) {
  if (!brevoApiKey || !emailFrom) return null;
  return {
    async sendVerificationCode(email, code, minutes) {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'api-key': brevoApiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          sender: { email: emailFrom, name: emailFromName },
          to: [{ email }],
          ...codeMessage(code, minutes),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`Brevo responded ${response.status}: ${detail.slice(0, 300)}`);
      }
    },
  };
}

/** Local development without an email provider: print the code in the terminal. */
function createConsoleMailer() {
  return {
    async sendVerificationCode(email, code) {
      console.log(`[mailer] Verification code for ${email}: ${code}`);
    },
  };
}

module.exports = { createBrevoMailer, createConsoleMailer };
