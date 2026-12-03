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
const clientPath = (id) => '/api/clients/' + id;
const staffPermission = (actions) => ({
  clients: actions,
  services: ['view'],
  projects: ['view'],
});
let mongo;
let connection;
let db;
let admin;
let editor;
let viewer;
let notesReader;
let editorId;
let viewerId;
let notesReaderId;

async function create(agent, path, body) {
  return (
    await write(agent.post('/api/' + path))
      .send(body)
      .expect(201)
  ).body;
}

async function assign(userId, clientId, projectId) {
  return create(admin, 'team/' + userId + '/assignments', {
    clientId,
    ...(projectId && { projectId }),
  });
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  connection = await MongoClient.connect(mongo.getUri());
  db = connection.db('clients_integration');
  await initializeDatabase(db);
  const app = createApp({ db, config: { clientOrigin, secureCookies: false } });
  const roles = db.collection('roles');
  const adminRole = await roles.findOne({ nameKey: 'admin' });
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);

  async function account(name, role) {
    const userType = role ? 'staff' : 'admin';
    const roleId = role
      ? (await roles.insertOne({ name, nameKey: name, permissions: role }))
          .insertedId
      : adminRole._id;
    const email = name.toLowerCase().replace(/\s+/g, '-') + '@example.test';
    const { insertedId } = await db.collection('users').insertOne({
      name,
      email,
      userType,
      roleId,
      passwordHash,
      status: 'active',
      securityVersion: 1,
      mustChangePassword: false,
    });
    const agent = request.agent(app);
    await write(agent.post('/api/auth/login'))
      .send({ email, password })
      .expect(200);
    return [agent, String(insertedId)];
  }
  [admin] = await account('Administrator');
  [editor, editorId] = await account(
    'Editor',
    staffPermission(['view', 'create', 'edit', 'delete']),
  );
  [viewer, viewerId] = await account('Viewer', staffPermission(['view']));
  [notesReader, notesReaderId] = await account(
    'Notes Reader',
    staffPermission(['view', 'view_internal_notes']),
  );
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

it('paginates and searches before returning only assigned clients to staff', async () => {
  const alpha = await create(admin, 'clients', {
    name: 'Directory A',
    industry: 'Publishing',
    contacts: [{ name: 'Casey Press', email: 'casey@press.example' }],
  });
  const beta = await create(admin, 'clients', {
    name: 'Directory B',
    status: 'paused',
  });
  const hidden = await create(admin, 'clients', {
    name: 'Directory C',
    status: 'ended',
  });
  await assign(viewerId, alpha.id);
  await assign(viewerId, beta.id);
  for (const [page, expected] of [
    [1, alpha.id],
    [2, beta.id],
  ]) {
    await viewer
      .get('/api/clients/directory')
      .query({ search: 'directory', page, pageSize: 1 })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ total: 2, page, pageSize: 1 });
        expect(body.items.map(({ id }) => id)).toEqual([expected]);
      });
  }
  await admin
    .get('/api/clients/directory')
    .query({ search: 'directory' })
    .expect(200)
    .expect(({ body }) =>
      expect(body.items.map(({ id }) => id)).toEqual([
        alpha.id,
        beta.id,
        hidden.id,
      ]),
    );
  await viewer
    .get('/api/clients/directory')
    .query({ search: 'CASEY PRESS', status: 'active' })
    .expect(200)
    .expect(({ body }) =>
      expect(body.items.map(({ id }) => id)).toEqual([alpha.id]),
    );
  await viewer
    .get('/api/clients/directory')
    .query({ status: 'paused', search: 'Directory' })
    .expect(200)
    .expect(({ body }) =>
      expect(body.items.map(({ id }) => id)).toEqual([beta.id]),
    );
  await viewer
    .get('/api/clients/directory')
    .query({ search: '.*' })
    .expect(200)
    .expect(({ body }) => expect(body.total).toBe(0));

  const missing = new ObjectId().toHexString();
  for (const suffix of [
    '',
    '/profile',
    '/team',
    '/services',
    '/projects',
    '/activity',
  ]) {
    const denial = await viewer.get(clientPath(hidden.id) + suffix).expect(403);
    const nonexistent = await viewer
      .get(clientPath(missing) + suffix)
      .expect(403);
    expect(denial.body).toEqual(nonexistent.body);
  }
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(viewerId),
      recordId: new ObjectId(hidden.id),
      action: 'view',
      outcome: 'denied',
    }),
  ).toBeTruthy();
});

