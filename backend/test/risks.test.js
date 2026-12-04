import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/db/database.js';
import { hashPassword } from '../src/security/passwords.js';

const origin = 'http://localhost:5180';
const write = (operation) =>
  operation.set('Origin', origin).set('X-Portal-Request', '1');
let mongo;
let connection;
let db;
let admin;
let staff;
let noRiskAccess;
let staffId;

async function login(name, permissions, userType = 'staff') {
  const roleId = (
    await db.collection('roles').insertOne({
      name,
      nameKey: name,
      permissions,
    })
  ).insertedId;
  const email = `${name}@example.test`;
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  const { insertedId } = await db.collection('users').insertOne({
    name,
    email,
    roleId,
    userType,
    passwordHash,
    status: 'active',
    securityVersion: 1,
    mustChangePassword: false,
  });
  const agent = request.agent(
    createApp({
      db,
      config: { clientOrigin: origin, secureCookies: false },
    }),
  );
  await write(agent.post('/api/auth/login'))
    .send({ email, password })
    .expect(200);
  return [agent, String(insertedId)];
}

async function create(agent, path, body) {
  return (
    await write(agent.post('/api/' + path))
      .send(body)
      .expect(201)
  ).body;
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  connection = await MongoClient.connect(mongo.getUri());
  db = connection.db('risks_integration');
  await initializeDatabase(db);
  const app = createApp({
    db,
    config: { clientOrigin: origin, secureCookies: false },
  });
  const adminRole = await db.collection('roles').findOne({ nameKey: 'admin' });
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  await db.collection('users').insertOne({
    name: 'Admin',
    email: 'admin@example.test',
    roleId: adminRole._id,
    userType: 'admin',
    passwordHash,
    status: 'active',
    securityVersion: 1,
    mustChangePassword: false,
  });
  admin = request.agent(app);
  await write(admin.post('/api/auth/login'))
    .send({ email: 'admin@example.test', password })
    .expect(200);
  [staff, staffId] = await login('risk-staff', {
    clients: ['view'],
    projects: ['view'],
    risks: ['view', 'create', 'edit', 'resolve', 'delete'],
  });
  [noRiskAccess] = await login('risk-denied', {
    clients: ['view'],
    projects: ['view'],
  });
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

it('scopes project risks, records audit/activity, resolves and soft archives them', async () => {
  const client = await create(admin, 'clients', { name: 'Risk scope client' });
  const project = await create(admin, 'projects', {
    clientId: client.id,
    name: 'Risk scope project',
  });
  const hiddenProject = await create(admin, 'projects', {
    clientId: client.id,
    name: 'Hidden risk project',
  });
  await create(admin, `team/${staffId}/assignments`, { clientId: client.id });
  await create(admin, `team/${staffId}/assignments`, {
    clientId: client.id,
    projectId: project.id,
  });

  const risk = await create(staff, 'risks', {
    scopeType: 'project',
    scopeId: project.id,
    title: 'External dependency delay',
    severity: 'high',
    description: 'A vendor handoff is late.',
    mitigation: 'Escalate with the vendor and track a backup.',
  });
  expect(risk).toMatchObject({ status: 'open', shared: false });
  await staff
    .get('/api/risks')
    .query({ scopeType: 'project', scopeId: project.id })
    .expect(200)
    .expect(({ body }) =>
      expect(body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ title: risk.title }),
        ]),
      ),
    );
  const denied = await staff
    .get('/api/risks')
    .query({ scopeType: 'project', scopeId: hiddenProject.id })
    .expect(403);
  expect(denied.body.code).toBe('ACCESS_DENIED');
  await write(staff.post(`/api/risks/${risk.id}/resolve`))
    .expect(200)
    .expect(({ body }) => {
      expect(body).toMatchObject({ status: 'resolved', resolvedBy: staffId });
    });
  await write(staff.delete(`/api/risks/${risk.id}`)).expect(204);
  expect(
    await db.collection('risks').findOne({ _id: new ObjectId(risk.id) }),
  ).toMatchObject({ archivedAt: expect.any(Date) });
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'risks',
      projectId: new ObjectId(project.id),
      action: 'create',
    }),
  ).toBe(1);
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'risks',
      recordId: new ObjectId(hiddenProject.id),
      outcome: 'denied',
    }),
  ).toBeGreaterThan(0);
  const visible = await staff
    .get(`/api/projects/${project.id}/activity`)
    .expect(200);
  expect(visible.body.items.map(({ action }) => action)).toContain(
    'risk_added',
  );
});

it('enforces risk permission and validates values and scope references', async () => {
  const client = await create(admin, 'clients', {
    name: 'Risk validation client',
  });
  const project = await create(admin, 'projects', {
    clientId: client.id,
    name: 'Risk validation project',
  });
  await create(admin, `team/${staffId}/assignments`, { clientId: client.id });
  await create(admin, `team/${staffId}/assignments`, {
    clientId: client.id,
    projectId: project.id,
  });
  const payload = {
    scopeType: 'project',
    scopeId: project.id,
    title: 'Risk',
    severity: 'critical',
  };
  await write(staff.post('/api/risks')).send(payload).expect(400);
  await write(noRiskAccess.post('/api/risks'))
    .send({ ...payload, severity: 'high' })
    .expect(403);
  await noRiskAccess
    .get('/api/risks')
    .query({ scopeType: 'project', scopeId: project.id })
    .expect(403);
  expect(
    await db
      .collection('auditLogs')
      .countDocuments({ module: 'risks', outcome: 'denied' }),
  ).toBeGreaterThan(0);
});
