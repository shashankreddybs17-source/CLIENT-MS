import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/db/database.js';
import { hashPassword } from '../src/security/passwords.js';
import {
  calculateProjectHealth,
  deliverProjectSnapshot,
  enqueueProjectSnapshots,
  overdueSplit,
  projectHealthDefaults,
  waitingDays,
} from '../src/features/projects/extensions.js';

const origin = 'http://localhost:5180';
const write = (operation) =>
  operation.set('Origin', origin).set('X-Portal-Request', '1');
let mongo;
let connection;
let db;
let admin;
let staff;
let restricted;
let staffId;
const projectPath = (id) => `/api/projects/${id}`;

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
  db = connection.db('project_extensions');
  await initializeDatabase(db);
  const app = createApp({
    db,
    config: { clientOrigin: origin, secureCookies: false },
  });
  const roles = db.collection('roles');
  const adminRole = await roles.findOne({ nameKey: 'admin' });
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);
  async function account(name, permissions) {
    const roleId = permissions
      ? (await roles.insertOne({ name, nameKey: name, permissions })).insertedId
      : adminRole._id;
    const inserted = await db.collection('users').insertOne({
      name,
      email: `${name}@example.test`,
      roleId,
      userType: permissions ? 'staff' : 'admin',
      passwordHash,
      status: 'active',
      securityVersion: 1,
      mustChangePassword: false,
    });
    const agent = request.agent(app);
    await write(agent.post('/api/auth/login'))
      .send({ email: `${name}@example.test`, password })
      .expect(200);
    return [agent, String(inserted.insertedId)];
  }
  [admin] = await account('admin');
  [staff, staffId] = await account('project-staff', {
    projects: [
      'view',
      'edit',
      'health.view',
      'waiting.edit',
      'templates.view',
      'snapshots.view',
      'snapshots.publish',
    ],
    tasks: ['view', 'edit'],
    clients: ['view'],
    requests: ['create'],
  });
  [restricted] = await account('project-restricted', {
    projects: ['view'],
    clients: ['view'],
  });
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

it('applies every health penalty, caps, and status thresholds from backend rules', async () => {
  const clientId = new ObjectId();
  const projectId = new ObjectId();
  const now = new Date('2026-01-20T00:00:00Z');
  const project = {
    _id: projectId,
    clientId,
    startsAt: new Date('2026-01-01'),
    dueAt: new Date('2026-01-10'),
    status: 'active',
    milestones: Array.from({ length: 5 }, (_, i) => ({
      _id: new ObjectId(),
      name: `late ${i}`,
      dueAt: new Date('2026-01-01'),
      status: 'pending',
      archivedAt: null,
    })),
  };
  await db.collection('tasks').insertMany(
    Array.from({ length: 12 }, (_, i) => ({
      _id: new ObjectId(),
      clientId,
      projectId,
      name: `task ${i}`,
      status: i < 7 ? 'blocked' : 'todo',
      dueAt: new Date('2026-01-01'),
      createdAt: new Date('2026-01-01'),
      archivedAt: null,
    })),
  );
  await db.collection('approvals').insertMany(
    Array.from({ length: 5 }, () => ({
      _id: new ObjectId(),
      clientId,
      projectId,
      stage: 'pending_internal',
      createdAt: new Date('2026-01-01'),
      archivedAt: null,
    })),
  );
  const health = await calculateProjectHealth(db, project, now);
  expect(health.counts).toEqual({
    overdueMilestones: 5,
    overdueTasks: 12,
    blockedTasks: 7,
    pendingApprovals: 5,
  });
  expect(health.reasons.map(({ pointsLost }) => pointsLost)).toEqual([
    30, 20, 15, 15, 15,
  ]);
  expect(health.score).toBe(5);
  expect(health.status).toBe('red');
  expect(projectHealthDefaults.thresholds).toEqual({ green: 80, amber: 50 });
  await db.collection('workspaceSettings').updateOne(
    { _id: 'project-health' },
    {
      $set: {
        rules: {
          ...projectHealthDefaults,
          thresholds: { green: 100, amber: 70 },
        },
      },
    },
    { upsert: true },
  );
  const green = await calculateProjectHealth(
    db,
    { _id: new ObjectId(), clientId, milestones: [] },
    now,
  );
  const amber = await calculateProjectHealth(
    db,
    {
      _id: new ObjectId(),
      clientId,
      milestones: [0, 1].map(() => ({
        _id: new ObjectId(),
        dueAt: new Date('2026-01-01'),
        status: 'pending',
        archivedAt: null,
      })),
    },
    now,
  );
  expect(green).toMatchObject({ score: 100, status: 'green' });
  expect(amber).toMatchObject({ score: 70, status: 'amber' });
  await db.collection('workspaceSettings').deleteOne({ _id: 'project-health' });
});

