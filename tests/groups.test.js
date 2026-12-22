const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');

describe('Group creation, discovery and management', () => {
  let app, creator, outsider, cat;

  before(async () => {
    await h.resetDatabase();
    app = h.makeApp();
    creator = await h.registerStudent(app, '011221100', { name: 'Rahim Uddin' });
    outsider = await h.registerStudent(app, '011221101', { name: 'Karim Ali' });
    cat = await h.getCatalog(creator);
  });
  after(() => h.closePool());

  test('the catalog lists the UIU courses and faculty, with at most 5 members per group', () => {
    assert.equal(cat.courses.length, 45);
    assert.ok(cat.courses.every((c) => c.maxGroupSize === 5));
    assert.equal(cat.courses[0].name, 'Final Year Design Project');
    assert.equal(cat.courses.at(-1).name, 'Others');
    assert.equal(cat.faculties.length, 119);
    assert.equal(cat.supervisors.length, 119);
  });

  test('creates a regular course group with the creator as first member', async () => {
    const id = await h.createGroup(creator, {
      groupName: 'Late-Night Coders',
      courseId: cat.dbms.id,
      termId: cat.fall.id,
      maximumMembers: 5,
      projectImportance: 'high_quality',
      facultyIds: [cat.faculties[0].id, cat.faculties[1].id, cat.faculties[2].id],
      supervisorIds: [cat.supervisors[0].id], // must be ignored for a regular course
      members: [
        { name: 'Unregistered Friend', studentId: '011221900' },
        { name: 'Another Friend', studentId: '011221901' },
      ],
    });

    const res = await h.getGroup(creator, id);
    assert.equal(res.status, 200);
    const g = res.body.group;
    assert.equal(g.groupName, 'Late-Night Coders');
    assert.equal(g.memberCount, 3, 'creator + 2 manual members');
    assert.equal(g.maximumMembers, 5);
    assert.equal(g.openSpots, 2);
    assert.equal(g.members[0].isCreator, true);
    assert.equal(g.members[0].studentId, '011221100');
    assert.equal(g.members[1].registered, false, 'manual member without account');
    assert.equal(g.faculties.length, 3, 'multiple faculty preferences');
    assert.equal(g.supervisors.length, 0, 'no supervisors for regular courses');
    const { rows } = await h.query('SELECT count(*)::int AS n FROM group_supervisors WHERE group_id = $1', [id]);
    assert.equal(rows[0].n, 0);
    assert.equal(g.viewer.canManage, true);
  });

  test('creates an FYDP group with supervisors', async () => {
    const id = await h.createGroup(creator, {
      groupName: 'Artificial Noob',
      courseId: cat.fydp.id,
      termId: cat.fall.id,
      maximumMembers: 4,
      supervisorIds: [cat.supervisors[0].id, cat.supervisors[1].id],
    });
    const g = (await h.getGroup(outsider, id)).body.group;
    assert.equal(g.course.isFydp, true);
    assert.equal(g.supervisors.length, 2);
  });

  test('validates capacity rules', async () => {
    // Above the course limit (5)
    let err = await h.createGroup(creator, { courseId: cat.aoop.id, termId: cat.fall.id, maximumMembers: 9 }, 400);
    assert.match(err.error, /between 2 and 5/);

    // Members already fill the group: no room to recruit
    err = await h.createGroup(
      creator,
      {
        courseId: cat.aoop.id,
        termId: cat.fall.id,
        maximumMembers: 3,
        members: [
          { name: 'A Person', studentId: '011221910' },
          { name: 'B Person', studentId: '011221911' },
        ],
      },
      400
    );
    assert.match(err.error, /higher than 3/);

    // Duplicate Student IDs inside the same group
    err = await h.createGroup(
      creator,
      {
        courseId: cat.aoop.id,
        termId: cat.fall.id,
        maximumMembers: 4,
        members: [
          { name: 'A Person', studentId: '011221910' },
          { name: 'A Again', studentId: '011221910' },
        ],
      },
      400
    );
    assert.match(err.error, /more than once/);

    // Creator listing their own ID
    err = await h.createGroup(
      creator,
      { courseId: cat.aoop.id, termId: cat.fall.id, members: [{ name: 'Me', studentId: '011221100' }] },
      400
    );
    assert.match(err.error, /added automatically/);
  });

  test('prevents a second group for the same course and term', async () => {
    const err = await h.createGroup(creator, { groupName: 'Second', courseId: cat.dbms.id, termId: cat.fall.id }, 409);
    assert.match(err.error, /already in "Late-Night Coders"/);
    // A different term is fine.
    await h.createGroup(creator, { groupName: 'Spring Team', courseId: cat.dbms.id, termId: cat.spring.id });
  });

  test('rejects manual members who are already in another group for the course and term', async () => {
    const other = await h.registerStudent(app, '011221102');
    const err = await h.createGroup(
      other,
      { courseId: cat.dbms.id, termId: cat.fall.id, members: [{ name: 'Taken', studentId: '011221900' }] },
      409
    );
    assert.match(err.error, /011221900 is already in a group/);
  });

  test('keeps the project idea and WhatsApp number private', async () => {
    const id = await h.createGroup(creator, {
      groupName: 'Secret Idea Team',
      courseId: cat.sad.id,
      termId: cat.fall.id,
      projectIdea: 'A library management system with RFID.',
      whatsappNumber: '+880 1712-345678',
    });

    const creatorView = (await h.getGroup(creator, id)).body.group;
    assert.equal(creatorView.private.projectIdea, 'A library management system with RFID.');
    assert.equal(creatorView.private.whatsappNumber, '+8801712345678');
    assert.equal(creatorView.private.ideaShared, false);

    const outsiderView = (await h.getGroup(outsider, id)).body.group;
    assert.equal(outsiderView.private, null);
    assert.equal(JSON.stringify(outsiderView).includes('RFID'), false);
    assert.equal(JSON.stringify(outsiderView).includes('1712345678'), false);
    assert.equal(outsiderView.members[0].studentId, undefined, 'member Student IDs hidden from outsiders');

    const list = await outsider.get(`/api/groups?courseId=${cat.sad.id}&termId=${cat.fall.id}`);
    assert.equal(JSON.stringify(list.body).includes('RFID'), false);
    assert.equal(JSON.stringify(list.body).includes('1712345678'), false);
  });

  test('shares the idea with accepted members only after the creator shares it', async () => {
    const id = await h.createGroup(creator, {
      groupName: 'Share Test',
      courseId: cat.aoop.id,
      termId: cat.spring.id,
      projectIdea: 'Chess engine in Java',
      whatsappNumber: '01712345678',
    });
    const member = await h.registerStudent(app, '011221103');
    await h.joinViaInvitation(member, creator, id);

    let view = (await h.getGroup(member, id)).body.group;
    assert.equal(view.viewer.isMember, true);
    assert.equal(view.private.whatsappNumber, '01712345678', 'members see WhatsApp');
    assert.equal(view.private.projectIdea, null, 'idea hidden until shared');
    assert.equal(view.private.hasIdea, true);

    assert.equal((await member.post(`/api/groups/${id}/share-idea`).send({ shared: true })).status, 403, 'members cannot share');
    assert.equal((await creator.post(`/api/groups/${id}/share-idea`).send({ shared: true })).status, 200);
    view = (await h.getGroup(member, id)).body.group;
    assert.equal(view.private.projectIdea, 'Chess engine in Java');

    // Edit the idea, then hide it again.
    await creator.put(`/api/groups/${id}`).send({ projectIdea: 'Chess engine with AI' });
    assert.equal((await h.getGroup(member, id)).body.group.private.projectIdea, 'Chess engine with AI');
    await creator.post(`/api/groups/${id}/share-idea`).send({ shared: false });
    assert.equal((await h.getGroup(member, id)).body.group.private.projectIdea, null);
  });

  test('only the creator can modify a group', async () => {
    const id = await h.createGroup(outsider, { groupName: 'Karim Team', courseId: cat.fydp.id, termId: cat.spring.id });
    assert.equal((await creator.put(`/api/groups/${id}`).send({ groupName: 'Hacked' })).status, 403);
    assert.equal((await creator.post(`/api/groups/${id}/archive`)).status, 403);
    assert.equal((await creator.post(`/api/groups/${id}/members`).send({ members: [{ name: 'X Y', studentId: '011229999' }] })).status, 403);
    assert.equal((await creator.get(`/api/groups/${id}/requests`)).status, 403);

    const ok = await outsider.put(`/api/groups/${id}`).send({ groupName: 'The Unknown Developers', projectImportance: 'just_pass' });
    assert.equal(ok.status, 200);
    assert.equal((await h.getGroup(outsider, id)).body.group.groupName, 'The Unknown Developers');
  });

  test('edits preferences, team size and members', async () => {
    const id = await h.createGroup(outsider, { groupName: 'Edit Me', courseId: cat.sad.id, termId: cat.spring.id, maximumMembers: 4 });
    const res = await outsider.put(`/api/groups/${id}`).send({ facultyIds: [cat.faculties[3].id], maximumMembers: 5 });
    assert.equal(res.status, 200);
    let g = (await h.getGroup(outsider, id)).body.group;
    assert.equal(g.maximumMembers, 5);
    assert.deepEqual(g.faculties.map((f) => f.id), [cat.faculties[3].id]);

    const added = await outsider.post(`/api/groups/${id}/members`).send({ members: [{ name: 'New Mate', studentId: '011228000' }] });
    assert.equal(added.status, 201);
    g = (await h.getGroup(outsider, id)).body.group;
    assert.equal(g.memberCount, 2);

    // Remove the manually added (unregistered) member, e.g. to fix a typo.
    const manual = g.members.find((x) => x.studentId === '011228000');
    assert.equal((await outsider.delete(`/api/groups/${id}/members/${manual.id}`)).status, 200);
    assert.equal((await h.getGroup(outsider, id)).body.group.memberCount, 1);

    // Cannot shrink below current members.
    const shrink = await outsider.put(`/api/groups/${id}`).send({ maximumMembers: 1 });
    assert.equal(shrink.status, 400);
  });

  test('lists open groups filtered by course and term, with pagination', async () => {
    const res = await outsider.get(`/api/groups?courseId=${cat.dbms.id}&termId=${cat.fall.id}`);
    assert.equal(res.status, 200);
    assert.ok(res.body.groups.length >= 1);
    for (const g of res.body.groups) {
      assert.equal(g.course.id, cat.dbms.id);
      assert.equal(g.term.id, cat.fall.id);
      assert.equal(g.status, 'open');
    }
    const page = await outsider.get('/api/groups?limit=2&offset=0');
    assert.equal(page.body.groups.length, 2);
    assert.equal(page.body.hasMore, page.body.total > 2);

    const empty = await outsider.get(`/api/groups?courseId=${cat.aoop.id}&termId=${cat.fall.id}`);
    assert.equal(empty.body.groups.length, 0);
    assert.equal(empty.body.total, 0);
  });

  test('members can leave; the creator leaving archives the group', async () => {
    const id = await h.createGroup(creator, { groupName: 'Leave Test', courseId: cat.aoop.id, termId: cat.fall.id });
    const member = await h.registerStudent(app, '011221104');
    await h.joinViaInvitation(member, creator, id);

    assert.equal((await member.post(`/api/groups/${id}/leave`)).status, 200);
    const notes = await h.notificationsOf(creator);
    assert.ok(notes.some((n) => n.type === 'member_left'));
    assert.equal((await h.getGroup(creator, id)).body.group.memberCount, 1);

    assert.equal((await creator.post(`/api/groups/${id}/leave`)).status, 200);
    const { rows } = await h.query('SELECT status, archive_reason FROM groups WHERE id = $1', [id]);
    assert.equal(rows[0].status, 'archived');
    assert.equal(rows[0].archive_reason, 'CREATOR_LEFT');
    const history = await h.query('SELECT count(*)::int AS n FROM group_members WHERE group_id = $1', [id]);
    assert.equal(history.rows[0].n, 2, 'membership history preserved');
  });

  test('My Groups lists active memberships', async () => {
    const res = await creator.get('/api/my-groups');
    assert.equal(res.status, 200);
    const names = res.body.groups.map((g) => g.groupName);
    assert.ok(names.includes('Late-Night Coders'));
    assert.ok(!names.includes('Leave Test'), 'groups the student left are not listed');
    const g = res.body.groups.find((x) => x.groupName === 'Late-Night Coders');
    assert.equal(g.viewer.isCreator, true);
    assert.equal(g.creator.name, 'Rahim Uddin');
  });
});
