import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/db/database.js';
import { hashPassword } from '../src/security/passwords.js';
import { initializeProjectItems } from '../src/features/projects/storage.js';

const origin = 'http://localhost:5180';
const write = (operation) =>
  operation.set('Origin', origin).set('X-Portal-Request', '1');
const url = (id) => '/api/projects/' + id;
const past = '2000-01-01T12:00:00.000Z';
const future = '2090-01-01T12:00:00.000Z';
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
async function client(name) {
  return create(admin, 'clients', { name });
}
async function project(clientId, name, fields = {}) {
  return create(admin, 'projects', { clientId, name, ...fields });
}
async function milestone(projectId, name, fields = {}) {
  return create(admin, 'projects/' + projectId + '/milestones', {
    name,
    ...fields,
  });
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  connection = await MongoClient.connect(mongo.getUri());
  db = connection.db('projects_integration');
  await initializeDatabase(db);
  const app = createApp({
    db,
    config: { clientOrigin: origin, secureCookies: false },
  });
  const roles = db.collection('roles');
  const adminRole = await roles.findOne({ nameKey: 'admin' });
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  async function account(name, actions) {
    const roleId = actions
      ? (
          await roles.insertOne({
            name,
            nameKey: name,
            permissions: {
              projects: actions,
              clients: ['view'],
              services: ['view'],
            },
          })
        ).insertedId
      : adminRole._id;
    const email = name + '@example.test';
    const { insertedId } = await db.collection('users').insertOne({
      name,
      email,
      roleId,
      userType: actions ? 'staff' : 'admin',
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
  [admin] = await account('admin');
  [editor, editorId] = await account('editor', [
    'view',
    'create',
    'edit',
    'delete',
  ]);
  [viewer, viewerId] = await account('viewer', ['view']);
  [notesReader, notesReaderId] = await account('reviewer', [
    'view',
    'view_internal_notes',
  ]);
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

it('returns portfolio totals beyond directory page limits and scopes staff counts', async () => {
  const beforeAdmin = (await admin.get('/api/projects/portfolio').expect(200))
    .body;
  const beforeStaff = (await editor.get('/api/projects/portfolio').expect(200))
    .body;
  const { id: clientId } = await client('Portfolio Counts Client');
  const created = [];
  for (let index = 0; index < 12; index += 1) {
    const record = await project(clientId, `Portfolio project ${index}`, {
      status: index % 2 ? 'planned' : 'active',
      ...(index === 0 && { dueAt: past }),
    });
    created.push(record);
  }
  await assign(editorId, clientId);
  for (const record of created.slice(0, 9))
    await assign(editorId, clientId, record.id);

  const adminCounts = (await admin.get('/api/projects/portfolio').expect(200))
    .body;
  expect(adminCounts.total - beforeAdmin.total).toBe(12);
  expect(adminCounts.active - beforeAdmin.active).toBe(6);
  expect(adminCounts.planned - beforeAdmin.planned).toBe(6);
  expect(adminCounts.overdue - beforeAdmin.overdue).toBe(1);

  const staffCounts = (await editor.get('/api/projects/portfolio').expect(200))
    .body;
  expect(staffCounts.total - beforeStaff.total).toBe(9);
  expect(staffCounts.active - beforeStaff.active).toBe(5);
  expect(staffCounts.planned - beforeStaff.planned).toBe(4);
  expect(staffCounts.atRisk).toBeNull();
  await editor
    .get('/api/projects/directory')
    .query({ page: 1, pageSize: 8 })
    .expect(200)
    .expect(({ body }) => expect(body.total).toBeGreaterThan(8));
  const projectIds = created.map(({ id }) => new ObjectId(id));
  await db
    .collection('assignments')
    .deleteMany({ projectId: { $in: projectIds } });
  await db.collection('projects').deleteMany({ _id: { $in: projectIds } });
});

it('requires both client and project assignments and audits indistinguishable 403 responses', async () => {
  const { id: clientId } = await client('Scope Client');
  const assigned = await project(clientId, 'Scope Assigned');
  const hidden = await project(clientId, 'Scope Sibling');
  const hiddenMilestone = await milestone(hidden.id, 'Hidden milestone');
  await assign(editorId, clientId, assigned.id);
  const original = await editor.get(url(assigned.id)).expect(403);
  const missing = await editor.get(url(String(new ObjectId()))).expect(403);
  expect(original.body).toEqual(missing.body);
  await editor.get('/api/projects').expect(200, []);
  await editor
    .get('/api/scope-options?module=projects&projectId=' + assigned.id)
    .expect(403);
  await assign(editorId, clientId);
  await editor.get(url(assigned.id)).expect(200);
  for (const subpath of [
    '',
    '/profile',
    '/milestones',
    '/deliverables',
    '/team',
    '/activity',
  ]) {
    await editor.get(url(hidden.id) + subpath).expect(403);
  }
  await editor.get('/api/milestones/' + hiddenMilestone.id).expect(403);
  await write(editor.post('/api/milestones'))
    .send({ projectId: hidden.id, clientId, name: 'Unauthorized' })
    .expect(403);
  await write(editor.patch(url(hidden.id)))
    .send({ name: 'Unauthorized' })
    .expect(403);
  await write(editor.delete(url(hidden.id))).expect(403);
  await assign(viewerId, clientId);
  await assign(viewerId, clientId, assigned.id);
  await viewer.get(url(assigned.id)).expect(200);
  await write(viewer.patch(url(assigned.id)))
    .send({ name: 'Unauthorized' })
    .expect(403);
  await write(viewer.post(url(assigned.id) + '/milestones'))
    .send({ name: 'Unauthorized' })
    .expect(403);
  const logs = await db
    .collection('auditLogs')
    .find({
      actorId: new ObjectId(editorId),
      recordId: new ObjectId(hidden.id),
      module: 'projects',
      outcome: 'denied',
    })
    .toArray();
  expect(logs.map(({ action }) => action)).toEqual(
    expect.arrayContaining(['view', 'edit', 'delete']),
  );
});

it('searches and paginates project results and filters by status, client, and assigned staff', async () => {
  const { id: first } = await client('Directory First Client');
  const { id: second } = await client('Directory Second Client');
  const a = await project(first, 'Directory A', {
    status: 'active',
    description: 'Independent brief',
  });
  const b = await project(first, 'Directory B', { status: 'on_hold' });
  const c = await project(second, 'Directory C', { status: 'cancelled' });
  await assign(viewerId, first);
  await assign(viewerId, first, a.id);
  await assign(viewerId, first, b.id);
  await assign(editorId, first);
  await assign(editorId, first, b.id);
  await assign(viewerId, second, c.id);
  for (const [page, expected] of [
    [1, a.id],
    [2, b.id],
  ]) {
    await viewer
      .get('/api/projects/directory')
      .query({ search: 'directory', page, pageSize: 1 })
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ total: 2, page });
        expect(body.items.map(({ id }) => id)).toEqual([expected]);
      });
  }
  await viewer
    .get('/api/projects/directory')
    .query({ clientId: first, staffId: editorId, status: 'on_hold' })
    .expect(200)
    .expect(({ body }) =>
      expect(body.items.map(({ id }) => id)).toEqual([b.id]),
    );
  await viewer
    .get('/api/projects/directory')
    .query({ search: 'independent brief' })
    .expect(200)
    .expect(({ body }) =>
      expect(body.items.map(({ id }) => id)).toEqual([a.id]),
    );
  await admin
    .get('/api/projects/directory')
    .query({ clientId: second, status: 'cancelled' })
    .expect(200)
    .expect(({ body }) =>
      expect(body.items.map(({ id }) => id)).toEqual([c.id]),
    );
  await viewer
    .get('/api/projects/options')
    .expect(200)
    .expect(({ body }) => {
      expect(body.clients.map(({ id }) => id)).toContain(first);
      expect(body.clients.map(({ id }) => id)).not.toContain(second);
      expect(body.staff.map(({ id }) => id)).toContain(editorId);
    });
});

