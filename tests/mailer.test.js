/** Sending codes through Gmail, against a local stand-in for its SMTP server. */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { createGmailMailer } = require('../src/services/mailer');

const SETTINGS = { gmailAppPassword: 'app-password', emailFrom: 'sender@gmail.com', emailFromName: 'ProjectMate' };

describe('Gmail mailer', () => {
  let smtp;
  let received;

  before(async () => {
    smtp = net.createServer((socket) => {
      const say = (line) => socket.write(`${line}\r\n`);
      let inMessage = false;
      let buffer = '';
      say('220 test');
      socket.on('error', () => {});
      socket.on('data', (chunk) => {
        buffer += chunk;
        let end;
        while ((end = buffer.indexOf('\r\n')) !== -1) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (inMessage) {
            if (line === '.') {
              inMessage = false;
              say('250 ok');
            } else received.message += `${line}\n`;
          } else if (line.startsWith('EHLO')) say('250-test\r\n250 AUTH PLAIN');
          else if (line.startsWith('AUTH PLAIN ')) {
            const [, user, pass] = Buffer.from(line.slice(11), 'base64').toString().split('\0');
            say(user === SETTINGS.emailFrom && pass === SETTINGS.gmailAppPassword ? '235 ok' : '535 bad credentials');
          } else if (line === 'DATA') {
            inMessage = true;
            say('354 go');
          } else {
            if (line.startsWith('RCPT')) received.to = line;
            say('250 ok');
          }
        }
      });
    });
    await new Promise((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  });

  after(() => smtp.close());

  const mailer = (settings = {}) => {
    received = { message: '', to: '' };
    return createGmailMailer({ ...SETTINGS, ...settings }, { host: '127.0.0.1', port: smtp.address().port, secure: false, ignoreTLS: true });
  };

  test('is off until both settings are present', () => {
    assert.equal(createGmailMailer({ ...SETTINGS, gmailAppPassword: '' }), null);
    assert.equal(createGmailMailer({ ...SETTINGS, emailFrom: '' }), null);
  });

  test('sends sign-up and reset codes from the Gmail address', async () => {
    await mailer().sendVerificationCode('a@bscse.uiu.ac.bd', '123456', 10);
    assert.match(received.to, /<a@bscse\.uiu\.ac\.bd>/);
    assert.match(received.message, /^From: ProjectMate <sender@gmail\.com>$/m);
    assert.match(received.message, /^Subject: 123456 is your ProjectMate verification code$/m);

    await mailer().sendPasswordResetCode('a@bscse.uiu.ac.bd', '654321', 10);
    assert.match(received.message, /^Subject: 654321 is your ProjectMate password reset code$/m);
  });

  test('fails when Gmail rejects the app password', async () => {
    await assert.rejects(mailer({ gmailAppPassword: 'wrong' }).sendVerificationCode('a@bscse.uiu.ac.bd', '123456', 10), /535/);
  });
});
