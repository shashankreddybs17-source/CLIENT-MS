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
let mongo;
let connection;
let db;
let staff;
let staffId;
let clientIds;
let projectIds;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  connection = await MongoClient.connect(mongo.getUri());
  db = connection.db('dashboard_counts_integration');
  await initializeDatabase(db);
  const role = await db.collection('roles').insertOne({
    name: 'Dashboard staff',
    nameKey: 'dashboard-staff',
    permissions: {
      dashboard: ['view'],
      clients: ['view'],
      projects: ['view'],
      tasks: ['view'],
      requests: ['view'],
      approvals: ['view'],
      meetings: ['view'],
    },
  });
  const password = randomBytes(24).toString('base64url');
  const { insertedId } = await db.collection('users').insertOne({
    name: 'Dashboard staff',
    email: 'dashboard-staff@example.test',
    userType: 'staff',
    roleId: role.insertedId,
    passwordHash: await hashPassword(password),
    status: 'active',
    securityVersion: 1,
    mustChangePassword: false,
  });
  staffId = insertedId;
  const app = createApp({ db, config: { clientOrigin, secureCookies: false } });
  staff = request.agent(app);
  await write(staff.post('/api/auth/login'))
    .send({ email: 'dashboard-staff@example.test', password })
    .expect(200);

  const clients = Array.from({ length: 20 }, (_, index) => ({
    name: `Dashboard client ${index}`,
    status: 'active',
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  clientIds = (await db.collection('clients').insertMany(clients)).insertedIds;
  const assignments = [];
  for (let index = 0; index < 10; index++) {
    assignments.push({
      userId: staffId,
      clientId: clientIds[index],
      projectId: null,
    });
  }

  const projects = Array.from({ length: 20 }, (_, index) => ({
    name: `Dashboard project ${index}`,
    clientId: clientIds[index % 20],
    status: index % 2 === 0 ? 'active' : 'planned',
    dueAt: index === 0 ? new Date(Date.now() - 86400000) : null,
    milestones:
      index === 0
        ? [
            {
              name: 'Late milestone',
              status: 'pending',
              dueAt: new Date(Date.now() - 86400000),
              archivedAt: null,
            },
          ]
        : [],
    deliverables:
      index === 0
        ? [
            {
              name: 'Late deliverable',
              status: 'in_progress',
              dueAt: new Date(Date.now() - 86400000),
              archivedAt: null,
            },
          ]
        : [],
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  projectIds = (await db.collection('projects').insertMany(projects))
    .insertedIds;
  for (let index = 0; index < 10; index++) {
    assignments.push({
      userId: staffId,
      clientId: clientIds[index],
      projectId: projectIds[index],
    });
  }
  await db.collection('assignments').insertMany(assignments);

  const tasks = Array.from({ length: 24 }, (_, index) => ({
    name: `Dashboard task ${index}`,
    clientId: clientIds[index < 12 ? index % 10 : 10 + (index % 10)],
    projectId: null,
    assigneeId: staffId,
    status: index === 11 ? 'done' : 'todo',
    ...(index === 11 && { completedAt: new Date() }),
    dueAt: index < 3 ? new Date(Date.now() - 3600000) : null,
    archivedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  await db.collection('tasks').insertMany(tasks);
  await db.collection('tasks').insertMany(
    Array.from({ length: 9 }, (_, index) => ({
      name: `Dashboard deadline task ${index}`,
      clientId: clientIds[index % 10],
      projectId: null,
      assigneeId: staffId,
      status: 'todo',
      dueAt: new Date(Date.now() + 2 * 86400000),
      archivedAt: null,
    })),
  );
  await db.collection('approvals').insertMany(
    Array.from({ length: 12 }, (_, index) => ({
      name: `Dashboard approval ${index}`,
      clientId: clientIds[index < 10 ? index : 10 + (index % 10)],
      projectId: null,
      stage: 'pending_internal',
      archivedAt: null,
    })),
  );
  await db.collection('meetings').insertMany(
    Array.from({ length: 12 }, (_, index) => ({
      name: `Dashboard meeting ${index}`,
      clientId: clientIds[index < 10 ? index : 10 + (index % 10)],
      projectId: null,
      status: 'scheduled',
      startsAt: new Date(Date.now() + (index + 1) * 3600000),
      participants: [{ userId: staffId }],
      archivedAt: null,
    })),
  );
  await db.collection('requests').insertMany(
    Array.from({ length: 20 }, (_, index) => ({
      name: `Dashboard request ${index}`,
      clientId: clientIds[index],
      projectId: null,
      status: index < 12 ? 'new' : 'closed',
      priority: index % 3 === 0 ? 'urgent' : 'normal',
      category: index % 2 ? 'Content' : 'Technical',
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  );
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

it('calculates dashboard totals beyond list limits and scopes clients and projects', async () => {
  const { body } = await staff.get('/api/dashboard').expect(200);
  expect(new Set(body.filterOptions.clients.map(({ id }) => id))).toEqual(
    new Set(Object.values(clientIds).slice(0, 10).map(String)),
  );
  expect(new Set(body.filterOptions.projects.map(({ id }) => id))).toEqual(
    new Set(Object.values(projectIds).slice(0, 10).map(String)),
  );

  expect(body.panels.approvals).toHaveLength(8);
  expect(body.panels.meetings).toHaveLength(8);
  expect(body.counts).toMatchObject({
    assignedTasks: 21,
    pendingTasks: 20,
    activeProjects: 5,
    activeClients: 10,
    approvalsAwaitingAction: 10,
    upcomingMeetings: 10,
    openRequests: 10,
    overdueItems: 6,
  });
  expect(body.counts.taskStatuses).toEqual({ todo: 20, done: 1 });
  expect(body.counts.projectStatuses).toEqual({ active: 5, planned: 5 });
  expect(body.counts.deadlinesByDay).toHaveLength(14);
  expect(
    body.counts.deadlinesByDay.reduce((sum, { count }) => sum + count, 0),
  ).toBe(9);
});

it('filters Dashboard records by accessible client and project and denies unassigned filters', async () => {
  const { body } = await staff
    .get('/api/dashboard?clientId=' + clientIds[0])
    .expect(200);
  expect(body.counts.activeClients).toBe(1);
  expect(body.counts.activeProjects).toBe(1);
  expect(body.counts.openRequests).toBe(1);
  expect(
    body.panels.projects.every(
      ({ clientId }) => clientId === String(clientIds[0]),
    ),
  ).toBe(true);

  await staff.get('/api/dashboard?clientId=' + clientIds[15]).expect(403);
  await staff.get('/api/dashboard?projectId=' + projectIds[15]).expect(403);
  const activityRecordId = new ObjectId();
  await db.collection('auditLogs').insertMany([
    {
      actorId: staffId,
      action: 'edit',
      module: 'tasks',
      recordId: activityRecordId,
      clientId: clientIds[0],
      projectId: null,
      outcome: 'success',
      createdAt: new Date(),
    },
    {
      actorId: staffId,
      action: 'edit',
      module: 'tasks',
      recordId: new ObjectId(),
      clientId: clientIds[15],
      projectId: null,
      outcome: 'success',
      createdAt: new Date(),
    },
  ]);
  const activity = await staff.get('/api/dashboard').expect(200);
  expect(activity.body.panels.activity).toContainEqual(
    expect.objectContaining({ recordId: String(activityRecordId) }),
  );
  expect(
    activity.body.panels.activity.some(
      ({ recordId }) => recordId !== String(activityRecordId),
    ),
  ).toBe(false);
  expect(
    await db.collection('auditLogs').countDocuments({
      actorId: staffId,
      outcome: 'denied',
      module: { $in: ['clients', 'projects'] },
    }),
  ).toBeGreaterThanOrEqual(2);
});

it('validates Dashboard date filters and persists only authorized preferences', async () => {
  await staff.get('/api/dashboard?dateFrom=not-a-date').expect(400);
  await staff
    .get('/api/dashboard?dateFrom=2026-12-10&dateTo=2026-12-01')
    .expect(400);

  const { body } = await staff.get('/api/dashboard').expect(200);
  const preferences = {
    widgets: body.preferenceOptions.widgets,
    analytics: body.preferenceOptions.analytics,
    widgetOrder: [...body.preferenceOptions.widgets].reverse(),
  };
  await write(staff.put('/api/dashboard/preferences'))
    .send(preferences)
    .expect(200)
    .expect(({ body: saved }) => expect(saved).toEqual(preferences));
  await staff
    .get('/api/dashboard')
    .expect(200)
    .expect(({ body: saved }) =>
      expect(saved.preferences.widgetOrder).toEqual(preferences.widgetOrder),
    );

  await write(staff.put('/api/dashboard/preferences'))
    .send({ widgets: ['finance'], analytics: [], widgetOrder: ['finance'] })
    .expect(403);
  await write(staff.put('/api/dashboard/preferences'))
    .send({
      widgets: ['schedule', 'schedule'],
      analytics: [],
      widgetOrder: [...body.preferenceOptions.widgets],
    })
    .expect(400);
  expect(
    await db.collection('auditLogs').findOne({
      actorId: staffId,
      module: 'dashboard',
      action: 'edit',
      outcome: 'denied',
    }),
  ).toBeTruthy();
});

it('migrates legacy duplicate Dashboard widgets into one scheduled and action section', async () => {
  await db.collection('users').updateOne(
    { _id: staffId },
    {
      $set: {
        dashboardPreferences: {
          widgets: [
            'calendar',
            'meetings',
            'deadlines',
            'today',
            'approvals',
            'requests',
            'attention',
          ],
          analytics: ['deadlines', 'deadlines'],
          widgetOrder: [
            'calendar',
            'meetings',
            'deadlines',
            'today',
            'approvals',
            'requests',
            'attention',
          ],
        },
      },
    },
  );
  const { body } = await staff.get('/api/dashboard').expect(200);
  expect(
    body.preferences.widgets.filter((id) => id === 'schedule'),
  ).toHaveLength(1);
  expect(
    body.preferences.widgets.filter((id) => id === 'actionCenter'),
  ).toHaveLength(1);
  expect(
    body.preferences.widgetOrder.filter((id) => id === 'schedule'),
  ).toHaveLength(1);
  expect(
    body.preferences.widgetOrder.filter((id) => id === 'actionCenter'),
  ).toHaveLength(1);
  expect(
    body.preferences.analytics.filter((id) => id === 'deadlines'),
  ).toHaveLength(1);
});

it('returns completion trends using real task timestamps and bounded periods', async () => {
  const { body } = await staff.get('/api/dashboard?trendDays=7').expect(200);
  expect(body.analytics.workCompletion).toHaveLength(7);
  expect(body.analytics.workCompletionTotals).toEqual({
    created: 12,
    completed: 1,
  });
  await staff.get('/api/dashboard?trendDays=365').expect(400);
});
