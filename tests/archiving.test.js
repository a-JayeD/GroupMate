const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('Automatic and manual archiving', () => {
  let app, cat, creator;

  before(async () => {
    await h.resetDatabase();
    app = h.makeApp();
    creator = await h.registerStudent(app, '011224001', { name: 'Creator Khan' });
    cat = await h.getCatalog(creator);
  });
  after(() => h.closePool());

  test('a group that reaches maximum capacity is archived as FULL', async () => {
    const id = await h.createGroup(creator, { groupName: 'Almost Full', courseId: cat.dbms.id, termId: cat.fall.id, maximumMembers: 3 });
    const a = await h.registerStudent(app, '011224010');
    const b = await h.registerStudent(app, '011224011');
    const waiting = await h.registerStudent(app, '011224012');
    const pending = await waiting.post(`/api/groups/${id}/request`).send({});
    assert.equal(pending.status, 201);

    await h.joinViaInvitation(a, creator, id);
    let { rows } = await h.query('SELECT status FROM groups WHERE id = $1', [id]);
    assert.equal(rows[0].status, 'open');

    await h.joinViaInvitation(b, creator, id);
    ({ rows } = await h.query('SELECT status, archive_reason FROM groups WHERE id = $1', [id]));
    assert.equal(rows[0].status, 'archived');
    assert.equal(rows[0].archive_reason, 'FULL');

    // Not listed publicly any more, and no new requests.
    const list = await waiting.get(`/api/groups?courseId=${cat.dbms.id}`);
    assert.ok(!list.body.groups.some((g) => g.id === id));
    const late = await h.registerStudent(app, '011224013');
    assert.equal((await late.post(`/api/groups/${id}/request`).send({})).status, 409);

    // The pending requester was told the group closed.
    const mine = (await waiting.get('/api/my-requests')).body;
    assert.equal(mine.previous.find((r) => r.group.id === id).status, 'cancelled');

    // Existing members can still open it; outsiders cannot.
    assert.equal((await h.getGroup(a, id)).status, 200);
    assert.equal((await h.getGroup(creator, id)).body.group.status, 'archived');
    assert.equal((await h.getGroup(late, id)).status, 404);

    assert.ok((await h.notificationsOf(a)).some((n) => n.type === 'group_archived'));
  });

  test('adding manual members up to the maximum also archives as FULL', async () => {
    const id = await h.createGroup(creator, { groupName: 'Manual Fill', courseId: cat.sad.id, termId: cat.fall.id, maximumMembers: 2 });
    const res = await creator.post(`/api/groups/${id}/members`).send({ members: [{ name: 'Friend One', studentId: '011224900' }] });
    assert.equal(res.status, 201);
    assert.equal(res.body.archived, true);
    const { rows } = await h.query('SELECT archive_reason FROM groups WHERE id = $1', [id]);
    assert.equal(rows[0].archive_reason, 'FULL');
  });

  test('three unique reports archive a group; duplicates do not count', async () => {
    const id = await h.createGroup(creator, { groupName: 'Suspicious', courseId: cat.aoop.id, termId: cat.fall.id });
    const r1 = await h.registerStudent(app, '011224020');
    const r2 = await h.registerStudent(app, '011224021');
    const r3 = await h.registerStudent(app, '011224022');

    assert.equal((await creator.post(`/api/groups/${id}/report`).send({ reason: 'Spam' })).status, 400, 'cannot report own group');
    assert.equal((await r1.post(`/api/groups/${id}/report`).send({ reason: '' })).status, 400, 'reason required');

    assert.equal((await r1.post(`/api/groups/${id}/report`).send({ reason: 'Misleading information' })).status, 201);
    const dup = await r1.post(`/api/groups/${id}/report`).send({ reason: 'Again!' });
    assert.equal(dup.status, 409);
    assert.equal((await r2.post(`/api/groups/${id}/report`).send({ reason: 'Spam or fake group' })).status, 201);

    let { rows } = await h.query('SELECT status FROM groups WHERE id = $1', [id]);
    assert.equal(rows[0].status, 'open', 'two unique reports (plus a duplicate) do not archive');
    const count = await h.query('SELECT count(*)::int AS n FROM group_reports WHERE group_id = $1', [id]);
    assert.equal(count.rows[0].n, 2);

    const third = await r3.post(`/api/groups/${id}/report`).send({ reason: 'Inappropriate content' });
    assert.equal(third.status, 201);
    ({ rows } = await h.query('SELECT status, archive_reason FROM groups WHERE id = $1', [id]));
    assert.equal(rows[0].status, 'archived');
    assert.equal(rows[0].archive_reason, 'REPORT_THRESHOLD');

    const list = await r1.get(`/api/groups?courseId=${cat.aoop.id}`);
    assert.ok(!list.body.groups.some((g) => g.id === id));
    assert.equal((await h.getGroup(creator, id)).status, 200, 'still accessible to members');
  });

  test('the creator can archive manually; archived groups refuse requests and invitations', async () => {
    const id = await h.createGroup(creator, { groupName: 'Manual Archive', courseId: cat.fydp.id, termId: cat.fall.id });
    const s = await h.registerStudent(app, '011224030');
    const s2 = await h.registerStudent(app, '011224031');
    const pending = (await s.post(`/api/groups/${id}/request`).send({})).body.request.id;
    const toInvite = (await s2.post(`/api/groups/${id}/request`).send({})).body.request.id;
    await creator.post(`/api/requests/${toInvite}/approve`);

    assert.equal((await s.post(`/api/groups/${id}/archive`)).status, 403, 'only the creator');
    const res = await creator.post(`/api/groups/${id}/archive`);
    assert.equal(res.status, 200);
    assert.equal((await creator.post(`/api/groups/${id}/archive`)).status, 409);

    const { rows } = await h.query('SELECT status, archive_reason FROM groups WHERE id = $1', [id]);
    assert.equal(rows[0].archive_reason, 'MANUAL');
    const statuses = await h.query('SELECT id, status FROM join_requests WHERE group_id = $1 ORDER BY id', [id]);
    assert.deepEqual(statuses.rows.map((r) => r.status), ['cancelled', 'cancelled']);

    assert.equal((await s2.post(`/api/invitations/${toInvite}/accept`)).status, 409);
    assert.equal((await creator.post(`/api/requests/${pending}/approve`)).status, 409);
    assert.equal((await creator.post(`/api/groups/${id}/members`).send({ members: [{ name: 'Late Add', studentId: '011224999' }] })).status, 409);
    const after = await h.query('SELECT count(*)::int AS n FROM groups WHERE id = $1', [id]);
    assert.equal(after.rows[0].n, 1, 'group is never deleted');
  });
});