it('protects internal notes separately from profile view and edit rights', async () => {
  const internalNotes = 'Private access phrase';
  const profile = await create(admin, 'clients', {
    name: 'Field Office',
    status: 'active',
    industry: 'Architecture',
    address: '12 Main Plaza\nPune',
    email: 'Office@field.example',
    phone: '+91 555 0101',
    website: 'https://field.example',
    startDate: '2026-07-01',
    contacts: [
      { name: 'Ari', email: 'ari@field.example', phone: '555-0144' },
      { name: 'Sam', email: 'sam@field.example' },
    ],
    internalNotes,
  });
  expect(profile).toMatchObject({
    email: 'office@field.example',
    startDate: '2026-07-01',
    internalNotes,
    internalNotesVisibility: 'internal',
    shared: false,
  });
  expect(profile.contacts).toHaveLength(2);
  for (const id of [editorId, viewerId, notesReaderId])
    await assign(id, profile.id);
  for (const path of [
    clientPath(profile.id),
    clientPath(profile.id) + '/profile',
    clientPath(profile.id) + '/activity',
    '/api/clients',
    '/api/clients/directory',
  ]) {
    const response = await viewer.get(path).expect(200);
    expect(response.text).not.toContain(internalNotes);
    expect(response.text).not.toContain('internalNotes');
  }
  await viewer
    .get('/api/clients/directory')
    .query({ search: internalNotes })
    .expect(200)
    .expect(({ body }) => expect(body.total).toBe(0));
  await write(viewer.patch(clientPath(profile.id)))
    .send({ industry: 'Engineering' })
    .expect(403);
  await write(editor.patch(clientPath(profile.id)))
    .send({ internalNotes: '' })
    .expect(403);
  await write(editor.patch(clientPath(profile.id)))
    .send({ industry: 'Engineering' })
    .expect(200)
    .expect(({ body }) => expect(body).not.toHaveProperty('internalNotes'));
  await notesReader
    .get(clientPath(profile.id))
    .expect(200)
    .expect(({ body }) =>
      expect(body).toMatchObject({
        internalNotes,
        internalNotesVisibility: 'internal',
        shared: false,
      }),
    );
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(editorId),
      action: 'view_internal_notes',
      outcome: 'denied',
    }),
  ).toBeTruthy();
});

