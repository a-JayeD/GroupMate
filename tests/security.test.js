const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers');

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

describe('Privacy and security', () => {
  let app, cat, creator, member, stranger, groupId, uploads;

  before(async () => {
    await h.resetDatabase();
    // A fake storage adapter records uploads instead of calling Supabase.
    uploads = [];
    const fakeStorage = {
      async uploadProfilePicture(userId, buffer, type) {
        uploads.push({ userId, size: buffer.length, type });
        return `https://example.supabase.co/storage/v1/object/public/profile-pictures/students/${userId}/pic.${type.ext}`;
      },
      async removeByUrl() {},
    };
    app = h.makeApp({ storage: fakeStorage });
    creator = await h.registerStudent(app, '011226001', { name: 'Private Creator' });
    member = await h.registerStudent(app, '011226002', { name: 'Trusted Member' });
    stranger = await h.registerStudent(app, '011226003', { name: 'Curious Stranger' });
    cat = await h.getCatalog(creator);
    groupId = await h.createGroup(creator, {
      groupName: 'Private Group',
      courseId: cat.dbms.id,
      termId: cat.fall.id,
      projectIdea: 'TOP-SECRET-IDEA',
      whatsappNumber: '01999999999',
    });
    await h.joinViaInvitation(member, creator, groupId);
    await creator.post(`/api/groups/${groupId}/share-idea`).send({ shared: true });
  });
  after(() => h.closePool());

  test('unrelated students cannot see the private idea or WhatsApp number', async () => {
    const res = await h.getGroup(stranger, groupId);
    const body = JSON.stringify(res.body);
    assert.equal(body.includes('TOP-SECRET-IDEA'), false);
    assert.equal(body.includes('01999999999'), false);
    const listing = JSON.stringify((await stranger.get('/api/groups')).body);
    assert.equal(listing.includes('TOP-SECRET-IDEA'), false);
    assert.equal(listing.includes('01999999999'), false);

    const memberView = (await h.getGroup(member, groupId)).body.group;
    assert.equal(memberView.private.projectIdea, 'TOP-SECRET-IDEA');
  });

  test('a pending requester or invitee does not see private data', async () => {
    const r = await stranger.post(`/api/groups/${groupId}/request`).send({});
    await creator.post(`/api/requests/${r.body.request.id}/approve`);
    const body = JSON.stringify((await h.getGroup(stranger, groupId)).body);
    assert.equal(body.includes('TOP-SECRET-IDEA'), false);
    assert.equal(body.includes('01999999999'), false);
    await stranger.post(`/api/invitations/${r.body.request.id}/decline`);
  });

  test('only the creator manages requests; members cannot', async () => {
    assert.equal((await member.get(`/api/groups/${groupId}/requests`)).status, 403);
    assert.equal((await stranger.get(`/api/groups/${groupId}/requests`)).status, 403);
    // A student who declined an invitation is free to request again later.
    const r = await stranger.post(`/api/groups/${groupId}/request`).send({});
    assert.equal(r.status, 201);
    assert.equal((await member.post(`/api/requests/${r.body.request.id}/approve`)).status, 403);
    assert.equal((await member.post(`/api/requests/${r.body.request.id}/decline`)).status, 403);
    await stranger.post(`/api/requests/${r.body.request.id}/withdraw`);
  });

  test('students cannot modify someone else’s group or notifications by changing IDs', async () => {
    assert.equal((await stranger.put(`/api/groups/${groupId}`).send({ groupName: 'Mine now' })).status, 403);
    assert.equal((await member.put(`/api/groups/${groupId}`).send({ whatsappNumber: '0100000000' })).status, 403);
    assert.equal((await member.post(`/api/groups/${groupId}/archive`)).status, 403);

    const creatorNotes = await h.notificationsOf(creator);
    const res = await stranger.post(`/api/notifications/${creatorNotes[0].id}/read`);
    assert.equal(res.status, 404);
  });

  test('responses never include password hashes', async () => {
    const responses = [
      await creator.get('/api/auth/me'),
      await creator.get('/api/profile'),
      await h.getGroup(creator, groupId),
      await creator.get(`/api/groups/${groupId}/requests`),
      await creator.get('/api/groups'),
      await creator.get('/api/my-groups'),
    ];
    for (const res of responses) {
      const body = JSON.stringify(res.body);
      assert.equal(/password/i.test(body), false, res.req.path);
      assert.equal(/\$2[aby]\$/.test(body), false);
    }
  });

  test('public config exposes only safe values', async () => {
    const res = await h.request(app).get('/api/config');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), ['githubRepoUrl', 'invitationExpiryHours', 'maxUploadMb', 'reportThreshold']);
  });

  test('frontend files contain no credentials or database access', () => {
    const publicDir = path.join(__dirname, '..', 'public');
    for (const file of listFiles(publicDir).filter((f) => /\.(html|js|css)$/.test(f))) {
      const text = fs.readFileSync(file, 'utf8');
      assert.equal(/SERVICE_ROLE|service_role|DATABASE_URL|SESSION_SECRET|postgres(ql)?:\/\//.test(text), false, file);
      assert.equal(/eyJhbGciOi/.test(text), false, `${file} contains what looks like a JWT key`);
    }
  });

  test('security headers are set', async () => {
    const res = await h.request(app).get('/login');
    assert.match(res.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-powered-by'], undefined);
  });

  test('profile picture upload accepts real images only', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    const ok = await creator.post('/api/profile/picture').attach('picture', png, { filename: 'me.png', contentType: 'image/png' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.match(ok.body.user.profilePictureUrl, /^https:\/\/example\.supabase\.co\//);
    assert.equal(uploads.length, 1);

    const fake = await creator
      .post('/api/profile/picture')
      .attach('picture', Buffer.from('<script>alert(1)</script>'.repeat(4)), { filename: 'evil.png', contentType: 'image/png' });
    assert.equal(fake.status, 400, 'a non-image renamed to .png is rejected');

    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3 * 1024 * 1024)]);
    const tooBig = await creator.post('/api/profile/picture').attach('picture', big, { filename: 'big.jpg', contentType: 'image/jpeg' });
    assert.equal(tooBig.status, 400);
    assert.equal(uploads.length, 1);

    const removed = await creator.delete('/api/profile/picture');
    assert.equal(removed.body.user.profilePictureUrl, null);
  });

  test('uploads respond clearly when storage is not configured', async () => {
    const plainApp = h.makeApp();
    const agent = h.request.agent(plainApp);
    await agent.post('/api/auth/login').send({ email: h.emailFor('011226001'), password: h.PASSWORD });
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    const res = await agent.post('/api/profile/picture').attach('picture', png, { filename: 'me.png', contentType: 'image/png' });
    assert.equal(res.status, 503);
  });

  test('invalid IDs are rejected cleanly (no SQL errors)', async () => {
    assert.equal((await creator.get('/api/groups/abc')).status, 400);
    assert.equal((await creator.get("/api/groups/1;DROP TABLE students")).status, 400);
    assert.equal((await creator.get('/api/groups/999999')).status, 404);
    const injected = await creator.get(`/api/groups?courseId=${encodeURIComponent('1 OR 1=1')}`);
    assert.equal(injected.status, 400);
  });
});