it('calculates progress, overdue flags, order, and explicit completion from stored milestones', async () => {
  const { id: clientId } = await client('Milestone Client');
  const { id } = await project(clientId, 'Project Timeline', {
    status: 'active',
    dueAt: future,
  });
  const overdue = await milestone(id, 'Late milestone', { dueAt: past });
  const done = await milestone(id, 'Finished milestone', {
    status: 'done',
    dueAt: past,
  });
  const later = await milestone(id, 'Later milestone');
  const delivery = await create(admin, 'projects/' + id + '/deliverables', {
    name: 'Late delivery',
    dueAt: '1999-01-01',
  });
  expect(overdue).toMatchObject({
    overdue: true,
    shared: false,
    status: 'pending',
  });
  expect(done).toMatchObject({ overdue: false, shared: false });
  expect(later).toMatchObject({ overdue: false, dueAt: null });
  expect(delivery).toMatchObject({ overdue: true, shared: false });
  await admin
    .get(url(id))
    .expect(200)
    .expect(({ body }) => {
      expect(body.progress).toMatchObject({
        completed: 1,
        total: 3,
        percent: 33,
        nextMilestone: { id: overdue.id, overdue: true },
        nearestDeadline: {
          id: delivery.id,
          kind: 'deliverable',
          overdue: true,
        },
      });
    });
  await write(admin.put(url(id) + '/milestones/order'))
    .send({ milestoneIds: [later.id, overdue.id, overdue.id] })
    .expect(400);
  await write(admin.put(url(id) + '/milestones/order'))
    .send({ milestoneIds: [later.id, done.id, overdue.id] })
    .expect(200);
  await admin
    .get(url(id))
    .expect(200)
    .expect(({ body }) =>
      expect(body.progress.nextMilestone.id).toBe(later.id),
    );
  await write(admin.patch(url(id)))
    .send({ status: 'completed' })
    .expect(409)
    .expect(({ body }) => expect(body.code).toBe('OPEN_MILESTONES'));
  await write(admin.patch(url(id)))
    .send({ status: 'completed', confirmOpenMilestones: true })
    .expect(200);
  await write(admin.patch(url(id) + '/milestones/' + done.id))
    .send({ status: 'pending' })
    .expect(409);
  await write(admin.patch(url(id) + '/milestones/' + overdue.id))
    .send({ status: 'done' })
    .expect(200)
    .expect(({ body }) => expect(body.overdue).toBe(false));
  await write(admin.delete(url(id) + '/milestones/' + later.id)).expect(204);
  await admin
    .get(url(id))
    .expect(200)
    .expect(({ body }) =>
      expect(body.progress).toMatchObject({
        completed: 2,
        total: 2,
        percent: 100,
        nextMilestone: null,
      }),
    );
  await admin
    .get(url(id) + '/activity')
    .expect(200)
    .expect(({ body }) => {
      expect(body.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'milestone_added',
            subject: 'Late milestone',
          }),
          expect.objectContaining({
            action: 'milestone_changed',
            subject: 'Late milestone',
          }),
          expect.objectContaining({
            action: 'milestone_completed',
            subject: 'Late milestone',
          }),
          expect.objectContaining({ action: 'milestones_reordered' }),
          expect.objectContaining({
            action: 'status_change',
            from: 'active',
            to: 'completed',
          }),
        ]),
      );
    });
});