it('counts waiting periods, records clears, and splits milestone delay', async () => {
  const now = new Date('2026-01-10T00:00:00Z');
  const waiting = {
    active: true,
    askedAt: new Date('2026-01-07T00:00:00Z'),
    periods: [{ askedAt: new Date('2026-01-07T00:00:00Z') }],
  };
  expect(waitingDays(waiting, now)).toBe(3);
  const split = overdueSplit(
    {
      dueAt: new Date('2026-01-05T00:00:00Z'),
      status: 'pending',
      waitingOnClient: waiting,
    },
    {},
    now,
  );
  expect(split).toEqual({ overdueDays: 5, waitingDays: 3, ourDelayDays: 2 });
  const clientId = (await create(admin, 'clients', { name: 'Waiting client' }))
    .id;
  const project = await create(admin, 'projects', {
    clientId,
    name: 'Waiting project',
    status: 'active',
  });
  await write(admin.post(projectPath(project.id) + '/waiting'))
    .send({ waiting: true, whatNeeded: 'Client approval', createRequest: true })
    .expect(200);
  await write(admin.post(projectPath(project.id) + '/waiting'))
    .send({ waiting: true, whatNeeded: 'Client approval', createRequest: true })
    .expect(200);
  expect(
    await db.collection('requests').countDocuments({
      projectId: new ObjectId(project.id),
      category: 'Waiting on client',
    }),
  ).toBe(1);
  const cleared = await write(admin.post(projectPath(project.id) + '/waiting'))
    .send({ waiting: false })
    .expect(200);
  expect(cleared.body.waitingOnClient).toMatchObject({
    active: false,
    clearedByName: 'admin',
  });
  expect(cleared.body.waitingOnClient.periods[0].clearedAt).toBeTruthy();
});

it('applies templates relative to start date and idempotently inserts project items and tasks', async () => {
  const clientId = (await create(admin, 'clients', { name: 'Template client' }))
    .id;
  const project = await create(admin, 'projects', {
    clientId,
    name: 'Template project',
    startsAt: '2026-04-01T00:00:00.000Z',
  });
  const template = await create(admin, 'projects/templates', {
    name: 'Launch template',
    milestones: [{ name: 'Kickoff', daysAfterStart: 7 }],
    deliverables: [{ name: 'Launch report', daysAfterStart: 14 }],
    tasks: [{ name: 'Prepare brief', daysAfterStart: 2 }],
  });
  const path = projectPath(project.id) + '/templates/' + template.id + '/apply';
  await write(admin.post(path))
    .expect(200)
    .expect(({ body }) => expect(body.applied).toBe(true));
  await write(admin.post(path))
    .expect(200)
    .expect(({ body }) => expect(body.applied).toBe(false));
  const saved = await db
    .collection('projects')
    .findOne({ _id: new ObjectId(project.id) });
  expect(saved.milestones).toHaveLength(1);
  expect(saved.milestones[0].dueAt.toISOString()).toBe(
    '2026-04-08T00:00:00.000Z',
  );
  expect(saved.deliverables[0].dueAt.toISOString()).toBe(
    '2026-04-15T00:00:00.000Z',
  );
  const generatedTasks = await db
    .collection('tasks')
    .find({ sourceProjectTemplateTaskKey: { $exists: true } })
    .toArray();
  expect(generatedTasks).toHaveLength(1);
  expect(generatedTasks[0].dueAt.toISOString()).toBe(
    '2026-04-03T00:00:00.000Z',
  );
});

it('creates one weekly snapshot per project and rejects changes after publication', async () => {
  const clientId = (await create(admin, 'clients', { name: 'Snapshot client' }))
    .id;
  const project = await create(admin, 'projects', {
    clientId,
    name: 'Snapshot project',
    status: 'active',
  });
  const now = new Date('2026-05-20T12:00:00Z');
  await enqueueProjectSnapshots(db, now);
  await enqueueProjectSnapshots(db, now);
  const jobKey = `project-snapshot/${project.id}/2026-05-18`;
  expect(
    await db.collection('scheduledJobs').countDocuments({ _id: jobKey }),
  ).toBe(1);
  await deliverProjectSnapshot(
    db,
    { projectId: project.id, weekKey: '2026-05-18' },
    now,
  );
  await deliverProjectSnapshot(
    db,
    { projectId: project.id, weekKey: '2026-05-18' },
    now,
  );
  expect(
    await db.collection('projectSnapshots').countDocuments({
      projectId: new ObjectId(project.id),
      weekKey: '2026-05-18',
    }),
  ).toBe(1);
  await write(
    admin.post(projectPath(project.id) + '/snapshots/2026-05-18/publish'),
  )
    .expect(200)
    .expect(({ body }) => expect(body.shared).toBe(true));
  await write(admin.patch(projectPath(project.id) + '/snapshots/2026-05-18'))
    .send({ note: 'later edit' })
    .expect(409);
});