it('rejects duplicate normalized names and emails, including contact emails and concurrent creates', async () => {
  const first = await create(admin, 'clients', {
    name: 'Unique   Agency',
    email: 'hello@unique.example',
    contacts: [{ name: 'Agency Contact', email: 'person@unique.example' }],
  });
  for (const [body, message] of [
    [{ name: '  UNIQUE Agency  ' }, /company name/],
    [
      { name: 'Different company', email: 'HELLO@UNIQUE.EXAMPLE' },
      /email address/,
    ],
    [
      { name: 'Another company', email: 'PERSON@UNIQUE.EXAMPLE' },
      /email address/,
    ],
  ]) {
    await write(admin.post('/api/clients'))
      .send(body)
      .expect(409)
      .expect(({ body }) => {
        expect(body.code).toBe('DUPLICATE_CLIENT');
        expect(body.message).toMatch(message);
      });
  }
  const second = await create(admin, 'clients', { name: 'Other company' });
  await write(admin.patch(clientPath(second.id)))
    .send({ name: first.name })
    .expect(409);
  await write(editor.post('/api/clients'))
    .send({ name: first.name })
    .expect(409)
    .expect(({ body }) => {
      expect(body.code).toBe('DUPLICATE_CLIENT');
      expect(body.message).not.toContain('already exists');
    });
  const concurrent = await Promise.all(
    [1, 2].map((number) =>
      write(admin.post('/api/clients')).send({
        name: 'Concurrent firm ' + number,
        email: 'race@unique.example',
      }),
    ),
  );
  expect(concurrent.map(({ status }) => status).sort()).toEqual([201, 409]);
  const legacy = await db.collection('clients').insertOne({
    name: 'Legacy Agency',
    status: 'inactive',
    contactEmail: 'LEGACY@unique.example',
  });
  await write(admin.post('/api/clients'))
    .send({ name: 'Legacy copy', email: 'legacy@unique.example' })
    .expect(409);
  await admin
    .get(clientPath(legacy.insertedId))
    .expect(200)
    .expect(({ body }) =>
      expect(body).toMatchObject({
        email: 'LEGACY@unique.example',
        status: 'paused',
        shared: false,
      }),
    );
  await write(admin.post('/api/clients'))
    .send({ name: 'Bad status', status: 'inactive' })
    .expect(400);
  await write(admin.post('/api/clients'))
    .send({ name: 'Bad link', website: 'javascript:alert(1)' })
    .expect(400);
  await write(admin.post('/api/clients'))
    .send({ name: 'Unexpected sharing', shared: true })
    .expect(400);
});

it('soft archives with the delete permission and keeps the scoped archived view', async () => {
  const profile = await create(editor, 'clients', {
    name: 'Archive Lifecycle',
    status: 'ended',
  });
  await editor.get(clientPath(profile.id)).expect(200);
  await assign(viewerId, profile.id);
  await write(viewer.delete(clientPath(profile.id))).expect(403);
  await write(editor.delete(clientPath(profile.id))).expect(204);
  const stored = await db
    .collection('clients')
    .findOne({ _id: new ObjectId(profile.id) });
  expect(stored).toMatchObject({
    name: profile.name,
    archivedAt: expect.any(Date),
    shared: false,
  });
  await admin.get(clientPath(profile.id)).expect(404);
  await viewer.get(clientPath(profile.id)).expect(403);
  await admin
    .get('/api/clients/directory')
    .query({ search: 'Archive Lifecycle' })
    .expect(200)
    .expect(({ body }) => expect(body.total).toBe(0));
  await viewer
    .get('/api/clients/directory')
    .query({ status: 'archived', search: 'Archive Lifecycle' })
    .expect(200)
    .expect(({ body }) =>
      expect(body.items.map(({ id }) => id)).toEqual([profile.id]),
    );
  await notesReader.get(clientPath(profile.id) + '?archived=true').expect(403);
  await viewer.get(clientPath(profile.id) + '?archived=true').expect(200);
  await write(editor.patch(clientPath(profile.id)))
    .send({ status: 'active' })
    .expect(403);
  await viewer
    .get(clientPath(profile.id) + '/activity?archived=true')
    .expect(200)
    .expect(({ body }) =>
      expect(body.items[0]).toMatchObject({
        module: 'clients',
        action: 'archive',
      }),
    );
  await write(admin.post('/api/clients'))
    .send({ name: profile.name })
    .expect(409);
});

