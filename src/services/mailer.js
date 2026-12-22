/**
 * Outgoing email: sign-up and password reset codes.
 *
 * Gmail needs no domain of your own but uses SMTP, which some hosts (such as
 * Render's free plan) block. Brevo uses HTTPS and works anywhere, but needs a
 * domain you own. Gmail is used when both are configured.
 */
const nodemailer = require('nodemailer');

const API_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 10_000;

const PURPOSES = {
  signup: {
    label: 'Your ProjectMate verification code is',
    subject: (code) => `${code} is your ProjectMate verification code`,
    ignore: 'If you did not try to create a ProjectMate account, ignore this email and do not share the code.',
  },
  reset: {
    label: 'Your ProjectMate password reset code is',
    subject: (code) => `${code} is your ProjectMate password reset code`,
    ignore: 'If you did not ask to reset your password, ignore this email and do not share the code. Your password has not changed.',
  },
};

function codeMessage({ label, subject, ignore }, code, minutes) {
  return {
    subject: subject(code),
    textContent: [`${label} ${code}.`, `It expires in ${minutes} minutes.`, ignore].join('\n\n'),
    htmlContent: `<!doctype html><html><body style="margin:0;padding:32px 16px;background:#f7f8fa;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#202124">
<div style="max-width:420px;margin:0 auto;padding:28px;background:#ffffff;border-radius:16px">
<p style="margin:0 0 16px">${label}</p>
<p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:6px">${code}</p>
<p style="margin:0 0 16px">It expires in ${minutes} minutes.</p>
<p style="margin:0;color:#737780;font-size:13px">${ignore}</p>
</div></body></html>`,
  };
}

function codeMailer(send) {
  return {
    sendVerificationCode: (email, code, minutes) => send(email, codeMessage(PURPOSES.signup, code, minutes)),
    sendPasswordResetCode: (email, code, minutes) => send(email, codeMessage(PURPOSES.reset, code, minutes)),
  };
}

/** Sends from a Gmail account. Returns null when it is not configured. `server` is only overridden in tests. */
function createGmailMailer({ gmailAppPassword, emailFrom, emailFromName }, server = { host: 'smtp.gmail.com', port: 465, secure: true }) {
  if (!gmailAppPassword || !emailFrom) return null;
  const transport = nodemailer.createTransport({
    ...server,
    auth: { user: emailFrom, pass: gmailAppPassword },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
  return codeMailer((email, { subject, textContent, htmlContent }) =>
    transport.sendMail({
      from: { name: emailFromName, address: emailFrom },
      to: email,
      subject,
      text: textContent,
      html: htmlContent,
    })
  );
}

/** Sends through Brevo. Returns null when it is not configured. */
function createBrevoMailer({ brevoApiKey, emailFrom, emailFromName }) {
  if (!brevoApiKey || !emailFrom) return null;
  async function send(email, message) {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: { 'api-key': brevoApiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ sender: { email: emailFrom, name: emailFromName }, to: [{ email }], ...message }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(`Brevo responded ${response.status}: ${detail.slice(0, 300)}`);
    }
  }
  return codeMailer(send);
}

/** Local development without an email provider: print the code in the terminal. */
function createConsoleMailer() {
  return {
    async sendVerificationCode(email, code) {
      console.log(`[mailer] Verification code for ${email}: ${code}`);
    },
    async sendPasswordResetCode(email, code) {
      console.log(`[mailer] Password reset code for ${email}: ${code}`);
    },
  };
}

module.exports = { createGmailMailer, createBrevoMailer, createConsoleMailer };
