/**
 * Shared test helpers. Tests talk to the real Express app over HTTP
 * (supertest) and to a real PostgreSQL database.
 */
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const request = require('supertest');
const { createApp } = require('../src/app');
const { query, closePool } = require('../src/db/pool');
const { runMigrations, runSeed } = require('../src/db/migrate');

const PASSWORD = 'password123';

/** Wipe all data and reload reference data. */
async function resetDatabase() {
  await runMigrations({ log: () => {} });
  await query(`TRUNCATE notifications, group_reports, join_requests, pending_signups, password_resets, group_faculties, group_supervisors,
                        group_members, groups, students, session, supervisors, faculties, academic_terms, courses
               RESTART IDENTITY CASCADE`);
  await runSeed({ log: () => {} });
}

/** Codes "emailed" during tests: address -> latest code. */
const inbox = new Map();
const fakeMailer = {
  async sendVerificationCode(email, code) {
    inbox.set(email, code);
  },
  async sendPasswordResetCode(email, code) {
    inbox.set(email, code);
  },
};

function makeApp(options) {
  return createApp({ mailer: fakeMailer, ...options });
}

/** The address registerStudent() uses for a Student ID. */
const emailFor = (studentId) => `s${studentId}@bscse.uiu.ac.bd`;

/** Sign-up steps 1 and 2: returns an agent whose email is verified but who has no account yet. */
async function verifyEmail(app, email, password = PASSWORD) {
  const agent = request.agent(app);
  const start = await agent.post('/api/auth/signup/start').send({ email, password, confirmPassword: password });
  assert.equal(start.status, 201, `start ${email}: ${JSON.stringify(start.body)}`);
  const verified = await agent.post('/api/auth/signup/verify').send({ code: inbox.get(email) });
  assert.equal(verified.status, 200, `verify ${email}: ${JSON.stringify(verified.body)}`);
  return agent;
}

/** An account from before email verification: Student ID and password only. */
async function insertOldAccount(studentId, password = PASSWORD) {
  const { rows } = await query('INSERT INTO students (student_id, password_hash) VALUES ($1, $2) RETURNING id', [
    studentId,
    await bcrypt.hash(password, 4),
  ]);
  return rows[0].id;
}

/** Sign a student up through the real flow and return a logged-in agent. */
async function registerStudent(app, studentId, { name, department = 'CSE', batch = '221' } = {}) {
  const agent = await verifyEmail(app, emailFor(studentId));
  const res = await agent
    .post('/api/auth/signup/complete')
    .send({ studentId, fullName: name || `Student ${studentId}`, department, batch });
  assert.equal(res.status, 201, `register ${studentId}: ${JSON.stringify(res.body)}`);
  agent.user = res.body.user;
  agent.linkedGroups = res.body.linkedGroups;
  return agent;
}

/** Look up seeded reference data by readable keys. */
async function getCatalog(agent) {
  const res = await agent.get('/api/catalog');
  assert.equal(res.status, 200);
  const { courses, terms, faculties, supervisors } = res.body;
  const course = (code) => courses.find((c) => c.code === code);
  return {
    courses,
    terms,
    faculties,
    supervisors,
    fydp: course('FYDP'),
    dbms: course('CSE 3521'),
    sad: course('CSE 3411'),
    aoop: course('CSE 2118'),
    fall: terms.find((t) => t.name === 'Fall 2026'),
    spring: terms.find((t) => t.name === 'Spring 2027'),
  };
}

/** Create a group with sensible defaults; returns the new group's id. */
async function createGroup(agent, overrides = {}, expectedStatus = 201) {
  const res = await agent.post('/api/groups').send({
    groupName: 'Debugging Survivors',
    maximumMembers: 4,
    projectImportance: 'balanced',
    members: [],
    facultyIds: [],
    supervisorIds: [],
    ...overrides,
  });
  assert.equal(res.status, expectedStatus, `createGroup: ${JSON.stringify(res.body)}`);
  return expectedStatus === 201 ? res.body.id : res.body;
}

async function getGroup(agent, groupId) {
  return agent.get(`/api/groups/${groupId}`);
}

/** Request -> approve -> accept. Returns the request id. */
async function joinViaInvitation(student, creator, groupId) {
  const req = await student.post(`/api/groups/${groupId}/request`).send({ introductionMessage: 'Hi!' });
  assert.equal(req.status, 201, JSON.stringify(req.body));
  const requestId = req.body.request.id;
  const approve = await creator.post(`/api/requests/${requestId}/approve`);
  assert.equal(approve.status, 200, JSON.stringify(approve.body));
  const accept = await student.post(`/api/invitations/${requestId}/accept`);
  assert.equal(accept.status, 200, JSON.stringify(accept.body));
  return requestId;
}

async function notificationsOf(agent) {
  const res = await agent.get('/api/notifications');
  assert.equal(res.status, 200);
  return res.body.items;
}

module.exports = {
  PASSWORD,
  resetDatabase,
  makeApp,
  inbox,
  emailFor,
  verifyEmail,
  insertOldAccount,
  registerStudent,
  getCatalog,
  createGroup,
  getGroup,
  joinViaInvitation,
  notificationsOf,
  query,
  closePool,
  request,
};
