const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

/**
 * These tests fire simultaneous HTTP requests at a real PostgreSQL database
 * to prove the membership rules hold under race conditions.
 */
describe('Concurrency safety', () => {
  let app, cat;
  let seq = 0;
  const nextId = () => `0112250${String(++seq).padStart(2, '0')}`;

  before(async () => {
    await h.resetDatabase();
    app = h.makeApp();
    const any = await h.registerStudent(app, nextId());
    cat = await h.getCatalog(any);
  });
  after(() => h.closePool());

  const statuses = (results) => results.map((r) => r.status).sort();

  test('a student accepting two invitations for the same course at once joins only one group', async () => {
    for (let round = 0; round < 5; round += 1) {
      const termId = round % 2 ? cat.fall.id : cat.spring.id;
      const courseId = [cat.dbms.id, cat.sad.id, cat.aoop.id, cat.fydp.id, cat.dbms.id][round];
      const c1 = await h.registerStudent(app, nextId());
      const c2 = await h.registerStudent(app, nextId());
      const s = await h.registerStudent(app, nextId());
      const g1 = await h.createGroup(c1, { groupName: `Race A${round}`, courseId, termId, maximumMembers: 3 });
      const g2 = await h.createGroup(c2, { groupName: `Race B${round}`, courseId, termId, maximumMembers: 3 });
      const r1 = (await s.post(`/api/groups/${g1}/request`).send({})).body.request.id;
      const r2 = (await s.post(`/api/groups/${g2}/request`).send({})).body.request.id;
      await c1.post(`/api/requests/${r1}/approve`);
      await c2.post(`/api/requests/${r2}/approve`);

      const results = await Promise.all([s.post(`/api/invitations/${r1}/accept`), s.post(`/api/invitations/${r2}/accept`)]);
      assert.deepEqual(statuses(results), [200, 409], `round ${round}: ${JSON.stringify(results.map((r) => r.body))}`);

      const { rows } = await h.query(
        `SELECT count(*)::int AS n FROM group_members WHERE student_id = $1 AND membership_status = 'active'`,
        [s.user.studentId]
      );
      assert.equal(rows[0].n, 1);
    }
  });

  test('two creators adding the same Student ID at once: only one succeeds', async () => {
    for (let round = 0; round < 5; round += 1) {
      const c1 = await h.registerStudent(app, nextId());
      const c2 = await h.registerStudent(app, nextId());
      const g1 = await h.createGroup(c1, { groupName: `Add A${round}`, courseId: cat.sad.id, termId: cat.spring.id, maximumMembers: 4 });
      const g2 = await h.createGroup(c2, { groupName: `Add B${round}`, courseId: cat.sad.id, termId: cat.spring.id, maximumMembers: 4 });
      const target = `X9${round}${seq}`;
      const body = { members: [{ name: 'Popular Person', studentId: target }] };
      const results = await Promise.all([c1.post(`/api/groups/${g1}/members`).send(body), c2.post(`/api/groups/${g2}/members`).send(body)]);
      assert.deepEqual(statuses(results), [201, 409], JSON.stringify(results.map((r) => r.body)));
      const { rows } = await h.query(`SELECT count(*)::int AS n FROM group_members WHERE student_id = $1 AND membership_status = 'active'`, [target]);
      assert.equal(rows[0].n, 1);
    }
  });

  test('approving two requests at once for the last seat creates only one invitation', async () => {
    for (let round = 0; round < 5; round += 1) {
      const c = await h.registerStudent(app, nextId());
      const g = await h.createGroup(c, { groupName: `Seat ${round}`, courseId: cat.aoop.id, termId: cat.spring.id, maximumMembers: 2 });
      const s1 = await h.registerStudent(app, nextId());
      const s2 = await h.registerStudent(app, nextId());
      const r1 = (await s1.post(`/api/groups/${g}/request`).send({})).body.request.id;
      const r2 = (await s2.post(`/api/groups/${g}/request`).send({})).body.request.id;
      const results = await Promise.all([c.post(`/api/requests/${r1}/approve`), c.post(`/api/requests/${r2}/approve`)]);
      assert.deepEqual(statuses(results), [200, 409]);
      const { rows } = await h.query(`SELECT count(*)::int AS n FROM join_requests WHERE group_id = $1 AND status = 'invited'`, [g]);
      assert.equal(rows[0].n, 1);
    }
  });

  test('accepting an invitation while another creator adds the same student: one membership only', async () => {
    for (let round = 0; round < 5; round += 1) {
      const c1 = await h.registerStudent(app, nextId());
      const c2 = await h.registerStudent(app, nextId());
      const s = await h.registerStudent(app, nextId());
      const g1 = await h.createGroup(c1, { groupName: `Mix A${round}`, courseId: cat.fydp.id, termId: cat.spring.id, maximumMembers: 4 });
      const g2 = await h.createGroup(c2, { groupName: `Mix B${round}`, courseId: cat.fydp.id, termId: cat.spring.id, maximumMembers: 4 });
      const r1 = (await s.post(`/api/groups/${g1}/request`).send({})).body.request.id;
      await c1.post(`/api/requests/${r1}/approve`);
      const results = await Promise.all([
        s.post(`/api/invitations/${r1}/accept`),
        c2.post(`/api/groups/${g2}/members`).send({ members: [{ name: 'Same Student', studentId: s.user.studentId }] }),
      ]);
      const ok = results.filter((r) => r.status === 200 || r.status === 201);
      assert.equal(ok.length, 1, JSON.stringify(results.map((r) => [r.status, r.body])));
      const { rows } = await h.query(
        `SELECT count(*)::int AS n FROM group_members WHERE student_id = $1 AND membership_status = 'active'`,
        [s.user.studentId]
      );
      assert.equal(rows[0].n, 1);
    }
  });

  test('the database itself rejects a second active membership for the same course and term', async () => {
    const c1 = await h.registerStudent(app, nextId());
    const c2 = await h.registerStudent(app, nextId());
    const g1 = await h.createGroup(c1, { groupName: 'DB A', courseId: cat.dbms.id, termId: cat.fall.id });
    const g2 = await h.createGroup(c2, { groupName: 'DB B', courseId: cat.dbms.id, termId: cat.fall.id });
    const insert = (groupId) =>
      h.query(
        `INSERT INTO group_members (group_id, course_id, term_id, member_name, student_id, joined_via)
         VALUES ($1, $2, $3, 'Direct Insert', 'DIRECT01', 'manual')`,
        [groupId, cat.dbms.id, cat.fall.id]
      );
    await insert(g1);
    await assert.rejects(insert(g2), (err) => err.code === '23505');
  });
});
