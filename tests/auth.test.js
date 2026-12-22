const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

const details = { fullName: 'Ayesha Rahman', department: 'CSE', batch: '221' };

describe('Accounts and profiles', () => {
  let app;

  before(async () => {
    await h.resetDatabase();
    app = h.makeApp();
  });
  after(() => h.closePool());

  test('creates an account only after the email is verified and details are given', async () => {
    const agent = h.request.agent(app);
    const email = h.emailFor('011221001');
    assert.deepEqual((await agent.get('/api/auth/signup')).body, { step: 'email' });

    const start = await agent
      .post('/api/auth/signup/start')
      .send({ email: ` ${email.toUpperCase()} `, password: h.PASSWORD, confirmPassword: h.PASSWORD });
    assert.equal(start.status, 201);
    assert.equal(start.body.email, email, 'email is normalised');
    const code = h.inbox.get(email);
    assert.match(code, /^\d{6}$/);
    assert.equal(JSON.stringify(start.body).includes(code), false, 'the code is only in the email');
    const status = (await agent.get('/api/auth/signup')).body;
    assert.equal(status.step, 'code');
    assert.ok(status.resendInSeconds > 0 && status.resendInSeconds <= 60);

    // Neither skipping verification nor logging in works yet.
    const early = await agent.post('/api/auth/signup/complete').send({ studentId: '011221001', ...details });
    assert.equal(early.status, 400);
    assert.equal(early.body.code, 'EMAIL_NOT_VERIFIED');
    assert.equal((await agent.get('/api/auth/me')).status, 401);

    assert.equal((await agent.post('/api/auth/signup/verify').send({ code })).status, 200);
    assert.deepEqual((await agent.get('/api/auth/signup')).body, { step: 'details', email });
    assert.equal((await agent.get('/api/auth/me')).status, 401, 'a verified email alone is not an account');
    assert.equal((await h.query('SELECT 1 FROM students')).rowCount, 0);

    const missing = await agent.post('/api/auth/signup/complete').send({ studentId: '011221001', fullName: 'Ayesha Rahman' });
    assert.equal(missing.status, 400);

    const res = await agent.post('/api/auth/signup/complete').send({ studentId: ' 011 221 001 ', ...details });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.studentId, '011221001', 'Student ID is normalised');
    assert.equal(res.body.user.email, email);
    assert.equal(res.body.user.profileComplete, true);
    assert.equal(/password/i.test(JSON.stringify(res.body)), false);

    const { rows } = await h.query('SELECT password_hash FROM students WHERE student_id = $1', ['011221001']);
    assert.match(rows[0].password_hash, /^\$2[aby]\$/, 'stored as a bcrypt hash');
    assert.equal((await h.query('SELECT 1 FROM pending_signups')).rowCount, 0, 'the pending sign-up is removed');

    const cookie = res.headers['set-cookie'].join(';');
    assert.match(cookie, /pm\.sid=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.equal((await agent.get('/api/auth/me')).body.user.studentId, '011221001');
  });

  test('accepts only addresses ending with .uiu.ac.bd', async () => {
    const start = (email) => h.request(app).post('/api/auth/signup/start').send({ email, password: h.PASSWORD, confirmPassword: h.PASSWORD });
    for (const email of [
      '',
      'someone@gmail.com',
      'someone@uiu.ac.bd',
      'someone@fakeuiu.ac.bd',
      'someone@bscse.uiu.ac.bd.evil.com',
      'someone@evil.com@bscse.uiu.ac.bd',
      'someone+2@bscse.uiu.ac.bd',
      'someone@.uiu.ac.bd',
      ['someone@gmail.com', 'x@bscse.uiu.ac.bd'],
    ]) {
      assert.equal((await start(email)).status, 400, String(email));
    }
    assert.equal((await start('teacher.name@cse.uiu.ac.bd')).status, 201);
  });

  test('validates the password', async () => {
    const send = (password, confirmPassword) =>
      h.request(app).post('/api/auth/signup/start').send({ email: 'pw@bscse.uiu.ac.bd', password, confirmPassword });
    assert.equal((await send('short', 'short')).status, 400);
    const mismatch = await send(h.PASSWORD, 'different123');
    assert.equal(mismatch.status, 400);
    assert.match(mismatch.body.error, /do not match/);
    assert.equal(h.inbox.has('pw@bscse.uiu.ac.bd'), false);
  });

  test('one account per email and per Student ID', async () => {
    const sameEmail = await h
      .request(app)
      .post('/api/auth/signup/start')
      .send({ email: h.emailFor('011221001'), password: h.PASSWORD, confirmPassword: h.PASSWORD });
    assert.equal(sameEmail.status, 409);
    assert.equal(sameEmail.body.code, 'EMAIL_TAKEN');

    const other = await h.verifyEmail(app, 'other@bscse.uiu.ac.bd');
    const sameId = await other.post('/api/auth/signup/complete').send({ studentId: '011221001', ...details });
    assert.equal(sameId.status, 409);
    assert.equal(sameId.body.code, 'STUDENT_ID_TAKEN');
    const badId = await other.post('/api/auth/signup/complete').send({ studentId: 'x!', ...details });
    assert.equal(badId.status, 400);
  });

  test('a code allows five attempts, even in parallel, and expires', async () => {
    const email = 'guess@bscse.uiu.ac.bd';
    const agent = h.request.agent(app);
    await agent.post('/api/auth/signup/start').send({ email, password: h.PASSWORD, confirmPassword: h.PASSWORD });
    const code = h.inbox.get(email);
    const wrong = code === '000000' ? '000001' : '000000';
    const guesses = await Promise.all(Array.from({ length: 8 }, () => agent.post('/api/auth/signup/verify').send({ code: wrong })));
    assert.equal(guesses.filter((r) => r.body.code === 'CODE_INVALID').length, 5);
    const locked = await agent.post('/api/auth/signup/verify').send({ code });
    assert.equal(locked.body.code, 'CODE_EXPIRED', 'the right code no longer works either');

    // Resending has a cooldown, then replaces the code.
    const tooSoon = await agent.post('/api/auth/signup/resend');
    assert.equal(tooSoon.status, 429);
    assert.equal(tooSoon.body.code, 'CODE_COOLDOWN');
    const skipCooldown = () => h.query("UPDATE pending_signups SET last_sent_at = now() - interval '61 seconds' WHERE email = $1", [email]);
    await skipCooldown();
    assert.equal((await agent.post('/api/auth/signup/resend')).status, 200);

    await h.query("UPDATE pending_signups SET code_expires_at = now() - interval '1 second' WHERE email = $1", [email]);
    assert.equal((await agent.post('/api/auth/signup/verify').send({ code: h.inbox.get(email) })).body.code, 'CODE_EXPIRED');

    // Five codes per hour, counted per address rather than per browser.
    for (let i = 0; i < 3; i += 1) {
      await skipCooldown();
      assert.equal((await agent.post('/api/auth/signup/resend')).status, 200);
    }
    await skipCooldown();
    const limited = await h.request(app).post('/api/auth/signup/start').send({ email, password: h.PASSWORD, confirmPassword: h.PASSWORD });
    assert.equal(limited.body.code, 'CODE_LIMIT');
    assert.equal((await agent.post('/api/auth/signup/verify').send({ code: h.inbox.get(email) })).status, 200);
  });

  test('a code works only in the browser that asked for it', async () => {
    const email = 'victim@bscse.uiu.ac.bd';
    const body = { email, password: h.PASSWORD, confirmPassword: h.PASSWORD };
    const owner = h.request.agent(app);
    await owner.post('/api/auth/signup/start').send(body);
    const ownerCode = h.inbox.get(email);
    await h.query("UPDATE pending_signups SET last_sent_at = now() - interval '61 seconds' WHERE email = $1", [email]);
    const attacker = h.request.agent(app);
    await attacker.post('/api/auth/signup/start').send({ email, password: 'attacker-pass', confirmPassword: 'attacker-pass' });

    assert.equal((await h.request(app).post('/api/auth/signup/verify').send({ code: ownerCode })).status, 410);
    assert.equal((await owner.post('/api/auth/signup/verify').send({ code: ownerCode })).status, 200);
    assert.equal((await owner.post('/api/auth/signup/complete').send({ studentId: '011221050', ...details })).status, 201);
    assert.equal((await h.request(app).post('/api/auth/login').send({ email, password: 'attacker-pass' })).status, 401);
    assert.equal((await h.request(app).post('/api/auth/login').send({ email, password: h.PASSWORD })).status, 200);
  });

  test('a failed email is reported and can be retried at once', async () => {
    let broken = true;
    const flaky = h.makeApp({
      mailer: {
        async sendVerificationCode() {
          if (broken) throw new Error('provider down');
        },
      },
    });
    const agent = h.request.agent(flaky);
    const body = { email: 'flaky@bscse.uiu.ac.bd', password: h.PASSWORD, confirmPassword: h.PASSWORD };
    const failed = await agent.post('/api/auth/signup/start').send(body);
    assert.equal(failed.status, 502);
    assert.equal(failed.body.code, 'EMAIL_FAILED');
    broken = false;
    assert.equal((await agent.post('/api/auth/signup/start').send(body)).status, 201);
  });

  test('an account from before email login is kept by proving its old password', async () => {
    const id = await h.insertOldAccount('011221060', 'old-password');
    const agent = await h.verifyEmail(app, h.emailFor('011221060'));
    const send = (extra) => agent.post('/api/auth/signup/complete').send({ studentId: '011221060', ...details, ...extra });

    assert.equal((await send()).body.code, 'OLD_PASSWORD_REQUIRED');
    assert.equal((await send({ currentPassword: 'not-the-one' })).body.code, 'OLD_PASSWORD_WRONG');
    const res = await send({ currentPassword: 'old-password' });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.id, id, 'same account, so groups and requests are kept');

    const login = (password) => h.request(app).post('/api/auth/login').send({ email: h.emailFor('011221060'), password });
    assert.equal((await login(h.PASSWORD)).status, 200);
    assert.equal((await login('old-password')).status, 401);
  });

  test('resets a forgotten password and logs out other devices', async () => {
    const student = await h.registerStudent(app, '011221070');
    const email = h.emailFor('011221070');
    h.inbox.delete(email);

    const agent = h.request.agent(app);
    const forgot = await agent.post('/api/auth/password/forgot').send({ email });
    assert.equal(forgot.status, 200);
    const code = h.inbox.get(email);
    assert.equal(JSON.stringify(forgot.body).includes(code), false);
    assert.equal((await agent.get('/api/auth/password/forgot')).body.step, 'code');
    assert.equal((await agent.post('/api/auth/password/forgot').send({ email })).body.code, 'CODE_COOLDOWN');

    const body = { code, password: 'brand-new-pass', confirmPassword: 'brand-new-pass' };
    assert.equal((await h.request(app).post('/api/auth/password/reset').send(body)).status, 410, 'only the browser that asked');
    const wrong = await agent.post('/api/auth/password/reset').send({ ...body, code: code === '000000' ? '000001' : '000000' });
    assert.equal(wrong.body.code, 'CODE_INVALID');
    assert.equal((await agent.post('/api/auth/password/reset').send({ ...body, confirmPassword: 'other-pass' })).status, 400);
    assert.equal((await student.get('/api/auth/me')).status, 200, 'nothing changed yet');

    const done = await agent.post('/api/auth/password/reset').send(body);
    assert.equal(done.status, 200);
    assert.equal(done.body.user.studentId, '011221070');
    assert.equal((await agent.get('/api/auth/me')).status, 200, 'logged in after the reset');
    assert.equal((await student.get('/api/auth/me')).status, 401, 'older sessions are ended');
    assert.equal((await h.query('SELECT 1 FROM password_resets WHERE email = $1', [email])).rowCount, 0);

    const login = (password) => h.request(app).post('/api/auth/login').send({ email, password });
    assert.equal((await login(h.PASSWORD)).status, 401);
    assert.equal((await login('brand-new-pass')).status, 200);
  });

  test('a reset code allows five attempts and ten requests a day', async () => {
    await h.registerStudent(app, '011221071');
    const email = h.emailFor('011221071');
    const agent = h.request.agent(app);
    await agent.post('/api/auth/password/forgot').send({ email });
    const code = h.inbox.get(email);
    const send = (value) =>
      agent.post('/api/auth/password/reset').send({ code: value, password: 'brand-new-pass', confirmPassword: 'brand-new-pass' });
    const wrong = code === '000000' ? '000001' : '000000';
    const guesses = await Promise.all(Array.from({ length: 8 }, () => send(wrong)));
    assert.equal(guesses.filter((r) => r.body.code === 'CODE_INVALID').length, 5);
    assert.equal((await send(code)).body.code, 'CODE_EXPIRED');

    await h.query("UPDATE password_resets SET codes_sent = 10, last_sent_at = now() - interval '2 hours' WHERE email = $1", [email]);
    const limited = await agent.post('/api/auth/password/forgot').send({ email });
    assert.equal(limited.status, 429);
    assert.match(limited.body.error, /tomorrow/);
  });

  test('a reset request does not reveal whether an account exists', async () => {
    const known = h.emailFor('011221071');
    const unknown = 'nobody@bscse.uiu.ac.bd';
    await h.query('DELETE FROM password_resets');
    const ask = (email) => h.request(app).post('/api/auth/password/forgot').send({ email });
    const [a, b] = [await ask(known), await ask(unknown)];
    assert.equal(a.status, b.status);
    assert.deepEqual({ ...a.body, email: '' }, { ...b.body, email: '' });
    assert.equal(h.inbox.has(unknown), false, 'no email is sent');
    assert.equal((await ask(unknown)).body.code, (await ask(known)).body.code, 'same cooldown');
    assert.equal((await ask('someone@gmail.com')).status, 400);
  });

  test('without email settings, codes are refused but login still works', async () => {
    const plain = h.makeApp({ mailer: null });
    const start = await h
      .request(plain)
      .post('/api/auth/signup/start')
      .send({ email: 'new@bscse.uiu.ac.bd', password: h.PASSWORD, confirmPassword: h.PASSWORD });
    assert.equal(start.status, 503);
    assert.equal((await h.request(plain).post('/api/auth/password/forgot').send({ email: h.emailFor('011221001') })).status, 503);
    const login = await h.request(plain).post('/api/auth/login').send({ email: h.emailFor('011221001'), password: h.PASSWORD });
    assert.equal(login.status, 200);
  });

  test('logs in with the correct password and rejects an incorrect one', async () => {
    const wrong = await h.request(app).post('/api/auth/login').send({ email: h.emailFor('011221001'), password: 'wrong-password' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error, 'Incorrect email or password.');

    const unknown = await h.request(app).post('/api/auth/login').send({ email: h.emailFor('999999999'), password: h.PASSWORD });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.error, 'Incorrect email or password.', 'same message for unknown emails');

    const agent = h.request.agent(app);
    const ok = await agent.post('/api/auth/login').send({ email: h.emailFor('011221001'), password: h.PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal((await agent.get('/api/auth/me')).status, 200);
  });

  test('logs out and ends the session', async () => {
    const agent = h.request.agent(app);
    await agent.post('/api/auth/login').send({ email: h.emailFor('011221001'), password: h.PASSWORD });
    const out = await agent.post('/api/auth/logout');
    assert.equal(out.status, 200);
    assert.equal((await agent.get('/api/auth/me')).status, 401);
  });

  test('edits the profile', async () => {
    const agent = h.request.agent(app);
    await agent.post('/api/auth/login').send({ email: h.emailFor('011221001'), password: h.PASSWORD });

    const missing = await agent.put('/api/profile').send({ fullName: 'Ayesha Rahman' });
    assert.equal(missing.status, 400);

    const done = await agent.put('/api/profile').send({ fullName: '  Ayesha   Rahman ', department: 'CSE', batch: '221' });
    assert.equal(done.status, 200);
    assert.equal(done.body.user.fullName, 'Ayesha Rahman');
    assert.equal(done.body.user.profileComplete, true);

    const edited = await agent.put('/api/profile').send({ fullName: 'Ayesha R.', department: 'Data Science', batch: '222' });
    assert.equal(edited.body.user.department, 'Data Science');
    assert.equal((await agent.get('/api/profile')).body.user.fullName, 'Ayesha R.');
  });

  test('protects API endpoints and requires a complete profile for group features', async () => {
    assert.equal((await h.request(app).get('/api/groups')).status, 401);
    assert.equal((await h.request(app).get('/api/notifications')).status, 401);
    assert.equal((await h.request(app).post('/api/groups').send({})).status, 401);

    // Accounts from before sign-up asked for these details can have an incomplete profile.
    const incomplete = await h.registerStudent(app, '011221002');
    await h.query("UPDATE students SET batch = NULL WHERE student_id = '011221002'");
    const res = await incomplete.get('/api/groups');
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'PROFILE_INCOMPLETE');
    // Profile itself and notifications remain available.
    assert.equal((await incomplete.get('/api/profile')).status, 200);
    assert.equal((await incomplete.get('/api/notifications')).status, 200);
  });

  test('redirects pages based on login state', async () => {
    const guest = await h.request(app).get('/dashboard');
    assert.equal(guest.status, 302);
    assert.match(guest.headers.location, /^\/login\?next=/);
    assert.equal((await h.request(app).get('/dashboard.html')).status, 302, 'direct .html access is also protected');

    const agent = h.request.agent(app);
    await agent.post('/api/auth/login').send({ email: h.emailFor('011221001'), password: h.PASSWORD });
    const loginPage = await agent.get('/login');
    assert.equal(loginPage.status, 302);
    assert.equal(loginPage.headers.location, '/dashboard');
    assert.equal((await agent.get('/dashboard')).status, 200);
  });

  test('blocks cross-site state-changing requests', async () => {
    const res = await h.request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: h.emailFor('011221001'), password: h.PASSWORD });
    assert.equal(res.status, 403);
  });
});