it('validates milestone dependency scope, cycles, and completion order', async () => {
  const { id: clientId } = await client('Dependency Client');
  const { id: projectId } = await project(clientId, 'Dependency Project');
  const foundation = await milestone(projectId, 'Foundation');
  const launch = await milestone(projectId, 'Launch', {
    dependsOnIds: [foundation.id],
  });
  expect(launch.dependsOn).toEqual([
    expect.objectContaining({ id: foundation.id, name: 'Foundation' }),
  ]);
  await write(
    admin.delete(url(projectId) + '/milestones/' + foundation.id),
  ).expect(409);
  await write(admin.patch(url(projectId) + '/milestones/' + launch.id))
    .send({ status: 'done' })
    .expect(409);
  await write(admin.patch(url(projectId) + '/milestones/' + foundation.id))
    .send({ dependsOnIds: [launch.id] })
    .expect(400);
  await write(admin.patch(url(projectId) + '/milestones/' + foundation.id))
    .send({ status: 'done' })
    .expect(200);
  await write(admin.patch(url(projectId) + '/milestones/' + launch.id))
    .send({ status: 'done' })
    .expect(200);
});

it('keeps concurrent milestone additions and completion from bypassing confirmation', async () => {
  const { id: clientId } = await client('Concurrency Client');
  const { id } = await project(clientId, 'Concurrency Project', {
    status: 'active',
  });
  const results = await Promise.all([
    write(admin.patch(url(id))).send({ status: 'completed' }),
    write(admin.post(url(id) + '/milestones')).send({ name: 'Open milestone' }),
  ]);
  expect(results.filter(({ status }) => status === 409)).toHaveLength(1);
  const { body } = await admin.get(url(id)).expect(200);
  expect(
    body.status === 'completed'
      ? body.progress.total
      : body.progress.total - body.progress.completed,
  ).toBe(body.status === 'completed' ? 0 : 1);
});

