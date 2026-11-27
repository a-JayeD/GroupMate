const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('Accounts and profiles', () => {
  let app;

  before(async () => {
    await h.resetDatabase();
    app = h.makeApp();
  });
  after(() => h.closePool());

  test('registers a student, hashes the password and starts a session', async () => {
    const agent = h.request.agent(app);
    const res = await agent.post('/api/auth/register').send({ studentId: ' 011 221 001 ', password: h.PASSWORD, confirmPassword: h.PASSWORD });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.studentId, '011221001', 'Student ID is normalised');
    assert.equal(res.body.user.profileComplete, false);
    assert.equal(res.body.user.passwordHash, undefined);
    assert.equal(res.body.user.password_hash, undefined);

    const { rows } = await h.query('SELECT password_hash FROM students WHERE student_id = $1', ['011221001']);
    assert.match(rows[0].password_hash, /^\$2[aby]\$/, 'stored as a bcrypt hash');
    assert.notEqual(rows[0].password_hash, h.PASSWORD);

    const cookie = res.headers['set-cookie'].join(';');
    assert.match(cookie, /pm\.sid=/);
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);

    const me = await agent.get('/api/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.user.studentId, '011221001');
  });

  test('rejects a duplicate Student ID', async () => {
    const res = await h.request(app).post('/api/auth/register').send({ studentId: '011221001', password: h.PASSWORD, confirmPassword: h.PASSWORD });
    assert.equal(res.status, 409);
    assert.match(res.body.error, /already exists/);
  });

  test('validates registration input', async () => {
    const short = await h.request(app).post('/api/auth/register').send({ studentId: '011221999', password: 'short', confirmPassword: 'short' });
    assert.equal(short.status, 400);
    const mismatch = await h.request(app).post('/api/auth/register').send({ studentId: '011221999', password: h.PASSWORD, confirmPassword: 'different123' });
    assert.equal(mismatch.status, 400);
    assert.match(mismatch.body.error, /do not match/);
    const badId = await h.request(app).post('/api/auth/register').send({ studentId: 'x!', password: h.PASSWORD, confirmPassword: h.PASSWORD });
    assert.equal(badId.status, 400);
  });

  test('logs in with the correct password and rejects an incorrect one', async () => {
    const wrong = await h.request(app).post('/api/auth/login').send({ studentId: '011221001', password: 'wrong-password' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error, 'Incorrect Student ID or password.');

    const unknown = await h.request(app).post('/api/auth/login').send({ studentId: '999999999', password: h.PASSWORD });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.error, 'Incorrect Student ID or password.', 'same message for unknown IDs');

    const agent = h.request.agent(app);
    const ok = await agent.post('/api/auth/login').send({ studentId: '011221001', password: h.PASSWORD });
    assert.equal(ok.status, 200);
    assert.equal((await agent.get('/api/auth/me')).status, 200);
  });

  test('logs out and ends the session', async () => {
    const agent = h.request.agent(app);
    await agent.post('/api/auth/login').send({ studentId: '011221001', password: h.PASSWORD });
    const out = await agent.post('/api/auth/logout');
    assert.equal(out.status, 200);
    assert.equal((await agent.get('/api/auth/me')).status, 401);
  });

  test('completes and edits the profile', async () => {
    const agent = h.request.agent(app);
    await agent.post('/api/auth/login').send({ studentId: '011221001', password: h.PASSWORD });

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

    const incomplete = await h.registerStudent(app, '011221002', { completeProfile: false });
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
    await agent.post('/api/auth/login').send({ studentId: '011221001', password: h.PASSWORD });
    const loginPage = await agent.get('/login');
    assert.equal(loginPage.status, 302);
    assert.equal(loginPage.headers.location, '/dashboard');
    assert.equal((await agent.get('/dashboard')).status, 200);
  });

  test('blocks cross-site state-changing requests', async () => {
    const res = await h.request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ studentId: '011221001', password: h.PASSWORD });
    assert.equal(res.status, 403);
  });
});