it('enforces new endpoint permission and assignment scope failures with audit records', async () => {
  const clientId = (
    await create(admin, 'clients', { name: 'Hidden extension client' })
  ).id;
  const project = await create(admin, 'projects', {
    clientId,
    name: 'Hidden extension project',
  });
  await staff.get(projectPath(project.id) + '/health').expect(403);
  await staff.get(projectPath(project.id) + '/snapshots').expect(403);
  await restricted.get(projectPath(project.id) + '/health').expect(403);
  await write(restricted.post(projectPath(project.id) + '/waiting'))
    .send({ waiting: true, whatNeeded: 'Need details' })
    .expect(403);
  await staff.get(projectPath(project.id) + '/snapshots').expect(403);
  await db.collection('assignments').insertOne({
    userId: new ObjectId(staffId),
    clientId: new ObjectId(clientId),
    projectId: null,
  });
  await db.collection('assignments').insertOne({
    userId: new ObjectId(staffId),
    clientId: new ObjectId(clientId),
    projectId: new ObjectId(project.id),
  });
  await staff.get(projectPath(project.id) + '/health').expect(200);
  const logs = await db
    .collection('auditLogs')
    .find({ module: 'projects', outcome: 'denied' })
    .toArray();
  expect(logs.length).toBeGreaterThan(0);
  await staff.get('/api/projects/templates').expect(200);
  await staff.get('/api/projects/templates/missing').expect(404);
});

it('audits scope and permission denials across task, milestone, template, snapshot, and settings endpoints', async () => {
  const clientId = (
    await create(admin, 'clients', { name: 'Extension access client' })
  ).id;
  const project = await create(admin, 'projects', {
    clientId,
    name: 'Extension access project',
  });
  const milestone = await create(admin, `projects/${project.id}/milestones`, {
    name: 'Access milestone',
  });
  const task = await create(admin, 'tasks', {
    clientId,
    projectId: project.id,
    name: 'Access task',
  });
  const template = await create(admin, 'projects/templates', {
    name: 'Access template',
  });
  await db.collection('projectSnapshots').insertOne({
    projectId: new ObjectId(project.id),
    clientId: new ObjectId(clientId),
    weekKey: '2026-06-01',
    weekStart: new Date('2026-06-01'),
    publishedAt: null,
    shared: false,
    note: '',
    createdAt: new Date(),
  });

  const scopeFailures = [
    staff.get(projectPath(project.id) + '/health'),
    write(staff.post(projectPath(project.id) + '/waiting')).send({
      waiting: true,
      whatNeeded: 'Scope',
    }),
    write(
      staff.post(
        `${projectPath(project.id)}/milestones/${milestone.id}/waiting`,
      ),
    ).send({ waiting: true, whatNeeded: 'Scope' }),
    write(staff.post('/api/tasks/' + task.id + '/waiting')).send({
      waiting: true,
      whatNeeded: 'Scope',
    }),
    staff.get(projectPath(project.id) + '/snapshots'),
    write(staff.patch(projectPath(project.id) + '/snapshots/2026-06-01')).send({
      note: 'Scope',
    }),
    write(
      staff.post(projectPath(project.id) + '/snapshots/2026-06-01/publish'),
    ),
    write(
      staff.post(`${projectPath(project.id)}/templates/${template.id}/apply`),
    ),
  ];
  for (const operation of scopeFailures) await operation.expect(403);

  const permissionFailures = [
    restricted.get(projectPath(project.id) + '/health'),
    write(restricted.post(projectPath(project.id) + '/waiting')).send({
      waiting: true,
      whatNeeded: 'Permission',
    }),
    write(
      restricted.post(
        `${projectPath(project.id)}/milestones/${milestone.id}/waiting`,
      ),
    ).send({ waiting: true, whatNeeded: 'Permission' }),
    write(restricted.post('/api/tasks/' + task.id + '/waiting')).send({
      waiting: true,
      whatNeeded: 'Permission',
    }),
    restricted.get('/api/projects/templates'),
    write(restricted.post('/api/projects/templates')).send({
      name: 'Denied template',
    }),
    write(restricted.patch('/api/projects/templates/' + template.id)).send({
      name: 'Denied edit',
    }),
    write(restricted.delete('/api/projects/templates/' + template.id)),
    restricted.get(projectPath(project.id) + '/snapshots'),
    write(
      restricted.patch(projectPath(project.id) + '/snapshots/2026-06-01'),
    ).send({ note: 'Permission' }),
    write(
      restricted.post(
        projectPath(project.id) + '/snapshots/2026-06-01/publish',
      ),
    ),
    write(
      restricted.post(
        `${projectPath(project.id)}/templates/${template.id}/apply`,
      ),
    ),
    restricted.get('/api/workspace-settings/project-health'),
    write(restricted.put('/api/workspace-settings/project-health')).send(
      projectHealthDefaults,
    ),
  ];
  for (const operation of permissionFailures) await operation.expect(403);

  expect(
    await db.collection('auditLogs').countDocuments({ outcome: 'denied' }),
  ).toBeGreaterThanOrEqual(scopeFailures.length + permissionFailures.length);
});