it('shows scoped client, service, project, and assignment events using the shared audit log', async () => {
  const client = await create(admin, 'clients', { name: 'Activity Client' });
  const other = await create(admin, 'clients', { name: 'Activity Elsewhere' });
  await assign(editorId, client.id);
  await assign(viewerId, client.id);
  await write(editor.patch(clientPath(client.id)))
    .send({ industry: 'Design' })
    .expect(200);
  await write(editor.patch(clientPath(client.id)))
    .send({ status: 'paused' })
    .expect(200);
  const available = await editor
    .get(clientPath(client.id) + '/team')
    .expect(200);
  expect(available.body.available).toContainEqual({
    id: notesReaderId,
    name: 'Notes Reader',
  });
  await viewer
    .get(clientPath(client.id) + '/team')
    .expect(200)
    .expect(({ body }) => expect(body).not.toHaveProperty('available'));
  await write(viewer.post(clientPath(client.id) + '/team'))
    .send({ userId: notesReaderId })
    .expect(403);
  await write(editor.post(clientPath(other.id) + '/team'))
    .send({ userId: notesReaderId })
    .expect(403);
  const assignment = (
    await write(editor.post(clientPath(client.id) + '/team'))
      .send({ userId: notesReaderId })
      .expect(201)
  ).body.id;
  await notesReader.get(clientPath(client.id)).expect(200);
  await write(
    editor.delete(clientPath(client.id) + '/team/' + assignment),
  ).expect(204);
  await notesReader.get(clientPath(client.id)).expect(403);
  const project = await create(admin, 'projects', {
    name: 'Visible Project',
    clientId: client.id,
  });
  const hidden = await create(admin, 'projects', {
    name: 'Hidden Project',
    clientId: client.id,
  });
  await assign(viewerId, client.id, project.id);
  const service = await create(admin, 'services', {
    clientId: client.id,
    name: 'Client Service',
    deliverables: [
      { name: 'First report', frequency: 'daily', target: 1 },
      { name: 'Monthly review', frequency: 'monthly', target: 2 },
    ],
    endsOn: '2001-01-01',
  });
  await create(admin, 'services', {
    clientId: client.id,
    projectId: hidden.id,
    name: 'Hidden Service',
    frequency: 'weekly',
    target: 1,
  });
  await viewer
    .get(clientPath(client.id) + '/services')
    .expect(200)
    .expect(({ body }) => {
      expect(body).toEqual([
        expect.objectContaining({
          id: service.id,
          frequencies: ['daily', 'monthly'],
          status: 'ended',
        }),
      ]);
    });
  await viewer
    .get(clientPath(client.id) + '/projects')
    .expect(200)
    .expect(({ body }) =>
      expect(body.map(({ id }) => id)).toEqual([project.id]),
    );
  await write(admin.delete('/api/services/' + service.id)).expect(204);
  const older = new Date('2025-01-01T00:00:00Z');
  await db.collection('auditLogs').insertMany(
    [client.id, other.id].map((id) => ({
      module: 'clients',
      action: 'edit',
      recordId: new ObjectId(id),
      outcome: 'success',
      createdAt: older,
    })),
  );
  const { body } = await viewer
    .get(clientPath(client.id) + '/activity')
    .expect(200);
  expect(body.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ module: 'clients', action: 'create' }),
      expect.objectContaining({ module: 'clients', action: 'edit' }),
      expect.objectContaining({
        module: 'clients',
        action: 'status_change',
        from: 'active',
        to: 'paused',
      }),
      expect.objectContaining({
        module: 'team',
        action: 'assignment_create',
        subject: 'Notes Reader',
      }),
      expect.objectContaining({
        module: 'team',
        action: 'assignment_delete',
        subject: 'Notes Reader',
      }),
      expect.objectContaining({
        module: 'projects',
        action: 'create',
        subject: 'Visible Project',
      }),
      expect.objectContaining({
        module: 'services',
        action: 'create',
        subject: 'Client Service',
      }),
      expect.objectContaining({
        module: 'services',
        action: 'archive',
        subject: 'Client Service',
      }),
    ]),
  );
  expect(body.items.map(({ subject }) => subject)).not.toContain(
    'Hidden Project',
  );
  expect(body.items.map(({ subject }) => subject)).not.toContain(
    'Hidden Service',
  );
  const dates = body.items.map(({ createdAt }) => Date.parse(createdAt));
  expect(dates).toEqual([...dates].sort((a, b) => b - a));
  expect(dates.filter((date) => date === older.getTime())).toHaveLength(1);
  const log = await db.collection('auditLogs').findOne({
    clientId: new ObjectId(client.id),
    action: 'assignment_delete',
    recordId: new ObjectId(assignment),
  });
  expect(log?.module).toBe('team');
});