it('validates required clients, date order, project status, notes access, and soft archive behavior', async () => {
  const { id: clientId } = await client('Validation Client');
  await write(admin.post('/api/projects'))
    .send({ name: 'No client' })
    .expect(400);
  await write(admin.post('/api/projects'))
    .send({
      clientId,
      name: 'Bad dates',
      startsAt: '2026-01-02',
      dueAt: '2026-01-01',
    })
    .expect(400);
  await write(admin.post('/api/projects'))
    .send({ clientId, name: 'Bad stage', status: 'paused' })
    .expect(400);
  await write(admin.post('/api/projects'))
    .send({ clientId, name: 'Forged progress', progress: 100 })
    .expect(400);
  await write(editor.post('/api/projects'))
    .send({ clientId, name: 'Unassigned on creation' })
    .expect(403);
  for (const id of [editorId, viewerId, notesReaderId])
    await assign(id, clientId);
  const privateNote = 'Private customer planning';
  const work = await project(clientId, 'Validation Project', {
    internalNotes: privateNote,
    status: 'on_hold',
    priority: 'urgent',
    startsAt: '2026-01-01',
    dueAt: '2026-01-01',
  });
  for (const id of [editorId, viewerId, notesReaderId])
    await assign(id, clientId, work.id);
  await notesReader
    .get(url(work.id))
    .expect(200)
    .expect(({ body }) =>
      expect(body).toMatchObject({
        internalNotes: privateNote,
        internalNotesVisibility: 'internal',
        shared: false,
        startsAt: '2026-01-01T00:00:00.000Z',
        dueAt: '2026-01-01T23:59:59.999Z',
      }),
    );
  for (const path of [
    url(work.id),
    url(work.id) + '/profile',
    url(work.id) + '/activity',
    '/api/projects',
    '/api/projects/directory',
    '/api/projects/options',
  ]) {
    const response = await viewer.get(path).expect(200);
    expect(response.text).not.toContain(privateNote);
    expect(response.text).not.toContain('internalNotes');
  }
  await write(editor.patch(url(work.id)))
    .send({ internalNotes: 'Unauthorized' })
    .expect(403);
  await write(editor.patch(url(work.id)))
    .send({ dueAt: '2025-12-31' })
    .expect(400);
  await write(editor.post(url(work.id) + '/milestones'))
    .send({ name: 'Too soon', dueAt: '2025-12-31' })
    .expect(400);
  const own = await create(editor, 'projects', {
    clientId,
    name: 'Staff-created project',
  });
  await editor.get(url(own.id)).expect(200);
  await write(viewer.delete(url(work.id))).expect(403);
  await write(editor.delete(url(work.id))).expect(204);
  expect(
    await db.collection('projects').findOne({ _id: new ObjectId(work.id) }),
  ).toMatchObject({
    archivedAt: expect.any(Date),
    internalNotes: privateNote,
    shared: false,
  });
  await admin.get(url(work.id)).expect(404);
  await viewer.get(url(work.id)).expect(403);
  await viewer.get(url(work.id) + '?archived=true').expect(200);
  await write(editor.patch(url(work.id)))
    .send({ name: 'Archived edit' })
    .expect(403);
  await viewer
    .get(url(work.id) + '/activity?archived=true')
    .expect(200)
    .expect(({ body }) =>
      expect(body.items[0]).toMatchObject({ action: 'archive' }),
    );
});

