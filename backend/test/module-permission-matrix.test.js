import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/db/database.js';
import { hashPassword } from '../src/security/passwords.js';

const clientOrigin = 'http://localhost:5180';
const write = (operation) =>
  operation.set('Origin', clientOrigin).set('X-Portal-Request', '1');
const password = randomBytes(24).toString('base64url');
let mongo;
let connection;
let db;
let app;
let admin;
let manager;
let limited;
let managerId;
let clientId;
let projectId;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  connection = await MongoClient.connect(mongo.getUri());
  db = connection.db('portal_permission_matrix');
  await initializeDatabase(db);

  const allModuleViews = {
    dashboard: ['view'],
    clients: ['view'],
    projects: ['view'],
    services: ['view'],
    tasks: ['view'],
    work: ['view'],
  };
  const managerRole = await db.collection('roles').insertOne({
    name: 'Manager',
    nameKey: 'manager',
    description: 'Scoped manager used by the access matrix.',
    permissions: allModuleViews,
    isAdminRole: false,
  });
  const limitedRole = await db.collection('roles').insertOne({
    name: 'Limited staff',
    nameKey: 'limited-staff',
    description: 'Client view only, with no assignments.',
    permissions: { clients: ['view'] },
    isAdminRole: false,
  });
  const adminRole = await db.collection('roles').findOne({ name: 'Admin' });
  app = createApp({ db, config: { clientOrigin, secureCookies: false } });

  async function account(name, roleId, userType = 'staff') {
    const email = `${name}@example.test`;
    await db.collection('users').insertOne({
      name,
      email,
      passwordHash: await hashPassword(password),
      roleId,
      userType,
      status: 'active',
      securityVersion: 1,
      mustChangePassword: false,
    });
    const agent = request.agent(app);
    await write(agent.post('/api/auth/login'))
      .send({ email, password })
      .expect(200);
    return agent;
  }

  admin = await account('matrix-admin', adminRole._id, 'admin');
  manager = await account('matrix-manager', managerRole.insertedId);
  limited = await account('matrix-limited', limitedRole.insertedId);
  managerId = (
    await db
      .collection('users')
      .findOne({ email: 'matrix-manager@example.test' })
  )._id.toHexString();

  clientId = (
    await write(admin.post('/api/clients'))
      .send({ name: 'Assigned matrix client' })
      .expect(201)
  ).body.id;
  const outsideClientId = (
    await write(admin.post('/api/clients'))
      .send({ name: 'Out of scope matrix client' })
      .expect(201)
  ).body.id;
  projectId = (
    await write(admin.post('/api/projects'))
      .send({ name: 'Assigned matrix project', clientId })
      .expect(201)
  ).body.id;
  await write(admin.post('/api/projects'))
    .send({ name: 'Out of scope matrix project', clientId: outsideClientId })
    .expect(201);
  await write(admin.post(`/api/team/${managerId}/assignments`))
    .send({ clientId })
    .expect(201);
  await write(admin.post(`/api/team/${managerId}/assignments`))
    .send({ clientId, projectId })
    .expect(201);
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

it('checks module visibility, permission denial, and assigned record scope by role', async () => {
  const readOnlyEndpoints = [
    ['/api/clients/directory?page=1&pageSize=20', 'clients'],
    ['/api/projects', 'projects'],
    ['/api/services', 'services'],
    ['/api/tasks?page=1&pageSize=20', 'tasks'],
    ['/api/work-tracker/overview', 'work'],
  ];

  for (const [endpoint] of readOnlyEndpoints)
    await admin.get(endpoint).expect(200);

  const managerClients = await manager
    .get('/api/clients/directory?page=1&pageSize=20')
    .expect(200);
  expect(managerClients.body.items.map(({ id }) => id)).toEqual([clientId]);
  const managerProjects = await manager.get('/api/projects').expect(200);
  expect(managerProjects.body.map(({ id }) => id)).toEqual([projectId]);
  for (const [endpoint] of readOnlyEndpoints.slice(2))
    await manager.get(endpoint).expect(200);

  const hiddenClient = await limited
    .get(`/api/clients/${clientId}`)
    .expect(403);
  expect(hiddenClient.body.code).toBe('ACCESS_DENIED');
  await limited.get('/api/projects').expect(403);
  await limited.get('/api/services').expect(403);
  await limited.get('/api/tasks?page=1&pageSize=20').expect(403);
  await limited.get('/api/work-tracker/overview').expect(403);

  const limitedUser = await db
    .collection('users')
    .findOne({ email: 'matrix-limited@example.test' });
  for (const [, module] of readOnlyEndpoints.slice(1)) {
    expect(
      await db.collection('auditLogs').findOne({
        actorId: limitedUser._id,
        module,
        outcome: 'denied',
      }),
    ).toBeTruthy();
  }
  expect(
    await db.collection('auditLogs').findOne({
      actorId: limitedUser._id,
      module: 'clients',
      recordId: new ObjectId(clientId),
      outcome: 'denied',
    }),
  ).toBeTruthy();
});
