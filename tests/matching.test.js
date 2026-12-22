const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('Automatic Student ID matching', () => {
  let app, cat, creator, groupId;

  before(async () => {
    await h.resetDatabase();
    app = h.makeApp();
    creator = await h.registerStudent(app, '011223001', { name: 'Creator Chowdhury' });
    cat = await h.getCatalog(creator);
    groupId = await h.createGroup(creator, {
      groupName: 'Matched Team',
      courseId: cat.dbms.id,
      termId: cat.fall.id,
      maximumMembers: 5,
      whatsappNumber: '01811111111',
      members: [{ name: 'Nabila (added by creator)', studentId: '011223050' }],
    });
  });
  after(() => h.closePool());

  test('a member added without an account is stored unlinked', async () => {
    const { rows } = await h.query('SELECT user_id, joined_via FROM group_members WHERE student_id = $1', ['011223050']);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, null);
    assert.equal(rows[0].joined_via, 'manual');
  });

  test('registering with that Student ID links the membership automatically', async () => {
    const nabila = await h.registerStudent(app, '011223050', { name: 'Nabila Islam' });
    assert.equal(nabila.linkedGroups, 1);

    const { rows } = await h.query('SELECT user_id FROM group_members WHERE student_id = $1', ['011223050']);
    assert.equal(rows.length, 1, 'no duplicate membership was created');
    assert.equal(rows[0].user_id, nabila.user.id);

    const myGroups = (await nabila.get('/api/my-groups')).body.groups;
    assert.deepEqual(myGroups.map((g) => g.id), [groupId]);

    const g = (await h.getGroup(nabila, groupId)).body.group;
    assert.equal(g.viewer.isMember, true);
    assert.equal(g.private.whatsappNumber, '01811111111', 'linked member can see member-only info');
    assert.equal(g.members.find((m) => m.isYou).name, 'Nabila Islam', 'shows the account name once linked');

    const notes = await h.notificationsOf(nabila);
    assert.ok(notes.some((n) => n.type === 'membership_linked'));
  });

  test('membership restrictions apply to the linked account', async () => {
    const nabila = h.request.agent(app);
    await nabila.post('/api/auth/login').send({ email: h.emailFor('011223050'), password: h.PASSWORD });
    const otherCreator = await h.registerStudent(app, '011223002');
    const other = await h.createGroup(otherCreator, { groupName: 'Other', courseId: cat.dbms.id, termId: cat.fall.id });
    const res = await nabila.post(`/api/groups/${other}/request`).send({});
    assert.equal(res.status, 409);
    assert.match(res.body.error, /already in "Matched Team"/);
    // Linked members cannot manage requests.
    assert.equal((await nabila.get(`/api/groups/${groupId}/requests`)).status, 403);
  });

  test('adding an existing account by Student ID links it immediately and cancels their open requests', async () => {
    const existing = await h.registerStudent(app, '011223060', { name: 'Existing Ehsan' });
    const third = await h.registerStudent(app, '011223003');
    const elsewhere = await h.createGroup(third, { groupName: 'Elsewhere', courseId: cat.sad.id, termId: cat.fall.id });
    const r = await existing.post(`/api/groups/${elsewhere}/request`).send({});
    assert.equal(r.status, 201);

    const sadGroup = await h.createGroup(creator, {
      groupName: 'SAD Linked',
      courseId: cat.sad.id,
      termId: cat.fall.id,
      members: [{ name: 'Ehsan', studentId: '011223060' }],
    });
    const { rows } = await h.query('SELECT user_id FROM group_members WHERE group_id = $1 AND student_id = $2', [sadGroup, '011223060']);
    assert.equal(rows[0].user_id, existing.user.id);

    const mine = (await existing.get('/api/my-requests')).body;
    assert.equal(mine.previous.find((x) => x.id === r.body.request.id).status, 'cancelled');
    assert.ok((await h.notificationsOf(existing)).some((n) => n.type === 'membership_linked'));
  });

  test('a manually linked member can leave the group', async () => {
    const ehsan = h.request.agent(app);
    await ehsan.post('/api/auth/login').send({ email: h.emailFor('011223060'), password: h.PASSWORD });
    const myGroups = (await ehsan.get('/api/my-groups')).body.groups;
    const res = await ehsan.post(`/api/groups/${myGroups[0].id}/leave`);
    assert.equal(res.status, 200);
    assert.equal((await ehsan.get('/api/my-groups')).body.groups.length, 0);
  });
});