it('links only eligible service deliverables and records team and deliverable updates in shared activity', async () => {
  const { id: clientId } = await client('Link Client');
  const { id } = await project(clientId, 'Link Project');
  const sibling = await project(clientId, 'Link Sibling');
  const internalMilestone = await milestone(id, 'Internal milestone');
  expect(internalMilestone.shared).toBe(false);
  const parentService = await create(admin, 'services', {
    clientId,
    name: 'Parent Service',
    deliverables: [
      { name: 'Published draft', frequency: 'monthly', target: 1 },
    ],
  });
  const siblingService = await create(admin, 'services', {
    clientId,
    projectId: sibling.id,
    name: 'Sibling Service',
    frequency: 'weekly',
    target: 1,
  });
  await assign(editorId, clientId);
  await assign(editorId, clientId, id);
  await editor
    .get(url(id) + '/service-deliverables')
    .expect(200)
    .expect(({ body }) =>
      expect(body).toEqual([
        {
          serviceId: parentService.id,
          serviceName: parentService.name,
          name: 'Published draft',
        },
      ]),
    );
  await write(editor.post(url(id) + '/deliverables'))
    .send({
      name: 'Wrong service',
      serviceDeliverable: {
        serviceId: siblingService.id,
        name: siblingService.name,
      },
    })
    .expect(400);
  await write(editor.post(url(id) + '/deliverables'))
    .send({ name: 'Unsupported upload', fileId: new ObjectId().toHexString() })
    .expect(400);
  const delivery = await create(editor, 'projects/' + id + '/deliverables', {
    name: 'Initial deliverable',
    dueAt: past,
    serviceDeliverable: {
      serviceId: parentService.id,
      name: 'Published draft',
    },
  });
  expect(delivery.shared).toBe(false);
  expect(delivery.serviceDeliverable).toMatchObject({
    serviceId: parentService.id,
    name: 'Published draft',
  });
  await write(editor.patch(url(id) + '/deliverables/' + delivery.id))
    .send({ name: 'Final deliverable', status: 'done' })
    .expect(200)
    .expect(({ body }) =>
      expect(body).toMatchObject({
        overdue: false,
        serviceDeliverable: delivery.serviceDeliverable,
      }),
    );
  await write(editor.post(url(id) + '/team'))
    .send({ userId: viewerId })
    .expect(400);
  await assign(viewerId, clientId);
  const { id: assignmentId } = await create(
    editor,
    'projects/' + id + '/team',
    { userId: viewerId },
  );
  await viewer.get(url(id)).expect(200);
  await viewer
    .get(url(id) + '/team')
    .expect(200)
    .expect(({ body }) => expect(body).not.toHaveProperty('available'));
  await write(editor.delete(url(id) + '/team/' + assignmentId)).expect(204);
  await viewer.get(url(id)).expect(403);
  await write(editor.patch(url(id)))
    .send({ description: 'Edited scope' })
    .expect(200);
  const { body } = await editor.get(url(id) + '/activity').expect(200);
  expect(body.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ action: 'create' }),
      expect.objectContaining({ action: 'edit' }),
      expect.objectContaining({
        action: 'deliverable_added',
        subject: 'Initial deliverable',
      }),
      expect.objectContaining({
        action: 'deliverable_changed',
        subject: 'Final deliverable',
      }),
      expect.objectContaining({
        module: 'team',
        action: 'assignment_create',
        subject: 'viewer',
      }),
      expect.objectContaining({
        module: 'team',
        action: 'assignment_delete',
        subject: 'viewer',
      }),
    ]),
  );
  const times = body.items.map(({ createdAt }) => Date.parse(createdAt));
  expect(times).toEqual([...times].sort((a, b) => b - a));
});

it('preserves identifiers and converts statuses on old milestone and deliverable records', async () => {
  const { id: clientId } = await client('Migration Client');
  const { insertedId: projectId } = await db
    .collection('projects')
    .insertOne({ name: 'Legacy Project', clientId: new ObjectId(clientId) });
  const legacy = {
    clientId: new ObjectId(clientId),
    projectId,
    name: 'Legacy handoff',
    dueAt: new Date(past),
    status: 'completed',
  };
  const oldMilestone = await db
    .collection('milestones')
    .insertOne({ ...legacy });
  const oldDeliverable = await db
    .collection('deliverables')
    .insertOne({ ...legacy, name: 'Legacy package', status: 'active' });
  await initializeProjectItems(db);
  await initializeProjectItems(db);
  await admin
    .get(url(projectId) + '/milestones')
    .expect(200)
    .expect(({ body }) =>
      expect(body).toEqual([
        expect.objectContaining({
          id: String(oldMilestone.insertedId),
          status: 'done',
          overdue: false,
        }),
      ]),
    );
  await admin
    .get(url(projectId) + '/deliverables')
    .expect(200)
    .expect(({ body }) =>
      expect(body).toEqual([
        expect.objectContaining({
          id: String(oldDeliverable.insertedId),
          status: 'in_progress',
          overdue: true,
        }),
      ]),
    );
});
