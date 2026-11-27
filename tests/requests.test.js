const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('Join requests and invitations', () => {
  let app, cat, alice, bob, carol, student;
  let dbmsA, dbmsB, sadGroup;

  before(async () => {
    await h.resetDatabase();
    app = h.makeApp();
    alice = await h.registerStudent(app, '011222001', { name: 'Alice Creator' });
    bob = await h.registerStudent(app, '011222002', { name: 'Bob Creator' });
    carol = await h.registerStudent(app, '011222003', { name: 'Carol Creator' });
    student = await h.registerStudent(app, '011222010', { name: 'Sami Student' });
    cat = await h.getCatalog(alice);
    dbmsA = await h.createGroup(alice, { groupName: 'DBMS A', courseId: cat.dbms.id, termId: cat.fall.id, maximumMembers: 3 });
    dbmsB = await h.createGroup(bob, { groupName: 'DBMS B', courseId: cat.dbms.id, termId: cat.fall.id, maximumMembers: 3 });
    sadGroup = await h.createGroup(carol, { groupName: 'SAD C', courseId: cat.sad.id, termId: cat.fall.id, maximumMembers: 3 });
  });
  after(() => h.closePool());

  test('a student requests to join and the creator is notified', async () => {
    const res = await student.post(`/api/groups/${dbmsA}/request`).send({ introductionMessage: 'I know SQL well.' });
    assert.equal(res.status, 201);
    assert.equal(res.body.request.status, 'pending');

    const notes = await h.notificationsOf(alice);
    const n = notes.find((x) => x.type === 'join_request_received');
    assert.ok(n);
    assert.match(n.message, /Sami Student \(011222010\) requested to join DBMS A/);
    assert.equal(n.link, `/group?id=${dbmsA}`);

    const incoming = await alice.get(`/api/groups/${dbmsA}/requests`);
    assert.equal(incoming.body.pending.length, 1);
    assert.equal(incoming.body.pending[0].requester.studentId, '011222010');
    assert.equal(incoming.body.pending[0].introductionMessage, 'I know SQL well.');
  });

  test('duplicate requests to the same group are rejected', async () => {
    const res = await student.post(`/api/groups/${dbmsA}/request`).send({});
    assert.equal(res.status, 409);
    assert.match(res.body.error, /already requested/);
  });

  test('a student may request several groups for the same course', async () => {
    const res = await student.post(`/api/groups/${dbmsB}/request`).send({});
    assert.equal(res.status, 201);
    const sad = await student.post(`/api/groups/${sadGroup}/request`).send({});
    assert.equal(sad.status, 201);
    const mine = await student.get('/api/my-requests');
    assert.equal(mine.body.pending.length, 3);
  });

  test('only the creator can approve or decline', async () => {
    const reqId = (await alice.get(`/api/groups/${dbmsA}/requests`)).body.pending[0].id;
    assert.equal((await bob.post(`/api/requests/${reqId}/approve`)).status, 403);
    assert.equal((await student.post(`/api/requests/${reqId}/approve`)).status, 403);
    assert.equal((await bob.post(`/api/requests/${reqId}/decline`)).status, 403);
  });

  test('creator declines a request and the student is notified', async () => {
    const other = await h.registerStudent(app, '011222011', { name: 'Declined Dan' });
    const r = await other.post(`/api/groups/${dbmsA}/request`).send({});
    const decline = await alice.post(`/api/requests/${r.body.request.id}/decline`);
    assert.equal(decline.status, 200);
    const notes = await h.notificationsOf(other);
    assert.ok(notes.some((n) => n.type === 'request_declined'));
    const again = await other.post(`/api/groups/${dbmsA}/request`).send({});
    assert.equal(again.status, 409, 'cannot spam a group that declined you');
  });

  test('approval creates an invitation that reserves a seat', async () => {
    const reqId = (await alice.get(`/api/groups/${dbmsA}/requests`)).body.pending.find((r) => r.requester.studentId === '011222010').id;
    const res = await alice.post(`/api/requests/${reqId}/approve`);
    assert.equal(res.status, 200);
    assert.equal(res.body.request.status, 'invited');
    const hours = (new Date(res.body.request.invitation_expires_at) - Date.now()) / 3_600_000;
    assert.ok(hours > 47 && hours <= 48, '48 hour expiry');

    const notes = await h.notificationsOf(student);
    const invite = notes.find((n) => n.type === 'request_approved');
    assert.equal(invite.message, 'You have been invited to join DBMS A. Accept the invitation to become a member.');

    const g = (await h.getGroup(alice, dbmsA)).body.group;
    assert.equal(g.memberCount, 1, 'not yet a member');
    assert.equal(g.reservedCount, 1);
    assert.equal(g.openSpots, 1);

    const mine = await student.get('/api/my-requests');
    assert.equal(mine.body.invitations.length, 1);
  });

  test('a student can decline an invitation, releasing the seat', async () => {
    // Bob approves too, then the student declines Bob's invitation.
    const reqId = (await bob.get(`/api/groups/${dbmsB}/requests`)).body.pending[0].id;
    await bob.post(`/api/requests/${reqId}/approve`);
    assert.equal((await h.getGroup(bob, dbmsB)).body.group.reservedCount, 1);

    const res = await student.post(`/api/invitations/${reqId}/decline`);
    assert.equal(res.status, 200);
    assert.equal((await h.getGroup(bob, dbmsB)).body.group.reservedCount, 0);
    const notes = await h.notificationsOf(bob);
    assert.ok(notes.some((n) => n.type === 'invitation_declined'));
  });

  test('accepting an invitation makes the student a member and cancels other same-course requests', async () => {
    // Another pending request for the same course + term, to verify it gets cancelled.
    const extra = await h.createGroup(carol, { groupName: 'DBMS C', courseId: cat.dbms.id, termId: cat.fall.id, maximumMembers: 4 });
    const pendingExtra = await student.post(`/api/groups/${extra}/request`).send({});
    assert.equal(pendingExtra.status, 201);

    const invitation = (await student.get('/api/my-requests')).body.invitations[0];
    const res = await student.post(`/api/invitations/${invitation.id}/accept`);
    assert.equal(res.status, 200);

    const g = (await h.getGroup(student, dbmsA)).body.group;
    assert.equal(g.viewer.isMember, true);
    assert.equal(g.memberCount, 2);
    assert.equal(g.reservedCount, 0);
    const me = g.members.find((x) => x.isYou);
    assert.equal(me.registered, true);

    const notes = await h.notificationsOf(alice);
    assert.ok(notes.some((n) => n.type === 'invitation_accepted'));

    const mine = (await student.get('/api/my-requests')).body;
    const extraReq = mine.previous.find((r) => r.group.id === extra);
    assert.equal(extraReq.status, 'cancelled', 'other same-course request cancelled');
    const sadReq = mine.pending.find((r) => r.group.id === sadGroup);
    assert.ok(sadReq, 'requests for other courses are preserved');

    const myGroups = (await student.get('/api/my-groups')).body.groups;
    assert.deepEqual(myGroups.map((x) => x.id), [dbmsA]);
  });

  test('a member cannot request or join another group for the same course and term', async () => {
    const res = await student.post(`/api/groups/${dbmsB}/request`).send({});
    assert.equal(res.status, 409);
    assert.match(res.body.error, /already in "DBMS A"/);
    const create = await h.createGroup(student, { courseId: cat.dbms.id, termId: cat.fall.id }, 409);
    assert.match(create.error, /already in/);
  });

  test('a student can be in groups for different courses at the same time', async () => {
    const reqId = (await student.get('/api/my-requests')).body.pending.find((r) => r.group.id === sadGroup).id;
    await carol.post(`/api/requests/${reqId}/approve`);
    const res = await student.post(`/api/invitations/${reqId}/accept`);
    assert.equal(res.status, 200);
    const myGroups = (await student.get('/api/my-groups')).body.groups;
    assert.equal(myGroups.length, 2);
  });

  test('a student can withdraw a pending request', async () => {
    const fresh = await h.registerStudent(app, '011222012');
    const r = await fresh.post(`/api/groups/${dbmsB}/request`).send({});
    const res = await fresh.post(`/api/requests/${r.body.request.id}/withdraw`);
    assert.equal(res.status, 200);
    const mine = (await fresh.get('/api/my-requests')).body;
    assert.equal(mine.pending.length, 0);
    assert.equal(mine.previous[0].status, 'withdrawn');
    // Cannot withdraw someone else's request.
    const r2 = await fresh.post(`/api/groups/${dbmsB}/request`).send({});
    assert.equal(r2.status, 201, 'can request again after withdrawing');
    assert.equal((await student.post(`/api/requests/${r2.body.request.id}/withdraw`)).status, 404);
  });

  test('an expired invitation releases its reserved seat', async () => {
    const late = await h.registerStudent(app, '011222013', { name: 'Late Larry' });
    const r = await late.post(`/api/groups/${dbmsB}/request`).send({});
    await bob.post(`/api/requests/${r.body.request.id}/approve`);
    assert.equal((await h.getGroup(bob, dbmsB)).body.group.reservedCount, 1);

    // Simulate 48 hours passing.
    await h.query(`UPDATE join_requests SET invitation_expires_at = now() - interval '1 minute' WHERE id = $1`, [r.body.request.id]);

    // Capacity is released immediately, even before the expiry job runs.
    assert.equal((await h.getGroup(bob, dbmsB)).body.group.reservedCount, 0);

    const accept = await late.post(`/api/invitations/${r.body.request.id}/accept`);
    assert.equal(accept.status, 410);

    const { expireInvitations } = require('../src/services/requests');
    const expired = await expireInvitations();
    assert.ok(expired >= 1);
    const mine = (await late.get('/api/my-requests')).body;
    assert.equal(mine.previous.find((x) => x.id === r.body.request.id).status, 'expired');
    assert.ok((await h.notificationsOf(late)).some((n) => n.type === 'invitation_expired'));
    assert.ok((await h.notificationsOf(bob)).some((n) => n.type === 'invitation_expired'));
  });

  test('creators cannot over-approve beyond capacity', async () => {
    // DBMS B: max 3, creator only. Approve two, a third must fail.
    const s1 = await h.registerStudent(app, '011222021');
    const s2 = await h.registerStudent(app, '011222022');
    const s3 = await h.registerStudent(app, '011222023');
    const ids = [];
    for (const s of [s1, s2, s3]) ids.push((await s.post(`/api/groups/${dbmsB}/request`).send({})).body.request.id);
    assert.equal((await bob.post(`/api/requests/${ids[0]}/approve`)).status, 200);
    assert.equal((await bob.post(`/api/requests/${ids[1]}/approve`)).status, 200);
    const third = await bob.post(`/api/requests/${ids[2]}/approve`);
    assert.equal(third.status, 409);
    assert.equal(third.body.code, 'GROUP_FULL');

    // With all seats reserved, the group disappears from listings and stops taking requests.
    const list = await s3.get(`/api/groups?courseId=${cat.dbms.id}&termId=${cat.fall.id}`);
    assert.ok(!list.body.groups.some((g) => g.id === dbmsB));
    const s4 = await h.registerStudent(app, '011222024');
    assert.equal((await s4.post(`/api/groups/${dbmsB}/request`).send({})).status, 409);
  });
});
