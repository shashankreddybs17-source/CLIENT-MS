import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/db/database.js';
import {
  claimDueJob,
  deliverCalendarReminder,
  enqueueCalendarReminders,
  deliverReminder,
  enqueueMeetingReminders,
  firstSlot,
  reminderAt,
  runDueJob,
  materializeCalendarEvents,
  nextCalendarOccurrence,
} from '../src/features/operations/reminders.js';
import { materializeTasks } from '../src/features/operations/recurrence.js';
import { servicePeriod } from '../src/features/services/scheduling.js';
import { generateServicePeriod } from '../src/features/services/scheduling.js';
import { enqueueScorecardJobs } from '../src/features/operations/work-tracker.js';
import { hashPassword } from '../src/security/passwords.js';

const clientOrigin = 'http://localhost:5180';
const write = (operation) =>
  operation.set('Origin', clientOrigin).set('X-Portal-Request', '1');
let mongo;
let connection;
let db;
let app;
let admin;
let staff;
let observer;
let adminId;
let staffId;
let observerId;
let scope;
let otherScope;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  connection = await MongoClient.connect(mongo.getUri());
  db = connection.db('portal_operations');
  await initializeDatabase(db);
  app = createApp({ db, config: { clientOrigin, secureCookies: false } });
  const defaultRole = await db.collection('roles').findOne({ name: 'Admin' });
  const role = await db.collection('roles').insertOne({
    nameKey: 'operator',
    name: 'Operator',
    permissions: defaultRole.permissions,
    isAdminRole: false,
  });
  async function account(name, userType, roleId) {
    const email = name + '@example.test';
    const password = randomBytes(24).toString('base64url');
    const { insertedId } = await db.collection('users').insertOne({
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
    return [agent, insertedId.toHexString()];
  }
  [admin, adminId] = await account('administrator', 'admin', defaultRole._id);
  [staff, staffId] = await account('operator', 'staff', role.insertedId);
  [observer, observerId] = await account('observer', 'staff', role.insertedId);
  const clientId = (
    await write(admin.post('/api/clients'))
      .send({ name: 'Agency client', contactName: 'Sanjay' })
      .expect(201)
  ).body.id;
  const projectId = (
    await write(admin.post('/api/projects'))
      .send({ name: 'Project Alpha', clientId, status: 'active' })
      .expect(201)
  ).body.id;
  const other = (
    await write(admin.post('/api/projects'))
      .send({ name: 'Project Beta', clientId })
      .expect(201)
  ).body.id;
  scope = { clientId, projectId };
  otherScope = { clientId, projectId: other };
  for (const id of [staffId, observerId])
    await write(admin.post('/api/team/' + id + '/assignments'))
      .send(scope)
      .expect(201);
  await write(admin.post('/api/team/' + staffId + '/assignments'))
    .send({ clientId })
    .expect(201);
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

const create = async (agent, path, body) =>
  (
    await write(agent.post('/api/' + path))
      .send(body)
      .expect(201)
  ).body;
const update = async (agent, path, body) =>
  write(agent.patch('/api/' + path))
    .send(body)
    .expect(200);
const date = (day) => '2026-01-0' + day + 'T10:00:00.000Z';

it('connects service plans, private evidence, two-stage approvals, scoped reports, and project history', async () => {
  const { id: templateId } = await create(admin, 'service-templates', {
    name: 'Local visibility plan',
    frequency: 'daily',
    target: 2,
    evidenceRequired: true,
    approval: 'client',
  });
  const service = await create(staff, 'services', {
    ...scope,
    name: 'Map listing delivery',
    frequency: 'daily',
    target: 2,
    templateId,
    evidenceRequired: true,
    approval: 'client',
  });
  expect(service.shared).toBe(false);
  await write(staff.post('/api/services'))
    .send({
      ...otherScope,
      name: 'Not assigned',
      frequency: 'weekly',
      target: 3,
    })
    .expect(403);
  await write(admin.post('/api/files'))
    .field(
      'metadata',
      JSON.stringify({
        ...scope,
        name: 'Unsupported SVG',
        category: 'Evidence',
      }),
    )
    .attach(
      'file',
      Buffer.from('<svg><script>alert(1)</script></svg>'),
      'image.svg',
    )
    .expect(415);
  await write(admin.post('/api/files'))
    .field(
      'metadata',
      JSON.stringify({
        ...scope,
        name: 'Mismatched PDF',
        category: 'Evidence',
      }),
    )
    .attach('file', Buffer.from('plain text pretending to be PDF'), 'fake.pdf')
    .expect(415);
  await write(admin.post('/api/files'))
    .field(
      'metadata',
      JSON.stringify({
        ...scope,
        name: 'Oversized file',
        category: 'Evidence',
      }),
    )
    .attach('file', Buffer.alloc(8 * 1024 * 1024 + 1), 'large.pdf')
    .expect(413);
  const work = {
    ...scope,
    name: 'Review replies',
    serviceId: service.id,
    category: 'gmb',
    gmbReview: 'yes',
    performedAt: date(2),
    units: 3,
    metrics: { clicks: 7 },
  };
  await write(staff.post('/api/work')).send(work).expect(400);
  const upload = async (area, fileName, name, selected) =>
    (
      await write(admin.post('/api/' + area))
        .field(
          'metadata',
          JSON.stringify({ ...selected, name, category: 'Evidence' }),
        )
        .attach('file', Buffer.from('%PDF-1.4\nportal test'), fileName)
        .expect(201)
    ).body;
  const file = await upload('files', '../../proof.pdf', 'Evidence', scope);
  expect(file.shared).toBe(false);
  const secret = await upload(
    'files',
    'private.pdf',
    'Other project evidence',
    otherScope,
  );
  const document = await upload(
    'documents',
    'contract.pdf',
    'Agreement',
    scope,
  );
  expect(document.shared).toBe(false);
  const privateDocument = await upload(
    'documents',
    'other.pdf',
    'Other project agreement',
    otherScope,
  );
  await staff.get('/api/documents/' + privateDocument.id).expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'documents',
      actorId: new ObjectId(staffId),
      recordId: new ObjectId(privateDocument.id),
      outcome: 'denied',
    }),
  ).toBeTruthy();
  const version = (
    await staff.get('/api/files/' + file.id + '/versions').expect(200)
  ).body[0];
  expect(version.fileName).toBe('proof.pdf');
  await staff
    .get('/api/files/' + file.id + '/versions/' + version.id + '/preview')
    .expect('Content-Type', /application\/pdf/)
    .expect(200);
  await staff
    .get('/api/files/' + file.id + '/versions/' + version.id + '/download')
    .expect('Content-Disposition', /attachment/)
    .expect('Content-Disposition', /filename=proof\.pdf/)
    .expect(200);
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'files',
      recordId: new ObjectId(file.id),
      action: { $in: ['preview', 'download'] },
    }),
  ).toBe(2);
  await staff.get('/api/files/' + secret.id + '/versions').expect(403);
  const secretVersion = await db.collection('fileVersions').findOne({
    fileId: new ObjectId(secret.id),
  });
  await staff
    .get(
      '/api/files/' + secret.id + '/versions/' + secretVersion._id + '/preview',
    )
    .expect(403);
  await staff
    .get(
      '/api/files/' +
        secret.id +
        '/versions/' +
        secretVersion._id +
        '/download',
    )
    .expect(403);
  await request(app)
    .get('/api/files/' + file.id + '/versions/' + version.id + '/download')
    .expect(401);
  await write(admin.post('/api/files/' + file.id + '/versions'))
    .attach('file', Buffer.from('version 2'), 'proof.txt')
    .expect(201);
  await admin
    .get('/api/files/' + file.id + '/versions')
    .expect(200)
    .expect(({ body }) => {
      expect(body.map(({ number }) => number)).toEqual([2, 1]);
      expect(body[0].content).toBeUndefined();
    });
  const role = await db.collection('roles').findOne({ nameKey: 'operator' });
  const filePermissions = role.permissions.files;
  try {
    await db.collection('roles').updateOne(
      { _id: role._id },
      {
        $set: {
          'permissions.files': filePermissions.filter(
            (permission) => permission !== 'share',
          ),
        },
      },
    );
    await staff.get('/api/files/' + file.id).expect(200);
    await write(
      staff.post('/api/files/' + file.id + '/sharing').send({ shared: true }),
    ).expect(403);
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $set: { 'permissions.files': filePermissions } },
      );
  }
  await write(admin.post('/api/files/' + file.id + '/sharing'))
    .send({ shared: true })
    .expect(200)
    .expect(({ body }) => expect(body.shared).toBe(true));
  await write(admin.post('/api/files/' + file.id + '/sharing'))
    .send({ shared: false })
    .expect(200);
  await write(admin.post('/api/documents/' + document.id + '/sharing'))
    .send({ shared: true })
    .expect(200);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'documents',
      recordId: new ObjectId(document.id),
      action: 'share',
    }),
  ).toBeTruthy();
  await staff
    .get('/api/documents/' + document.id)
    .expect(200)
    .expect(({ body }) => expect(body.shared).toBe(true));
  await write(staff.post('/api/work'))
    .send({ ...work, evidenceIds: [secret.id] })
    .expect(403);
  const entry = await create(staff, 'work', {
    ...work,
    evidenceIds: [file.id],
  });
  const review = await create(staff, 'work/' + entry.id + '/submit', {});
  const hiddenReview = await create(admin, 'approvals', {
    ...otherScope,
    name: 'Unassigned review',
    reviewerIds: [adminId],
  });
  await staff.get('/api/approvals/' + hiddenReview.id).expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'approvals',
      actorId: new ObjectId(staffId),
      recordId: new ObjectId(hiddenReview.id),
      outcome: 'denied',
    }),
  ).toBeTruthy();
  const decision = (agent, decision, note) =>
    write(agent.post('/api/approvals/' + review.id + '/decisions')).send({
      decision,
      note,
    });
  await decision(
    admin,
    'request_changes',
    'Clarify the work performed.',
  ).expect(200);
  await update(staff, 'work/' + entry.id, {
    description: 'Replied to all outstanding reviews.',
  });
  await write(staff.post('/api/work/' + entry.id + '/submit')).expect(200);
  await decision(admin, 'approve_internal', '')
    .expect(200)
    .expect(({ body }) => expect(body.stage).toBe('pending_client'));
  const approvalRole = await db
    .collection('roles')
    .findOne({ nameKey: 'operator' });
  const approvalPermissions = approvalRole.permissions.approvals;
  try {
    await db.collection('roles').updateOne(
      { _id: approvalRole._id },
      {
        $set: {
          'permissions.approvals': approvalPermissions.filter(
            (permission) => permission !== 'approve',
          ),
        },
      },
    );
    await decision(observer, 'client_approved', 'Email received').expect(403);
    expect(
      await db.collection('auditLogs').findOne({
        module: 'approvals',
        actorId: new ObjectId(observerId),
        action: 'approve',
        outcome: 'denied',
      }),
    ).toBeTruthy();
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: approvalRole._id },
        { $set: { 'permissions.approvals': approvalPermissions } },
      );
  }
  await decision(admin, 'client_approved', '').expect(400);
  await decision(staff, 'client_approved', 'Client approval received by email.')
    .expect(200)
    .expect(({ body }) => {
      expect(body.stage).toBe('approved');
      expect(body.history.map(({ action }) => action)).toEqual([
        'submitted',
        'request_changes',
        'resubmitted',
        'approve_internal',
        'client_approved',
      ]);
      expect(body.history.at(-1).actorName).toBe('operator');
    });
  const period = {
    ...scope,
    name: 'Three-day report',
    period: 'daily',
    from: '2026-01-01',
    through: '2026-01-03',
  };
  const report = await create(admin, 'reports', period);
  expect(report.published).toBe(false);
  expect(report.totals).toMatchObject({ expected: 6, logged: 3, verified: 3 });
  expect(report.rows[0].metrics).toEqual({ clicks: 7 });
  await write(admin.post('/api/reports'))
    .send(period)
    .expect(200)
    .expect(({ body }) => expect(body.id).toBe(report.id));
  await write(admin.post('/api/reports/' + report.id + '/publication'))
    .send({ published: true })
    .expect(200);
  const privateReport = await create(admin, 'reports', {
    ...period,
    ...otherScope,
    name: 'Unassigned report',
  });
  await staff.get('/api/reports/' + privateReport.id).expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'reports',
      actorId: new ObjectId(staffId),
      recordId: new ObjectId(privateReport.id),
      outcome: 'denied',
    }),
  ).toBeTruthy();
  await staff
    .get('/api/reports/' + report.id + '/csv')
    .expect(200)
    .expect('Content-Type', /text\/csv/);
  await staff
    .get('/api/clients/' + scope.clientId + '/profile')
    .expect(200)
    .expect(({ body }) => {
      expect(body.record.contactName).toBe('Sanjay');
      expect(body.sections.projects.map(({ id }) => id)).toEqual([
        scope.projectId,
      ]);
      expect(
        body.sections.activity.some(({ action }) => action === 'publish'),
      ).toBe(true);
    });
  await admin
    .get('/api/workspace-settings/audit?module=reports')
    .expect(200)
    .expect(({ body }) => {
      expect(body.items.map(({ action }) => action)).toEqual(
        expect.arrayContaining(['generate', 'publish', 'export']),
      );
    });
});

it('keeps task, calendar, workload, and request workflows consistent', async () => {
  const task = await create(admin, 'tasks', {
    ...scope,
    name: 'Recurring audit',
    recurrence: 'monthly',
    dueAt: date(2),
    priority: 'high',
    assigneeId: staffId,
  });
  const subtask = await create(admin, 'tasks', {
    ...scope,
    name: 'Check analytics',
    parentId: task.id,
    extraWork: true,
  });
  expect(subtask.parentId).toBe(task.id);
  await update(staff, 'tasks/' + task.id, { status: 'in_progress' }).then(
    ({ body }) => {
      expect(body.name).toBe('Recurring audit');
      expect(body.priority).toBe('high');
    },
  );
  const reopened = await db
    .collection('tasks')
    .findOne({ _id: new ObjectId(task.id) });
  expect(reopened.completedAt).toBeUndefined();
  await update(staff, 'tasks/' + task.id, { status: 'done' });
  const completed = await db
    .collection('tasks')
    .findOne({ _id: new ObjectId(task.id) });
  expect(completed.completedAt).toBeInstanceOf(Date);
  await update(staff, 'tasks/' + task.id, { status: 'in_progress' });
  const reopenedAgain = await db
    .collection('tasks')
    .findOne({ _id: new ObjectId(task.id) });
  expect(reopenedAgain.completedAt).toBeNull();
  const due = await db
    .collection('tasks')
    .findOne({ _id: new ObjectId(task.id) });
  await materializeTasks(db, due.nextOccurrenceAt);
  await materializeTasks(db, due.nextOccurrenceAt);
  expect(
    await db
      .collection('tasks')
      .countDocuments({ recurrenceSourceId: new ObjectId(task.id) }),
  ).toBe(1);
  const milestone = await create(admin, 'milestones', {
    ...scope,
    name: 'Handoff milestone',
    dueAt: date(3),
  });
  expect(milestone.shared).toBe(false);
  const deliverable = await create(admin, 'deliverables', {
    ...scope,
    name: 'Project handoff',
    dueAt: date(4),
  });
  expect(deliverable.shared).toBe(false);
  await create(admin, 'calendar', {
    ...otherScope,
    name: 'Hidden event',
    startsAt: date(3),
    kind: 'content',
  });
  await create(admin, 'calendar', {
    ...scope,
    name: 'Shared schedule',
    startsAt: date(4),
    kind: 'content',
  });
  const params = new URLSearchParams({
    start: date(1),
    end: date(5),
    clientId: scope.clientId,
  });
  await staff
    .get('/api/calendar-feed?' + params)
    .expect(200)
    .expect(({ body }) => {
      const names = body.map(({ name }) => name);
      expect(names).toEqual(
        expect.arrayContaining([
          'Handoff milestone',
          'Project handoff',
          'Shared schedule',
          'Recurring audit',
        ]),
      );
      expect(names).not.toContain('Hidden event');
    });
  const allClients = new URLSearchParams({ start: date(1), end: date(5) });
  await staff
    .get('/api/calendar-feed?' + allClients)
    .expect(200)
    .expect(({ body }) => {
      expect(body.some(({ name }) => name === 'Shared schedule')).toBe(true);
      expect(body.some(({ name }) => name === 'Hidden event')).toBe(false);
    });
  await staff
    .get(
      '/api/calendar-feed?' +
        new URLSearchParams({
          start: date(1),
          end: new Date(
            new Date(date(1)).getTime() + 101 * 86400000,
          ).toISOString(),
        }),
    )
    .expect(400);
  const calendarRole = await db
    .collection('roles')
    .findOne({ nameKey: 'operator' });
  const calendarPermissions = calendarRole.permissions.calendar;
  try {
    await db.collection('roles').updateOne(
      { _id: calendarRole._id },
      {
        $set: {
          'permissions.calendar': calendarPermissions.filter(
            (permission) => permission !== 'view',
          ),
        },
      },
    );
    await observer.get('/api/calendar-feed?' + allClients).expect(403);
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: calendarRole._id },
        { $set: { 'permissions.calendar': calendarPermissions } },
      );
  }
  expect(
    await db.collection('auditLogs').findOne({
      module: 'calendar',
      actorId: new ObjectId(observerId),
      outcome: 'denied',
    }),
  ).toBeTruthy();
  const issue = await create(staff, 'requests', {
    ...scope,
    name: 'Fix landing page',
    ownerId: staffId,
  });
  await write(staff.post('/api/requests/' + issue.id + '/convert')).expect(409);
  await create(staff, 'requests/' + issue.id + '/replies', {
    body: 'I checked the reported page.',
  });
  await update(staff, 'requests/' + issue.id, { status: 'accepted' });
  const converted = (
    await write(staff.post('/api/requests/' + issue.id + '/convert')).expect(
      200,
    )
  ).body.id;
  await write(staff.post('/api/requests/' + issue.id + '/convert')).expect(
    200,
    { id: converted },
  );
  await staff.get('/api/tasks/' + converted).expect(200);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'requests',
      recordId: new ObjectId(issue.id),
      action: 'convert_to_task',
    }),
  ).toBeTruthy();
  const privateIssue = await create(admin, 'requests', {
    ...otherScope,
    name: 'Unassigned support request',
  });
  await observer.get('/api/requests/' + privateIssue.id).expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'requests',
      actorId: new ObjectId(observerId),
      recordId: new ObjectId(privateIssue.id),
      outcome: 'denied',
    }),
  ).toBeTruthy();
  await admin
    .get('/api/team/workload')
    .expect(200)
    .expect(({ body }) => {
      expect(body.find(({ id }) => id === staffId)).toMatchObject({
        projects: 1,
        open: 2,
        overdue: 2,
        requests: 1,
      });
    });
});

it('includes scheduled and delivered Work Tracker records in the scoped Calendar feed', async () => {
  const at = new Date(date(3));
  const serviceId = new ObjectId();
  await db.collection('serviceScheduleSlots').insertOne({
    scheduleKey: 'calendar-test/' + new ObjectId(),
    serviceId,
    deliverableId: new ObjectId(),
    name: 'Expected social post',
    clientId: new ObjectId(scope.clientId),
    projectId: new ObjectId(scope.projectId),
    periodKey: '2026-01',
    dueAt: at,
    targetUnits: 1,
    status: 'pending',
    archivedAt: null,
    shared: false,
  });
  await db.collection('work').insertOne({
    name: 'Published social post',
    clientId: new ObjectId(scope.clientId),
    projectId: new ObjectId(scope.projectId),
    serviceId,
    serviceDeliverableId: new ObjectId(),
    servicePeriodKey: '2026-01',
    performedAt: at,
    units: 1,
    category: 'social',
    createdBy: new ObjectId(staffId),
    status: 'delivered',
    archivedAt: null,
  });
  const params = new URLSearchParams({
    start: date(1),
    end: date(5),
    clientId: scope.clientId,
    includeMeta: 'true',
  });
  params.append('type', 'scheduled work');
  params.append('type', 'delivered work');
  const response = await admin.get('/api/calendar-feed?' + params).expect(200);
  expect(response.body.items.map(({ type }) => type)).toEqual(
    expect.arrayContaining(['scheduled work', 'delivered work']),
  );
  expect(
    response.body.items.find(({ type }) => type === 'scheduled work'),
  ).toMatchObject({
    name: 'Expected social post',
    status: 'pending',
    serviceId: String(serviceId),
  });
  expect(
    response.body.items.find(({ name }) => name === 'Published social post'),
  ).toMatchObject({
    name: 'Published social post',
    status: 'delivered',
  });
  const outsideClient = await create(admin, 'clients', {
    name: 'Calendar feed unassigned client',
    contactName: 'Private contact',
  });
  const outsideProject = await create(admin, 'projects', {
    clientId: outsideClient.id,
    name: 'Calendar feed unassigned project',
  });
  await db.collection('serviceScheduleSlots').insertOne({
    scheduleKey: 'calendar-test/unassigned/' + new ObjectId(),
    serviceId: new ObjectId(),
    deliverableId: new ObjectId(),
    name: 'Private scheduled item',
    clientId: new ObjectId(outsideClient.id),
    projectId: new ObjectId(outsideProject.id),
    periodKey: '2026-01',
    dueAt: at,
    status: 'pending',
    archivedAt: null,
    shared: false,
  });
  await staff
    .get(
      '/api/calendar-feed?' +
        new URLSearchParams({ start: date(1), end: date(5) }),
    )
    .expect(200)
    .expect(({ body }) =>
      expect(body.some(({ name }) => name === 'Private scheduled item')).toBe(
        false,
      ),
    );
  await staff
    .get(
      '/api/calendar-feed?' +
        new URLSearchParams({
          start: date(1),
          end: date(5),
          clientId: outsideClient.id,
        }),
    )
    .expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(staffId),
      outcome: 'denied',
      recordId: new ObjectId(outsideClient.id),
    }),
  ).toBeTruthy();
});

it('reports the source that reaches the Calendar feed cap', async () => {
  const at = new Date(date(3));
  await db.collection('calendar').insertMany(
    Array.from({ length: 501 }, (_, index) => ({
      clientId: new ObjectId(scope.clientId),
      projectId: new ObjectId(scope.projectId),
      name: 'Capped calendar item ' + index,
      startsAt: at,
      endsAt: null,
      kind: 'event',
      status: 'scheduled',
      allDay: false,
      participantIds: [],
      archivedAt: null,
      shared: false,
    })),
  );
  const params = new URLSearchParams({
    start: date(1),
    end: date(5),
    clientId: scope.clientId,
    includeMeta: 'true',
  });
  const { body } = await admin.get('/api/calendar-feed?' + params).expect(200);
  expect(body.items.filter(({ type }) => type === 'event')).toHaveLength(500);
  expect(body.cappedSources).toContain('event');
});

it('materializes timezone-aware calendar recurrences and enqueues reminders idempotently', async () => {
  const localStart = new Date('2026-03-07T17:00:00.000Z');
  const afterDst = nextCalendarOccurrence(
    localStart,
    'daily',
    1,
    'America/Los_Angeles',
  );
  expect(afterDst.toISOString()).toBe('2026-03-08T16:00:00.000Z');
  const startsAt = new Date(Date.now() + 6 * 60 * 60_000);
  const event = await create(admin, 'calendar', {
    ...scope,
    name: 'Calendar recurrence verification',
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
    timezone: 'UTC',
    recurrence: 'daily',
    recurrenceInterval: 1,
    participantIds: [staffId],
    reminders: [5],
  });
  const materializeAt = new Date(startsAt.getTime() - 24 * 60 * 60_000);
  await materializeCalendarEvents(db, materializeAt);
  const firstCount = await db.collection('calendar').countDocuments({
    recurrenceSourceId: new ObjectId(event.id),
  });
  expect(firstCount).toBeGreaterThan(0);
  await materializeCalendarEvents(db, materializeAt);
  expect(
    await db
      .collection('calendar')
      .countDocuments({ recurrenceSourceId: new ObjectId(event.id) }),
  ).toBe(firstCount);

  const enqueueAt = new Date(startsAt.getTime() - 5.5 * 60_000);
  await enqueueCalendarReminders(db, enqueueAt);
  const queued = await db
    .collection('scheduledJobs')
    .countDocuments({ type: 'calendar-reminder', 'payload.id': event.id });
  expect(queued).toBe(1);
  await enqueueCalendarReminders(db, enqueueAt);
  expect(
    await db
      .collection('scheduledJobs')
      .countDocuments({ type: 'calendar-reminder', 'payload.id': event.id }),
  ).toBe(queued);
  const reminderPayload = { id: event.id, version: 1, reminderMinutes: 5 };
  await deliverCalendarReminder(
    db,
    reminderPayload,
    new Date(startsAt.getTime() - 4 * 60_000),
  );
  await deliverCalendarReminder(
    db,
    reminderPayload,
    new Date(startsAt.getTime() - 4 * 60_000),
  );
  expect(
    await db
      .collection('notifications')
      .countDocuments({ key: `calendar/${event.id}/1/5` }),
  ).toBeGreaterThan(0);

  await update(admin, `calendar/${event.id}`, { recurrencePaused: true });
  expect(
    await db.collection('calendar').countDocuments({
      recurrenceSourceId: new ObjectId(event.id),
      occurrenceAt: { $gte: new Date() },
      archivedAt: null,
    }),
  ).toBe(0);
  await materializeCalendarEvents(db, materializeAt);
  expect(
    await db.collection('calendar').countDocuments({
      recurrenceSourceId: new ObjectId(event.id),
      archivedAt: null,
    }),
  ).toBe(0);
});

it('validates Calendar preferences, detects conflicts without exposing event names, and exports scoped ICS', async () => {
  const startsAt = new Date(Date.now() + 45 * 24 * 60 * 60_000);
  const event = await create(admin, 'calendar', {
    ...scope,
    name: 'Private conflict reference',
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
    participantIds: [staffId],
  });
  await write(admin.put('/api/calendar-preferences'))
    .send({
      view: 'week',
      weekStartsOn: 0,
      workStartMinutes: 600,
      workEndMinutes: 1080,
      timeZone: 'Asia/Kolkata',
      hiddenTypes: ['meeting'],
      sideColumnCollapsed: true,
      savedFilters: [
        {
          name: 'Mine',
          clientId: '',
          projectId: '',
          type: '',
          status: '',
          staffId,
          q: '',
        },
      ],
    })
    .expect(200);
  await admin
    .get('/api/calendar-preferences')
    .expect(200)
    .expect(({ body }) => {
      expect(body).toMatchObject({
        hiddenTypes: ['meeting'],
        sideColumnCollapsed: true,
      });
    });
  await write(admin.put('/api/calendar-preferences'))
    .send({
      view: 'week',
      weekStartsOn: 0,
      workStartMinutes: 1080,
      workEndMinutes: 600,
      timeZone: 'Not/A-Timezone',
      savedFilters: [],
    })
    .expect(400);
  const savedWithConflict = await write(admin.post('/api/calendar'))
    .send({
      ...scope,
      name: 'Conflicting event attempt',
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + 15 * 60_000).toISOString(),
      participantIds: [staffId],
    })
    .expect(201);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'calendar',
      action: 'saved_with_conflicts',
      recordId: new ObjectId(savedWithConflict.body.id),
    }),
  ).toBeTruthy();
  await admin
    .get(
      '/api/calendar-export.ics?' +
        new URLSearchParams({
          start: new Date(startsAt.getTime() - 60_000).toISOString(),
          end: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
          clientId: scope.clientId,
        }),
    )
    .expect(200)
    .expect('Content-Type', /text\/calendar/)
    .expect(({ text }) => {
      expect(text).toContain('X-WR-TIMEZONE:Asia/Kolkata');
      expect(text).toContain('SUMMARY:Private conflict reference');
      expect(text).toContain(
        `UID:calendar:event:${event.id}@client-management`,
      );
    });
});

it('limits Team Calendar rows by permission and computes server-side daily workload', async () => {
  const dayStart = new Date();
  dayStart.setUTCDate(dayStart.getUTCDate() + 2);
  dayStart.setUTCHours(0, 0, 0, 0);
  const start = dayStart.toISOString();
  const end = new Date(dayStart.getTime() + 7 * 86400000).toISOString();
  const teamQuery = new URLSearchParams({
    start,
    end,
    weeks: '1',
    timeZone: 'UTC',
  });
  const operatorRole = await db
    .collection('roles')
    .findOne({ nameKey: 'operator' });
  const originalCalendarPermissions = operatorRole.permissions.calendar;
  try {
    await db.collection('roles').updateOne(
      { _id: operatorRole._id },
      {
        $set: {
          'permissions.calendar': originalCalendarPermissions.filter(
            (action) => action !== 'team.view',
          ),
        },
      },
    );
    await staff.get('/api/calendar-team-feed?' + teamQuery).expect(403);
    expect(
      await db.collection('auditLogs').findOne({
        actorId: new ObjectId(staffId),
        module: 'calendar',
        outcome: 'denied',
      }),
    ).toBeTruthy();

    await db
      .collection('roles')
      .updateOne(
        { _id: operatorRole._id },
        { $set: { 'permissions.calendar': originalCalendarPermissions } },
      );
    const staffTeam = await staff
      .get('/api/calendar-team-feed?' + teamQuery)
      .expect(200);
    expect(staffTeam.body.staff.map((person) => person.id)).toEqual(
      expect.arrayContaining([staffId, observerId]),
    );
    const privateClientId = (
      await create(admin, 'clients', { name: 'Team scope boundary' })
    ).id;
    await write(
      observer.get(
        '/api/calendar-team-feed?' +
          new URLSearchParams({
            ...Object.fromEntries(teamQuery),
            clientId: privateClientId,
          }),
      ),
    ).expect(403);
    expect(
      await db.collection('auditLogs').findOne({
        actorId: new ObjectId(observerId),
        module: 'clients',
        outcome: 'denied',
      }),
    ).toBeTruthy();

    const workloadDueAt = new Date(dayStart.getTime() + 10 * 60 * 60_000);
    for (let index = 0; index < 4; index += 1)
      await create(admin, 'tasks', {
        ...scope,
        name: `Team workload task ${index}`,
        assigneeId: staffId,
        dueAt: workloadDueAt.toISOString(),
      });
    const filteredQuery = new URLSearchParams({
      ...Object.fromEntries(teamQuery),
      projectId: scope.projectId,
    });
    const { body } = await admin
      .get('/api/calendar-team-feed?' + filteredQuery)
      .expect(200);
    expect(body.thresholds).toMatchObject({
      busyItems: 4,
      busyMeetingHours: 4,
      overloadedItems: 7,
      overloadedMeetingHours: 6,
    });
    const row = body.staff.find((person) => person.id === staffId);
    const day = row.days.find(
      (item) => item.date === workloadDueAt.toISOString().slice(0, 10),
    );
    expect(day.workload).toMatchObject({
      itemCount: 4,
      openTasksDue: 4,
      load: 'busy',
    });

    for (let index = 0; index < 3; index += 1)
      await create(admin, 'tasks', {
        ...scope,
        name: `Team overloaded task ${index}`,
        assigneeId: staffId,
        dueAt: workloadDueAt.toISOString(),
      });
    const overloadedFeed = await admin
      .get('/api/calendar-team-feed?' + filteredQuery)
      .expect(200);
    const overloadedDay = overloadedFeed.body.staff
      .find((person) => person.id === staffId)
      .days.find(
        (item) => item.date === workloadDueAt.toISOString().slice(0, 10),
      );
    expect(overloadedDay.workload).toMatchObject({
      itemCount: 7,
      openTasksDue: 7,
      load: 'overloaded',
    });

    const cappedRecords = Array.from({ length: 501 }, (_, index) => ({
      _id: new ObjectId(),
      ...{
        clientId: new ObjectId(scope.clientId),
        projectId: new ObjectId(scope.projectId),
      },
      name: `Calendar cap fixture ${index}`,
      status: 'todo',
      assigneeId: new ObjectId(staffId),
      dueAt: workloadDueAt,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    await db.collection('tasks').insertMany(cappedRecords);
    const cappedFeed = await admin
      .get('/api/calendar-team-feed?' + filteredQuery)
      .expect(200);
    expect(cappedFeed.body.cappedSources).toContain('task deadline');

    const task = await create(admin, 'tasks', {
      ...scope,
      name: 'Team schedule reschedule',
      assigneeId: observerId,
      dueAt: workloadDueAt.toISOString(),
    });
    const movedTo = new Date(workloadDueAt.getTime() + 86400000);
    await write(
      admin.patch(`/api/calendar-team-items/tasks/${task.id}/reschedule`),
    )
      .send({ startsAt: movedTo.toISOString(), fromUserId: observerId })
      .expect(200);
    expect(
      (await db.collection('tasks').findOne({ _id: new ObjectId(task.id) }))
        .dueAt,
    ).toEqual(movedTo);

    const rolePermissions = operatorRole.permissions.team;
    try {
      await db.collection('roles').updateOne(
        { _id: operatorRole._id },
        {
          $set: {
            'permissions.team': rolePermissions.filter((x) => x !== 'edit'),
          },
        },
      );
      await write(
        observer.patch(`/api/calendar-team-items/tasks/${task.id}/reschedule`),
      )
        .send({
          startsAt: new Date(movedTo.getTime() + 86400000).toISOString(),
          fromUserId: observerId,
          toUserId: staffId,
        })
        .expect(403);
      expect(
        await db.collection('auditLogs').findOne({
          actorId: new ObjectId(observerId),
          action: 'edit_assignment',
          outcome: 'denied',
        }),
      ).toBeTruthy();
    } finally {
      await db
        .collection('roles')
        .updateOne(
          { _id: operatorRole._id },
          { $set: { 'permissions.team': rolePermissions } },
        );
    }
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: operatorRole._id },
        { $set: { 'permissions.calendar': originalCalendarPermissions } },
      );
  }
});

it('warns on scoped participant conflicts, ignores adjacent or cancelled items, masks hidden details and suggests free times', async () => {
  const startsAt = new Date(Date.now() + 40 * 86400000);
  startsAt.setUTCMinutes(0, 0, 0);
  const endsAt = new Date(startsAt.getTime() + 60 * 60_000);
  const existing = await create(admin, 'calendar', {
    ...scope,
    name: 'Visible team conflict',
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    participantIds: [staffId],
  });
  const checkConflict = (agent, body) =>
    write(agent.post('/api/calendar-conflicts/check')).send(body);
  const base = {
    module: 'calendar',
    ...scope,
    participantIds: [staffId],
    timeZone: 'Asia/Kolkata',
  };
  const overlap = await checkConflict(admin, {
    ...base,
    startsAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
    endsAt: new Date(endsAt.getTime() + 30 * 60_000).toISOString(),
  }).expect(200);
  expect(overlap.body.participants[0].conflicts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        title: 'Visible team conflict',
        overlapMinutes: 30,
      }),
    ]),
  );
  expect(overlap.body.timeZone).toBe('Asia/Kolkata');

  await checkConflict(admin, {
    ...base,
    startsAt: endsAt.toISOString(),
    endsAt: new Date(endsAt.getTime() + 30 * 60_000).toISOString(),
  })
    .expect(200)
    .expect(({ body }) =>
      expect(body.participants[0].conflicts).toHaveLength(0),
    );

  const savedMeeting = await create(admin, 'meetings', {
    ...scope,
    name: 'Meeting saved with a warning',
    startsAt: new Date(startsAt.getTime() + 15 * 60_000).toISOString(),
    endsAt: new Date(endsAt.getTime() + 15 * 60_000).toISOString(),
    timezone: 'Asia/Kolkata',
    link: 'https://meet.example.test/warned',
    participantIds: [staffId],
  });
  expect(
    await db.collection('auditLogs').findOne({
      module: 'meetings',
      action: 'saved_with_conflicts',
      recordId: new ObjectId(savedMeeting.id),
    }),
  ).toBeTruthy();

  const otherClientId = (
    await create(admin, 'clients', { name: 'Restricted conflict client' })
  ).id;
  const otherProjectId = (
    await create(admin, 'projects', {
      name: 'Restricted conflict project',
      clientId: otherClientId,
      status: 'active',
    })
  ).id;
  await write(admin.post('/api/team/' + staffId + '/assignments'))
    .send({ clientId: otherClientId, projectId: otherProjectId })
    .expect(201);
  const hiddenEventResponse = await write(admin.post('/api/calendar')).send({
    clientId: otherClientId,
    projectId: otherProjectId,
    name: 'Secret conflict title',
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    participantIds: [staffId],
  });
  expect(
    hiddenEventResponse.status,
    JSON.stringify(hiddenEventResponse.body),
  ).toBe(201);
  await checkConflict(observer, {
    ...base,
    startsAt: new Date(startsAt.getTime() + 15 * 60_000).toISOString(),
    endsAt: new Date(endsAt.getTime() - 15 * 60_000).toISOString(),
  })
    .expect(200)
    .expect(({ body }) => {
      expect(body.participants[0].conflicts).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ visible: false, title: null }),
        ]),
      );
    });

  const cancelled = await create(admin, 'meetings', {
    ...scope,
    name: 'Cancelled meeting',
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    timezone: 'UTC',
    link: 'https://meet.example.test/room',
    participantIds: [staffId],
  });
  await db
    .collection('meetings')
    .updateOne(
      { _id: new ObjectId(cancelled.id) },
      { $set: { status: 'cancelled', nextReminderAt: null } },
    );
  await checkConflict(admin, {
    ...base,
    startsAt: new Date(startsAt.getTime() + 5 * 60_000).toISOString(),
    endsAt: new Date(endsAt.getTime() - 5 * 60_000).toISOString(),
  })
    .expect(200)
    .expect(({ body }) => {
      expect(
        body.participants[0].conflicts.some(
          ({ title }) => title === 'Cancelled meeting',
        ),
      ).toBe(false);
    });

  const allDayStart = new Date('2027-11-07T04:00:00.000Z');
  await create(admin, 'calendar', {
    ...scope,
    name: 'Blocking all-day item over daylight saving',
    allDay: true,
    blocksAvailability: true,
    startsAt: allDayStart.toISOString(),
    endsAt: null,
    participantIds: [staffId],
  });
  const adminUser = await db
    .collection('users')
    .findOne({ _id: new ObjectId(adminId) });
  await db
    .collection('users')
    .updateOne(
      { _id: new ObjectId(adminId) },
      { $set: { 'calendarPreferences.timeZone': 'America/New_York' } },
    );
  try {
    await checkConflict(admin, {
      ...base,
      timeZone: 'America/New_York',
      startsAt: '2027-11-08T04:30:00.000Z',
      endsAt: '2027-11-08T05:00:00.000Z',
    })
      .expect(200)
      .expect(({ body }) => {
        expect(body.participants[0].conflicts).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ overlapMinutes: 30 }),
          ]),
        );
      });
  } finally {
    if (adminUser?.calendarPreferences)
      await db
        .collection('users')
        .updateOne(
          { _id: new ObjectId(adminId) },
          { $set: { calendarPreferences: adminUser.calendarPreferences } },
        );
    else
      await db
        .collection('users')
        .updateOne(
          { _id: new ObjectId(adminId) },
          { $unset: { calendarPreferences: '' } },
        );
  }

  const freeTimes = await checkConflict(admin, {
    ...base,
    startsAt: new Date(Date.now() + 2 * 86400000).toISOString(),
    endsAt: new Date(Date.now() + 2 * 86400000 + 30 * 60_000).toISOString(),
    durationMinutes: 30,
    findTime: true,
  }).expect(200);
  expect(freeTimes.body.freeSlots.length).toBeGreaterThan(0);
  expect(freeTimes.body.freeSlots.length).toBeLessThanOrEqual(5);
  expect(existing.id).toBeTruthy();
});

it('enforces task permissions and assignment scope, and reports overdue tasks', async () => {
  await write(admin.post('/api/tasks'))
    .send({ ...scope, name: 'Unsupported review status', status: 'review' })
    .expect(400);
  const outOfScope = await create(admin, 'tasks', {
    ...otherScope,
    name: 'Unassigned project task',
  });
  await observer.get('/api/tasks/' + outOfScope.id).expect(403);
  await write(
    observer.post('/api/tasks').send({
      ...otherScope,
      name: 'Attempted out of scope task',
    }),
  ).expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'tasks',
      actorId: new ObjectId(observerId),
      outcome: 'denied',
    }),
  ).toBeTruthy();

  const role = await db.collection('roles').findOne({ nameKey: 'operator' });
  const taskPermissions = role.permissions.tasks;
  try {
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $set: { 'permissions.tasks': ['view', 'create'] } },
      );
    const editableTask = await create(admin, 'tasks', {
      ...scope,
      name: 'Permission protected task',
    });
    await write(
      staff.patch('/api/tasks/' + editableTask.id).send({ name: 'Changed' }),
    ).expect(403);
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $set: { 'permissions.tasks': taskPermissions } },
      );
  }

  const pastDue = await create(admin, 'tasks', {
    ...scope,
    name: 'Past due task',
    dueAt: new Date(Date.now() - 60_000).toISOString(),
  });
  expect(pastDue.overdue).toBe(true);
  await update(admin, 'tasks/' + pastDue.id, { status: 'done' }).then(
    ({ body }) => expect(body.overdue).toBe(false),
  );
  const undated = await create(admin, 'tasks', {
    ...scope,
    name: 'Task without a deadline',
  });
  expect(undated.overdue).toBe(false);

  const parent = await create(admin, 'tasks', {
    ...scope,
    name: 'Parent task',
  });
  await write(
    admin.post('/api/tasks').send({
      ...scope,
      name: 'Recurring subtask is invalid',
      parentId: parent.id,
      recurrence: 'weekly',
    }),
  ).expect(400);
  const subtask = await create(admin, 'tasks', {
    ...scope,
    name: 'Valid subtask',
    parentId: parent.id,
  });
  expect(subtask.parentId).toBe(parent.id);
  await write(
    admin.post('/api/tasks').send({
      ...scope,
      name: 'Nested subtask is invalid',
      parentId: subtask.id,
    }),
  ).expect(400);
  await admin
    .get('/api/tasks/' + parent.id + '/subtasks')
    .expect(200)
    .expect(({ body }) =>
      expect(body.map(({ id }) => id)).toContain(subtask.id),
    );
});

it('creates project tasks with scheduling metadata while keeping notes permission-scoped', async () => {
  const start = new Date(Date.now() + 86400000);
  const due = new Date(start.getTime() + 2 * 86400000);
  const response = await write(admin.post('/api/tasks'))
    .send({
      ...scope,
      name: 'Project task with full details',
      startsAt: start.toISOString(),
      dueAt: due.toISOString(),
      estimateMinutes: 90,
      collaborators: [staffId],
      tags: ['launch', 'review'],
      internalNotes: 'Keep this internal.',
    })
    .expect(201);
  expect(response.body).toMatchObject({
    startsAt: start.toISOString(),
    estimateMinutes: 90,
    collaborators: [staffId],
    tags: ['launch', 'review'],
    internalNotes: 'Keep this internal.',
  });

  const role = await db.collection('roles').findOne({ nameKey: 'operator' });
  const permissions = role.permissions.tasks;
  try {
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $pull: { 'permissions.tasks': 'view_internal_notes' } },
      );
    const visible = await staff
      .get('/api/tasks/' + response.body.id)
      .expect(200);
    expect(visible.body.internalNotes).toBeUndefined();
    await write(
      staff
        .patch('/api/tasks/' + response.body.id)
        .send({ internalNotes: 'Unauthorized change.' }),
    ).expect(403);
    expect(
      await db.collection('auditLogs').countDocuments({
        module: 'tasks',
        actorId: new ObjectId(staffId),
        action: 'view_internal_notes',
        outcome: 'denied',
      }),
    ).toBeGreaterThan(0);
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $set: { 'permissions.tasks': permissions } },
      );
  }

  await write(admin.post('/api/tasks'))
    .send({
      ...scope,
      name: 'Invalid task dates',
      startsAt: due.toISOString(),
      dueAt: start.toISOString(),
    })
    .expect(400);
  await write(admin.post('/api/tasks'))
    .send({
      ...scope,
      name: 'Duplicate collaborators',
      collaborators: [staffId, staffId],
    })
    .expect(400);
});

it('claims MongoDB scheduled jobs atomically and stops after bounded retries', async () => {
  const now = new Date();
  const jobs = db.collection('scheduledJobs');
  const meetingId = new ObjectId();
  await db.collection('meetings').insertOne({
    _id: meetingId,
    status: 'scheduled',
    scheduleVersion: 1,
    reminderIndex: 0,
    nextReminderAt: new Date(now.getTime() + 30_000),
    archivedAt: null,
  });
  await enqueueMeetingReminders(db, now);
  await enqueueMeetingReminders(db, now);
  expect(
    await jobs.countDocuments({
      _id: 'meeting/' + meetingId + '/1/0',
    }),
  ).toBe(1);
  await jobs.updateOne(
    { _id: 'meeting/' + meetingId + '/1/0' },
    { $set: { status: 'done' } },
  );

  const key = 'test/atomic/' + new ObjectId();
  await jobs.insertOne({
    _id: key,
    type: 'unsupported',
    payload: {},
    runAt: now,
    status: 'pending',
    attempts: 0,
    maxAttempts: 3,
    createdAt: now,
    updatedAt: now,
  });
  const claims = await Promise.all([
    claimDueJob(db, 'worker-a', now),
    claimDueJob(db, 'worker-b', now),
  ]);
  expect(claims.filter(Boolean)).toHaveLength(1);

  const retryKey = 'test/retry/' + new ObjectId();
  await jobs.insertOne({
    _id: retryKey,
    type: 'unsupported',
    payload: {},
    runAt: now,
    status: 'pending',
    attempts: 0,
    maxAttempts: 3,
    createdAt: now,
    updatedAt: now,
  });
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await expect(
      runDueJob(db, 'retry-worker-' + attempt, new Date()),
    ).rejects.toThrow('UnsupportedScheduledJob');
    const saved = await jobs.findOne({ _id: retryKey });
    expect(saved.attempts).toBe(attempt);
    if (attempt < 3) {
      expect(saved.status).toBe('pending');
      await jobs.updateOne(
        { _id: retryKey },
        { $set: { runAt: new Date(Date.now() - 1) } },
      );
    } else {
      expect(saved.status).toBe('failed');
    }
  }
});

it('materializes each recurring task once across workers and restarts, and skips archived tasks', async () => {
  const task = await create(admin, 'tasks', {
    ...scope,
    name: 'Durable recurring task',
    recurrence: 'daily',
    dueAt: date(1),
  });
  const parent = await db
    .collection('tasks')
    .findOne({ _id: new ObjectId(task.id) });
  await Promise.all([
    materializeTasks(db, parent.nextOccurrenceAt),
    materializeTasks(db, parent.nextOccurrenceAt),
  ]);
  await materializeTasks(db, parent.nextOccurrenceAt);
  expect(
    await db.collection('tasks').countDocuments({
      recurrenceSourceId: parent._id,
      occurrenceAt: parent.nextOccurrenceAt,
    }),
  ).toBe(1);
  expect(
    (
      await db.collection('tasks').findOne({ _id: parent._id })
    ).nextOccurrenceAt.getTime(),
  ).toBeGreaterThan(parent.nextOccurrenceAt.getTime());

  const interrupted = await create(admin, 'tasks', {
    ...scope,
    name: 'Interrupted recurring task',
    recurrence: 'weekly',
    dueAt: date(1),
  });
  const interruptedParent = await db
    .collection('tasks')
    .findOne({ _id: new ObjectId(interrupted.id) });
  await db.collection('tasks').insertOne({
    name: interruptedParent.name,
    clientId: interruptedParent.clientId,
    projectId: interruptedParent.projectId,
    recurrenceSourceId: interruptedParent._id,
    occurrenceAt: interruptedParent.nextOccurrenceAt,
    status: 'todo',
    recurrence: 'none',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await materializeTasks(db, interruptedParent.nextOccurrenceAt);
  expect(
    await db.collection('tasks').countDocuments({
      recurrenceSourceId: interruptedParent._id,
      occurrenceAt: interruptedParent.nextOccurrenceAt,
    }),
  ).toBe(1);
  expect(
    (
      await db.collection('tasks').findOne({ _id: interruptedParent._id })
    ).nextOccurrenceAt.getTime(),
  ).toBeGreaterThan(interruptedParent.nextOccurrenceAt.getTime());

  const cancelled = await create(admin, 'tasks', {
    ...scope,
    name: 'Archived recurring task',
    recurrence: 'daily',
    dueAt: date(1),
  });
  const archivedParent = await db
    .collection('tasks')
    .findOne({ _id: new ObjectId(cancelled.id) });
  await write(admin.delete('/api/tasks/' + cancelled.id)).expect(204);
  await materializeTasks(db, archivedParent.nextOccurrenceAt);
  expect(
    await db.collection('tasks').countDocuments({
      recurrenceSourceId: archivedParent._id,
    }),
  ).toBe(0);
});

it('recovers durable meeting reminders after restart and stops for joined or archived meetings', async () => {
  const jobs = db.collection('scheduledJobs');
  const startsAt = new Date(Date.now() + 15 * 60_000 + 30_000);
  const joinedMeeting = await create(admin, 'meetings', {
    ...scope,
    name: 'Restart reminder',
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 20 * 60_000).toISOString(),
    link: 'https://example.test/restart',
    participantIds: [staffId],
  });
  await enqueueMeetingReminders(db, new Date(Date.now() + 90_000));
  const reminderKey =
    'meeting/' +
    joinedMeeting.id +
    '/' +
    joinedMeeting.scheduleVersion +
    '/' +
    joinedMeeting.reminderIndex;
  expect(await jobs.findOne({ _id: reminderKey })).toBeTruthy();
  const reminder = await jobs.findOne({ _id: reminderKey });
  await runDueJob(
    db,
    'worker-after-restart',
    new Date(reminder.runAt.getTime() + 1000),
  );
  expect(
    await db.collection('notifications').countDocuments({
      module: 'meetings',
      userId: new ObjectId(staffId),
      recordId: new ObjectId(joinedMeeting.id),
      key: /^meeting\//,
    }),
  ).toBe(1);
  await write(staff.post('/api/meetings/' + joinedMeeting.id + '/join')).expect(
    204,
  );
  expect(
    (
      await db
        .collection('meetings')
        .findOne({ _id: new ObjectId(joinedMeeting.id) })
    ).nextReminderAt,
  ).toBeNull();

  const cancelledStart = new Date(Date.now() + 15 * 60_000 + 30_000);
  const cancelled = await create(admin, 'meetings', {
    ...scope,
    name: 'Cancelled reminder',
    startsAt: cancelledStart.toISOString(),
    endsAt: new Date(cancelledStart.getTime() + 20 * 60_000).toISOString(),
    link: 'https://example.test/cancelled',
    participantIds: [staffId],
  });
  await enqueueMeetingReminders(db, new Date(Date.now() + 90_000));
  const cancelledKey =
    'meeting/' +
    cancelled.id +
    '/' +
    cancelled.scheduleVersion +
    '/' +
    cancelled.reminderIndex;
  const cancelledJob = await jobs.findOne({ _id: cancelledKey });
  expect(cancelledJob).toBeTruthy();
  await write(admin.delete('/api/meetings/' + cancelled.id)).expect(204);
  await runDueJob(
    db,
    'worker-after-cancel',
    new Date(cancelledJob.runAt.getTime() + 1000),
  );
  expect(
    await db.collection('notifications').countDocuments({
      module: 'meetings',
      recordId: new ObjectId(cancelled.id),
      key: /^meeting\//,
    }),
  ).toBe(0);
});

it('requires authentication across every Admin API route family', async () => {
  const routes = [
    '/api/clients',
    '/api/projects',
    '/api/services',
    '/api/tasks',
    '/api/work',
    '/api/calendar-feed?start=2026-01-01T00:00:00.000Z&end=2026-01-03T00:00:00.000Z',
    '/api/approvals',
    '/api/files',
    '/api/documents',
    '/api/reports',
    '/api/meetings',
    '/api/messages',
    '/api/requests',
    '/api/notifications',
    '/api/dashboard',
    '/api/team',
    '/api/roles',
    '/api/workspace-settings/notifications',
  ];
  for (const path of routes) await request(app).get(path).expect(401);
});

it('returns audited permission denials across Admin Panel module routes', async () => {
  const role = await db.collection('roles').findOne({ nameKey: 'operator' });
  const original = role.permissions;
  const cases = [
    ['clients', '/api/clients'],
    ['services', '/api/services'],
    ['projects', '/api/projects'],
    ['tasks', '/api/tasks'],
    ['work', '/api/work'],
    [
      'calendar',
      '/api/calendar-feed?start=2026-01-01T00:00:00.000Z&end=2026-01-03T00:00:00.000Z',
    ],
    ['approvals', '/api/approvals'],
    ['files', '/api/files'],
    ['documents', '/api/documents'],
    ['reports', '/api/reports'],
    ['meetings', '/api/meetings'],
    ['messages', '/api/messages'],
    ['requests', '/api/requests'],
    ['notifications', '/api/notifications'],
    ['dashboard', '/api/dashboard'],
  ];
  try {
    for (const [module, path] of cases) {
      await db
        .collection('roles')
        .updateOne(
          { _id: role._id },
          { $set: { ['permissions.' + module]: [] } },
        );
      await staff.get(path).expect(403);
      expect(
        await db.collection('auditLogs').findOne({
          module,
          actorId: new ObjectId(staffId),
          outcome: 'denied',
        }),
      ).toBeTruthy();
      await db
        .collection('roles')
        .updateOne(
          { _id: role._id },
          { $set: { ['permissions.' + module]: original[module] } },
        );
    }
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $set: { 'permissions.notifications': ['view'] } },
      );
    await write(staff.post('/api/notifications/read-all')).expect(403);
    expect(
      await db.collection('auditLogs').findOne({
        module: 'notifications',
        action: 'edit',
        actorId: new ObjectId(staffId),
        outcome: 'denied',
      }),
    ).toBeTruthy();
    await staff.get('/api/team').expect(403);
    await staff.get('/api/roles').expect(403);
    await staff.get('/api/workspace-settings/notifications').expect(403);
    for (const module of ['team', 'settings'])
      expect(
        await db.collection('auditLogs').findOne({
          module,
          actorId: new ObjectId(staffId),
          outcome: 'denied',
        }),
      ).toBeTruthy();
  } finally {
    await db
      .collection('roles')
      .updateOne({ _id: role._id }, { $set: { permissions: original } });
  }
});

it('keeps work delivery private by default and scopes sharing permission', async () => {
  const service = await create(admin, 'services', {
    ...scope,
    name: 'SEO delivery plan',
    frequency: 'weekly',
    target: 2,
  });
  const entry = await create(admin, 'work', {
    ...scope,
    name: 'Published keyword update',
    serviceId: service.id,
    category: 'seo',
    performedAt: new Date(Date.now() - 60_000).toISOString(),
    gmbReview: 'not_applicable',
  });
  expect(entry.shared).toBe(false);
  const role = await db.collection('roles').findOne({ nameKey: 'operator' });
  const workPermissions = role.permissions.work;
  try {
    await db.collection('roles').updateOne(
      { _id: role._id },
      {
        $set: {
          'permissions.work': workPermissions.filter(
            (item) => item !== 'share',
          ),
        },
      },
    );
    await staff.get('/api/work/' + entry.id).expect(200);
    await write(
      staff.post('/api/work/' + entry.id + '/sharing').send({ shared: true }),
    ).expect(403);
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $set: { 'permissions.work': workPermissions } },
      );
  }
  const otherService = await create(admin, 'services', {
    ...otherScope,
    name: 'Other project plan',
    frequency: 'weekly',
    target: 1,
  });
  const privateOtherEntry = await create(admin, 'work', {
    ...otherScope,
    name: 'Other project work',
    serviceId: otherService.id,
    category: 'seo',
    performedAt: new Date(Date.now() - 60_000).toISOString(),
  });
  await staff.get('/api/work/' + privateOtherEntry.id).expect(403);
  await write(
    admin.post('/api/work/' + entry.id + '/sharing').send({ shared: true }),
  )
    .expect(200)
    .expect(({ body }) => expect(body.shared).toBe(true));
  await write(
    admin.post('/api/work/' + entry.id + '/sharing').send({ shared: false }),
  ).expect(200);
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'work',
      recordId: new ObjectId(entry.id),
      action: { $in: ['share', 'unshare'] },
    }),
  ).toBe(2);
  await write(
    admin.post('/api/work/' + entry.id + '/sharing').send({ shared: 'yes' }),
  ).expect(400);
});

it('restricts group membership, notifications and meeting reminder delivery', async () => {
  await write(admin.post('/api/messages'))
    .send({ name: 'No direct scope', participantIds: [adminId, staffId] })
    .expect(400);
  const betaAssignment = (
    await write(admin.post('/api/team/' + staffId + '/assignments'))
      .send(otherScope)
      .expect(201)
  ).body.id;
  const outsideGroup = await create(admin, 'messages', {
    ...otherScope,
    name: 'Unassigned project group',
    participantIds: [adminId, staffId],
  });
  const outsideStart = new Date(Date.now() + 60 * 60_000);
  const outsideMeeting = await create(admin, 'meetings', {
    ...otherScope,
    name: 'Unassigned project meeting',
    startsAt: outsideStart.toISOString(),
    endsAt: new Date(outsideStart.getTime() + 30 * 60_000).toISOString(),
    link: 'https://example.test/outside',
    participantIds: [staffId],
  });
  await write(
    admin.delete('/api/team/' + staffId + '/assignments/' + betaAssignment),
  ).expect(204);
  await staff.get('/api/messages/' + outsideGroup.id + '/posts').expect(403);
  await staff.get('/api/meetings/' + outsideMeeting.id).expect(403);
  for (const [module, id] of [
    ['messages', outsideGroup.id],
    ['meetings', outsideMeeting.id],
  ])
    expect(
      await db.collection('auditLogs').findOne({
        module,
        actorId: new ObjectId(staffId),
        recordId: new ObjectId(id),
        outcome: 'denied',
      }),
    ).toBeTruthy();
  const hiddenNotice = await db.collection('notifications').findOne({
    userId: new ObjectId(staffId),
    module: 'messages',
    recordId: new ObjectId(outsideGroup.id),
  });
  expect(hiddenNotice).toBeTruthy();
  await write(
    staff.post('/api/notifications/' + hiddenNotice._id + '/read'),
  ).expect(404);
  await write(staff.post('/api/notifications/read-all')).expect(204);
  expect(
    (await db.collection('notifications').findOne({ _id: hiddenNotice._id }))
      .readAt,
  ).toBeNull();
  const group = await create(admin, 'messages', {
    ...scope,
    name: 'Project chat',
    participantIds: [adminId, staffId],
  });
  await observer.get('/api/messages/' + group.id + '/posts').expect(403);
  const upload = await write(admin.post('/api/files'))
    .field(
      'metadata',
      JSON.stringify({ ...scope, name: 'Chat evidence', category: 'Evidence' }),
    )
    .attach('file', Buffer.from('%PDF-1.4\nchat attachment'), 'chat.pdf')
    .expect(201);
  const secretUpload = await write(admin.post('/api/files'))
    .field(
      'metadata',
      JSON.stringify({
        ...otherScope,
        name: 'Private file',
        category: 'Evidence',
      }),
    )
    .attach('file', Buffer.from('%PDF-1.4\nprivate'), 'private.pdf')
    .expect(201);
  const post = await create(admin, 'messages/' + group.id + '/posts', {
    body: 'Ready for review.',
    fileIds: [upload.body.id],
  });
  expect(post.fileIds).toEqual([upload.body.id]);
  expect(post.content).toBeUndefined();
  await write(
    staff.post('/api/messages/' + group.id + '/posts').send({
      body: 'Out of scope attachment',
      fileIds: [secretUpload.body.id],
    }),
  ).expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'files',
      actorId: new ObjectId(staffId),
      recordId: new ObjectId(secretUpload.body.id),
      outcome: 'denied',
    }),
  ).toBeTruthy();
  await staff
    .get('/api/messages/' + group.id + '/posts')
    .expect(200)
    .expect(({ body }) => expect(body[0].id).toBe(post.id));
  expect(
    await db.collection('auditLogs').findOne({
      module: 'messages',
      recordId: new ObjectId(post.id),
      action: 'create',
    }),
  ).toBeTruthy();
  await observer
    .get('/api/notifications')
    .expect(200)
    .expect(({ body }) => {
      expect(body.some(({ module }) => module === 'messages')).toBe(false);
    });
  const notifications = (await staff.get('/api/notifications').expect(200))
    .body;
  const messageNotification = notifications.find(
    ({ module }) => module === 'messages',
  );
  expect(messageNotification.recordId).toBe(group.id);
  await write(
    observer.post('/api/notifications/' + messageNotification.id + '/read'),
  ).expect(404);
  await write(
    staff.post('/api/notifications/' + messageNotification.id + '/read'),
  ).expect(204);
  const role = await db.collection('roles').findOne({ nameKey: 'operator' });
  const notificationPermissions = role.permissions.notifications;
  try {
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $set: { 'permissions.notifications': [] } },
      );
    await observer.get('/api/notifications').expect(403);
    expect(
      await db.collection('auditLogs').findOne({
        module: 'notifications',
        actorId: new ObjectId(observerId),
        outcome: 'denied',
      }),
    ).toBeTruthy();
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $set: { 'permissions.notifications': notificationPermissions } },
      );
  }

  const startsAt = new Date(Date.now() + 45 * 60_000);
  const time = Array.from(
    { length: 6 },
    (_, index) => (reminderAt(startsAt, index) - startsAt) / 60000,
  );
  expect(time).toEqual([-20, -15, -10, 0, 1, 2]);
  expect(firstSlot(startsAt, new Date(startsAt.getTime() - 16 * 60_000))).toBe(
    1,
  );
  const meeting = await create(admin, 'meetings', {
    ...scope,
    name: 'Delivery review',
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
    link: 'https://example.test/meeting',
    participantIds: [staffId, observerId],
  });
  const job = (index) => ({
    id: meeting.id,
    index,
    version: meeting.scheduleVersion,
  });
  await deliverReminder(db, job(0), reminderAt(startsAt, 0));
  await deliverReminder(db, job(0), reminderAt(startsAt, 0));
  await write(staff.post('/api/meetings/' + meeting.id + '/join')).expect(204);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'meetings',
      actorId: new ObjectId(staffId),
      recordId: new ObjectId(meeting.id),
      action: 'confirm_join',
    }),
  ).toBeTruthy();
  await deliverReminder(db, job(1), reminderAt(startsAt, 1));
  for (const [recipient, count] of [
    [staffId, 1],
    [observerId, 2],
  ]) {
    expect(
      await db.collection('notifications').countDocuments({
        module: 'meetings',
        userId: new ObjectId(recipient),
        recordId: new ObjectId(meeting.id),
        key: /^meeting\//,
      }),
    ).toBe(count);
  }
  await write(
    observer.post('/api/meetings/' + meeting.id + '/complete'),
  ).expect(403);
  await write(admin.post('/api/meetings/' + meeting.id + '/complete')).expect(
    204,
  );
  expect(
    await db.collection('auditLogs').findOne({
      module: 'meetings',
      actorId: new ObjectId(adminId),
      recordId: new ObjectId(meeting.id),
      action: 'complete',
    }),
  ).toBeTruthy();
  await deliverReminder(db, job(2), reminderAt(startsAt, 2));
  expect(
    await db.collection('notifications').countDocuments({
      module: 'meetings',
      recordId: new ObjectId(meeting.id),
      key: /^meeting\//,
    }),
  ).toBe(3);
  await write(admin.put('/api/workspace-settings/notifications'))
    .send({ inApp: true, disabledModules: ['tasks'] })
    .expect(200);
  const task = await create(admin, 'tasks', {
    ...scope,
    name: 'Muted notification',
    assigneeId: staffId,
  });
  expect(
    await db
      .collection('notifications')
      .countDocuments({ module: 'tasks', recordId: new ObjectId(task.id) }),
  ).toBe(0);
});

it('enforces task dependencies and records checklist changes', async () => {
  const prerequisite = await create(admin, 'tasks', {
    ...scope,
    name: 'Prepare campaign brief',
  });
  const dependent = await create(admin, 'tasks', {
    ...scope,
    name: 'Launch campaign',
    dependencies: [prerequisite.id],
  });

  await write(admin.patch('/api/tasks/' + dependent.id))
    .send({ status: 'done' })
    .expect(409);
  const checklist = await write(
    admin.post('/api/tasks/' + dependent.id + '/checklist'),
  )
    .send({ text: 'Verify launch links' })
    .expect(201);
  expect(checklist.body.done).toBe(false);
  await write(
    staff
      .patch('/api/tasks/' + dependent.id + '/checklist/' + checklist.body.id)
      .send({ done: true }),
  ).expect(200);
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'tasks',
      recordId: new ObjectId(dependent.id),
      action: { $in: ['checklist_add', 'checklist_update'] },
    }),
  ).toBe(2);

  await write(admin.patch('/api/tasks/' + prerequisite.id))
    .send({ dependencies: [dependent.id] })
    .expect(400);
  await write(admin.patch('/api/tasks/' + prerequisite.id))
    .send({ status: 'done' })
    .expect(200);
  await write(admin.patch('/api/tasks/' + dependent.id))
    .send({ status: 'done' })
    .expect(200);
});

it('tracks request lifecycle transitions and rejects invalid status jumps', async () => {
  const issue = await create(staff, 'requests', {
    ...scope,
    name: 'Update campaign assets',
    category: 'Creative',
    priority: 'high',
    dueAt: '2026-02-01T10:00:00.000Z',
  });
  expect(issue.status).toBe('new');
  expect(issue.statusHistory).toHaveLength(1);
  await write(staff.patch('/api/requests/' + issue.id))
    .send({ status: 'resolved' })
    .expect(409);
  await write(staff.patch('/api/requests/' + issue.id))
    .send({ status: 'accepted' })
    .expect(200);
  const detail = await staff.get('/api/requests/' + issue.id).expect(200);
  expect(detail.body.statusHistory.map(({ to }) => to)).toEqual([
    'new',
    'accepted',
  ]);
  await write(staff.patch('/api/requests/' + issue.id))
    .send({ status: 'in_progress' })
    .expect(200);
  await write(staff.patch('/api/requests/' + issue.id))
    .send({ status: 'resolved' })
    .expect(200);
});

it('converts meeting action items into idempotent scoped tasks', async () => {
  const startsAt = new Date(Date.now() + 60 * 60_000).toISOString();
  const endsAt = new Date(Date.now() + 90 * 60_000).toISOString();
  const meeting = await create(admin, 'meetings', {
    ...scope,
    name: 'Launch planning',
    purpose: 'Coordinate next steps',
    timezone: 'Asia/Kolkata',
    agenda: 'Review launch checklist',
    prepNotes: 'Bring updated metrics',
    minutes: '',
    startsAt,
    endsAt,
    link: 'https://example.test/launch',
    participantIds: [adminId, staffId],
  });
  const body = {
    key: 'c0f6e5d3-d632-4e98-9f51-84d96ee3e80b',
    name: 'Publish launch checklist',
    description: 'Send the final checklist to the team.',
    assigneeId: staffId,
    dueAt: null,
  };
  const results = await Promise.all(
    [0, 1].map(() =>
      write(admin.post('/api/meetings/' + meeting.id + '/action-items')).send(
        body,
      ),
    ),
  );
  expect(results.map(({ status }) => status).sort()).toEqual([200, 201]);
  const created = results[0];
  expect(created.body.sourceMeetingId).toBe(meeting.id);
  expect(results[1].body.id).toBe(created.body.id);
  const replay = await write(
    admin.post('/api/meetings/' + meeting.id + '/action-items'),
  )
    .send(body)
    .expect(200);
  expect(replay.body.id).toBe(created.body.id);
  await staff
    .get('/api/meetings/' + meeting.id + '/action-items')
    .expect(200)
    .expect(({ body: items }) => expect(items).toHaveLength(1));
});

it('applies notification preferences per recipient without changing other staff', async () => {
  await write(admin.put('/api/workspace-settings/notifications'))
    .send({ inApp: true, disabledModules: [] })
    .expect(200);
  await write(staff.put('/api/notifications/preferences'))
    .send({ inApp: true, disabledModules: ['tasks'] })
    .expect(200);
  await staff
    .get('/api/notifications/preferences')
    .expect(200)
    .expect(({ body }) => expect(body.disabledModules).toContain('tasks'));
  const task = await create(admin, 'tasks', {
    ...scope,
    name: 'Private preference task',
  });
  expect(
    await db.collection('notifications').countDocuments({
      module: 'tasks',
      recordId: new ObjectId(task.id),
      userId: new ObjectId(staffId),
    }),
  ).toBe(0);
  expect(
    await db.collection('notifications').countDocuments({
      module: 'tasks',
      recordId: new ObjectId(task.id),
      userId: new ObjectId(observerId),
    }),
  ).toBe(1);
});

it('archives private files without deleting their versions and allows scoped restoration', async () => {
  const uploaded = await write(admin.post('/api/files'))
    .field(
      'metadata',
      JSON.stringify({
        ...scope,
        name: 'Retention evidence',
        category: 'Evidence',
        tags: ['Retention', 'Campaign'],
      }),
    )
    .attach('file', Buffer.from('%PDF-1.4\nretained evidence'), 'retention.pdf')
    .expect(201);
  expect(uploaded.body.tags).toEqual(['retention', 'campaign']);
  const versionCount = await db.collection('fileVersions').countDocuments({
    fileId: new ObjectId(uploaded.body.id),
    module: 'files',
  });
  await write(admin.delete('/api/files/' + uploaded.body.id)).expect(204);
  await staff.get('/api/files/' + uploaded.body.id).expect(403);
  await staff
    .get('/api/files?archived=true')
    .expect(200)
    .expect(({ body }) => {
      expect(body.some(({ id }) => id === uploaded.body.id)).toBe(true);
    });
  await write(staff.post('/api/files/' + uploaded.body.id + '/restore')).expect(
    200,
  );
  expect(
    await db.collection('fileVersions').countDocuments({
      fileId: new ObjectId(uploaded.body.id),
      module: 'files',
    }),
  ).toBe(versionCount);
  await staff.get('/api/files/' + uploaded.body.id).expect(200);
});

it('scopes document reads, audits permission failures, and archives without deleting versions', async () => {
  const uploadDocument = async (agent, name, targetScope) =>
    write(agent.post('/api/documents'))
      .field(
        'metadata',
        JSON.stringify({
          ...targetScope,
          name,
          description: '',
          category: 'Agreement',
          tags: [],
        }),
      )
      .attach('file', Buffer.from(name), name + '.txt')
      .expect(201);

  const hidden = await uploadDocument(admin, 'Unassigned document', otherScope);
  await observer.get('/api/documents/' + hidden.body.id).expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      actorId: new ObjectId(observerId),
      module: 'documents',
      recordId: new ObjectId(hidden.body.id),
      action: 'view',
      outcome: 'denied',
    }),
  ).toBeTruthy();

  const visible = await uploadDocument(admin, 'Client agreement', scope);
  const operatorRole = await db.collection('roles').findOne({
    nameKey: 'operator',
  });
  const originalPermissions = operatorRole.permissions.documents;
  try {
    await db
      .collection('roles')
      .updateOne(
        { _id: operatorRole._id },
        { $set: { 'permissions.documents': [] } },
      );
    await observer.get('/api/documents/' + visible.body.id).expect(403);
    expect(
      await db.collection('auditLogs').findOne({
        actorId: new ObjectId(observerId),
        module: 'documents',
        recordId: null,
        action: 'view',
        outcome: 'denied',
      }),
    ).toBeTruthy();
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: operatorRole._id },
        { $set: { 'permissions.documents': originalPermissions } },
      );
  }

  const fileId = new ObjectId(visible.body.id);
  const versions = db.collection('fileVersions');
  const count = await versions.countDocuments({ fileId, module: 'documents' });
  await write(staff.delete('/api/documents/' + visible.body.id)).expect(204);
  await staff
    .get(
      '/api/documents?clientId=' +
        scope.clientId +
        '&projectId=' +
        scope.projectId,
    )
    .expect(200)
    .expect(({ body }) =>
      expect(body.some(({ id }) => id === visible.body.id)).toBe(false),
    );
  await staff
    .get(
      '/api/documents?clientId=' +
        scope.clientId +
        '&projectId=' +
        scope.projectId +
        '&archived=true',
    )
    .expect(200)
    .expect(({ body }) =>
      expect(body.some(({ id }) => id === visible.body.id)).toBe(true),
    );
  await write(
    staff.post('/api/documents/' + visible.body.id + '/restore'),
  ).expect(200);
  expect(await versions.countDocuments({ fileId, module: 'documents' })).toBe(
    count,
  );
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'documents',
      recordId: fileId,
      action: 'archive',
    }),
  ).toBe(1);
});

it('enforces service task completion gates and records admin overrides', async () => {
  const service = await create(admin, 'services', {
    ...scope,
    name: 'DoD gated service',
    deliverables: [
      {
        name: 'Reviewed post',
        frequency: 'monthly',
        target: 4,
        evidenceRequired: true,
        approval: 'internal',
        rollover: 'lapse',
      },
    ],
    playbook: {
      checklist: ['Check links'],
      acceptedEvidenceTypes: ['text'],
      approval: 'internal',
    },
  });
  const task = await create(admin, 'tasks', {
    ...scope,
    name: 'Review post',
    assigneeId: staffId,
    serviceId: service.id,
    serviceDeliverableId: service.deliverables[0].deliverableId,
    estimateMinutes: 60,
  });
  await write(admin.patch('/api/tasks/' + task.id))
    .send({ status: 'done' })
    .expect(409)
    .expect(({ body }) =>
      expect(body.code).toBe('SERVICE_CHECKLIST_INCOMPLETE'),
    );
  const item = (
    await db.collection('tasks').findOne({ _id: new ObjectId(task.id) })
  ).checklist[0];
  await write(
    admin.patch(
      '/api/tasks/' + task.id + '/checklist/' + item._id.toHexString(),
    ),
  )
    .send({ done: true })
    .expect(200);
  await write(admin.patch('/api/tasks/' + task.id))
    .send({ status: 'done' })
    .expect(409)
    .expect(({ body }) => expect(body.code).toBe('SERVICE_EVIDENCE_REQUIRED'));
  await write(admin.patch('/api/tasks/' + task.id))
    .send({
      evidenceItems: [{ type: 'text', value: 'Reviewed links and copy.' }],
    })
    .expect(200);
  await write(admin.patch('/api/tasks/' + task.id))
    .send({ status: 'done' })
    .expect(409)
    .expect(({ body }) => expect(body.code).toBe('SERVICE_APPROVAL_REQUIRED'));
  const work = await create(admin, 'work', {
    ...scope,
    name: 'Reviewed post',
    serviceId: service.id,
    serviceDeliverableId: service.deliverables[0].deliverableId,
    taskId: task.id,
    category: 'blog',
    performedAt: new Date(Date.now() - 60_000).toISOString(),
    evidenceItems: [{ type: 'text', value: 'Review complete.' }],
  });
  await write(admin.post('/api/work/' + work.id + '/submit'))
    .send({})
    .expect(201);
  const approval = await db
    .collection('approvals')
    .findOne({ workId: new ObjectId(work.id) });
  await write(admin.post('/api/approvals/' + approval._id + '/decisions'))
    .send({ decision: 'approve_internal' })
    .expect(200);
  await write(admin.patch('/api/tasks/' + task.id))
    .send({ status: 'done' })
    .expect(200);
  await write(
    admin.patch(
      '/api/tasks/' + task.id + '/checklist/' + item._id.toHexString(),
    ),
  )
    .send({ done: false })
    .expect(409);

  const overrideTask = await create(admin, 'tasks', {
    ...scope,
    name: 'Override task',
    serviceId: service.id,
    serviceDeliverableId: service.deliverables[0].deliverableId,
  });
  await write(admin.patch('/api/tasks/' + overrideTask.id))
    .send({ status: 'done', overrideDoneReason: 'Approved exception.' })
    .expect(200);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'tasks',
      action: 'override_done',
      recordId: new ObjectId(overrideTask.id),
    }),
  ).toBeTruthy();
});

it('tracks scoped task workload and time, and prevents duplicate source tasks', async () => {
  const task = await create(admin, 'tasks', {
    ...scope,
    name: 'Scoped time task',
    assigneeId: staffId,
    estimateMinutes: 45,
    dueAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
  });
  await staff
    .get('/api/tasks/workload')
    .query({
      assigneeId: staffId,
      clientId: scope.clientId,
      projectId: scope.projectId,
    })
    .expect(200)
    .expect(({ body }) => expect(body.dueNext7).toBeGreaterThan(0));
  await staff
    .get('/api/tasks/workload')
    .query({
      assigneeId: staffId,
      clientId: scope.clientId,
      projectId: otherScope.projectId,
    })
    .expect(403);
  const now = new Date();
  await db.collection('tasks').insertMany(
    Array.from({ length: 16 }, (_, index) => ({
      ...Object.fromEntries(
        Object.entries(scope).map(([key, value]) => [
          key,
          key === 'projectId' ? new ObjectId(value) : new ObjectId(value),
        ]),
      ),
      name: 'Workload fixture ' + index,
      assigneeId: new ObjectId(staffId),
      status: 'todo',
      priority: 'normal',
      dueAt: new Date(now.getTime() + (index < 4 ? -86_400_000 : 86_400_000)),
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    })),
  );
  await staff
    .get('/api/tasks/workload')
    .query({
      assigneeId: staffId,
      clientId: scope.clientId,
      projectId: scope.projectId,
    })
    .expect(200)
    .expect(({ body }) =>
      expect(body.warnings).toEqual({ open: true, overdue: true }),
    );
  await write(staff.post('/api/tasks/' + task.id + '/time'))
    .send({ minutes: 20, note: 'Review' })
    .expect(201);
  await staff
    .get('/api/tasks/' + task.id + '/time')
    .expect(200)
    .expect(({ body }) =>
      expect(body).toMatchObject({ estimateMinutes: 45, actualMinutes: 20 }),
    );
  await staff
    .get('/api/task-time/summary')
    .query({ clientId: scope.clientId, projectId: scope.projectId })
    .expect(200)
    .expect(({ body }) => expect(body.actualMinutes).toBe(20));
  await staff
    .get('/api/task-time/summary')
    .query({ clientId: scope.clientId, projectId: otherScope.projectId })
    .expect(403);
  const privateTask = await create(admin, 'tasks', {
    ...otherScope,
    name: 'Private time scope task',
  });
  await staff.get('/api/tasks/' + privateTask.id + '/time').expect(403);
  const role = await db.collection('roles').findOne({ nameKey: 'operator' });
  const taskPermissions = role.permissions.tasks;
  try {
    await db.collection('roles').updateOne(
      { _id: role._id },
      {
        $set: {
          'permissions.tasks': taskPermissions.filter(
            (item) => item !== 'time.edit',
          ),
        },
      },
    );
    await write(staff.post('/api/tasks/' + task.id + '/time'))
      .send({ minutes: 5 })
      .expect(403);
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: role._id },
        { $set: { 'permissions.tasks': taskPermissions } },
      );
  }
  const group = await create(admin, 'messages', {
    clientId: scope.clientId,
    projectId: null,
    name: 'Task source group',
    participantIds: [adminId, staffId],
  });
  const message = await write(
    admin.post('/api/messages/' + group.id + '/posts'),
  )
    .send({ body: 'Please review this item.' })
    .expect(201);
  const first = await write(
    admin.post('/api/messages/' + message.body.id + '/tasks'),
  )
    .send({ name: 'Review message' })
    .expect(201);
  const duplicate = await write(
    admin.post('/api/messages/' + message.body.id + '/tasks'),
  )
    .send({ name: 'Duplicate should be ignored' })
    .expect(201);
  expect(duplicate.body.id).toBe(first.body.id);
  await admin
    .get('/api/messages/' + group.id + '/tasks')
    .expect(200)
    .expect(({ body }) => expect(body).toHaveLength(1));
  await observer.get('/api/messages/' + group.id + '/tasks').expect(403);
});

it('creates work versions, verifies tampering, voids with a reason and publishes immutable scorecards', async () => {
  const service = await create(admin, 'services', {
    ...scope,
    name: 'Scorecard service',
    deliverables: [
      {
        name: 'Monthly update',
        frequency: 'monthly',
        target: 4,
        evidenceRequired: false,
        approval: 'none',
        rollover: 'lapse',
      },
    ],
  });
  const deliverableId = service.deliverables[0].deliverableId;
  await admin
    .get('/api/workspace-settings/task-work')
    .expect(200)
    .expect(({ body }) =>
      expect(body).toMatchObject({
        workload: { openLimit: 15, overdueLimit: 3 },
        pace: { onTrack: 0.9, atRisk: 0.7 },
      }),
    );
  await write(admin.put('/api/workspace-settings/task-work'))
    .send({
      workload: { openLimit: 20, overdueLimit: 4 },
      pace: { onTrack: 0.95, atRisk: 0.75 },
    })
    .expect(200);
  const period = servicePeriod(new Date(), 'monthly');
  await generateServicePeriod(db, {
    serviceId: service.id,
    deliverableId,
    periodKey: period.periodKey,
    generatedAhead: false,
  });
  const pace = await admin
    .get('/api/work-tracker/pace')
    .query({ clientId: scope.clientId, projectId: scope.projectId })
    .expect(200);
  await staff
    .get('/api/work-tracker/pace')
    .query({ clientId: scope.clientId, projectId: otherScope.projectId })
    .expect(403);
  expect(pace.body).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        serviceName: service.name,
        paceStatus: expect.any(String),
      }),
    ]),
  );
  const entry = await create(admin, 'work', {
    ...scope,
    name: 'Monthly update',
    serviceId: service.id,
    serviceDeliverableId: deliverableId,
    category: 'seo',
    hours: 3.5,
    performedAt: new Date(Date.now() - 60_000).toISOString(),
  });
  expect(entry.hours).toBe(3.5);
  await write(admin.post('/api/work'))
    .send({
      ...scope,
      name: 'Invalid hours entry',
      serviceId: service.id,
      serviceDeliverableId: deliverableId,
      category: 'seo',
      hours: 1001,
      performedAt: new Date().toISOString(),
    })
    .expect(400);
  await write(admin.patch('/api/work/' + entry.id))
    .send({ units: 2 })
    .expect(400);
  await write(admin.patch('/api/work/' + entry.id))
    .send({ units: 2, hours: 4.25, changeReason: 'Corrected quantity.' })
    .expect(200)
    .expect(({ body }) => expect(body.hours).toBe(4.25));
  const latestWorkVersion = await db
    .collection('workVersions')
    .findOne({ workId: new ObjectId(entry.id), version: 2 });
  expect(latestWorkVersion.after.hours).toBe(4.25);
  const duplicateUrl = 'https://example.test/evidence/reused';
  await create(admin, 'work', {
    ...scope,
    name: 'First URL evidence',
    serviceId: service.id,
    serviceDeliverableId: deliverableId,
    category: 'seo',
    performedAt: new Date(Date.now() - 60_000).toISOString(),
    evidenceItems: [{ type: 'link', value: duplicateUrl }],
  });
  await write(admin.post('/api/work'))
    .send({
      ...scope,
      name: 'Duplicate URL evidence',
      serviceId: service.id,
      serviceDeliverableId: deliverableId,
      category: 'seo',
      performedAt: new Date(Date.now() - 60_000).toISOString(),
      evidenceItems: [{ type: 'link', value: duplicateUrl }],
    })
    .expect(409)
    .expect(({ body }) =>
      expect(body.code).toBe('DUPLICATE_EVIDENCE_ACK_REQUIRED'),
    );
  const acknowledged = await create(admin, 'work', {
    ...scope,
    name: 'Acknowledged duplicate evidence',
    serviceId: service.id,
    serviceDeliverableId: deliverableId,
    category: 'seo',
    performedAt: new Date(Date.now() - 60_000).toISOString(),
    evidenceItems: [{ type: 'link', value: duplicateUrl }],
    duplicateEvidenceNote: 'Same source reused for a follow-up.',
  });
  expect(acknowledged.duplicateEvidenceWarning).toBe(true);
  await write(admin.post('/api/work'))
    .send({
      ...scope,
      name: 'Invalid URL evidence',
      serviceId: service.id,
      serviceDeliverableId: deliverableId,
      category: 'seo',
      performedAt: new Date(Date.now() - 60_000).toISOString(),
      evidenceItems: [{ type: 'link', value: 'javascript:alert(1)' }],
    })
    .expect(400);
  await write(admin.post('/api/work/' + entry.id + '/verify-history'))
    .send({})
    .expect(200)
    .expect(({ body }) => expect(body.intact).toBe(true));
  await db
    .collection('workVersions')
    .updateOne(
      { workId: new ObjectId(entry.id), version: 1 },
      { $set: { reason: 'tampered' } },
    );
  await write(admin.post('/api/work/' + entry.id + '/verify-history'))
    .send({})
    .expect(200)
    .expect(({ body }) => expect(body.intact).toBe(false));
  await write(admin.post('/api/work/' + entry.id + '/void'))
    .send({ reason: 'Duplicate entry.' })
    .expect(200);
  const scorecard = await write(
    admin.post('/api/work-tracker/scorecards/generate'),
  )
    .send({
      clientId: scope.clientId,
      monthKey: new Date().toISOString().slice(0, 7),
    })
    .expect(201);
  await write(
    admin.post(
      '/api/work-tracker/scorecards/' + scorecard.body.id + '/publish',
    ),
  )
    .send({})
    .expect(200);
  await write(
    admin.put('/api/work-tracker/scorecards/' + scorecard.body.id + '/note'),
  )
    .send({ note: 'Too late.' })
    .expect(409);
  await admin
    .get('/api/work-tracker/scorecards/' + scorecard.body.id + '/csv')
    .expect(200);
  const unassigned = await create(admin, 'clients', {
    name: 'Scorecard scope test client',
    contactName: 'Operations',
  });
  await write(staff.post('/api/work-tracker/scorecards/generate'))
    .send({
      clientId: unassigned.id,
      monthKey: new Date().toISOString().slice(0, 7),
    })
    .expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'workTracker',
      action: 'scorecard.view',
      outcome: 'denied',
      actorId: new ObjectId(staffId),
    }),
  ).toBeTruthy();
  const otherService = await create(admin, 'services', {
    ...otherScope,
    name: 'Private history service',
    frequency: 'weekly',
    target: 1,
  });
  const privateWork = await create(admin, 'work', {
    ...otherScope,
    name: 'Private history work',
    serviceId: otherService.id,
    category: 'seo',
    performedAt: new Date(Date.now() - 60_000).toISOString(),
  });
  await staff.get('/api/work/' + privateWork.id + '/history').expect(403);
  const schedulerNow = new Date();
  const previousMonth = new Date(
    Date.UTC(schedulerNow.getUTCFullYear(), schedulerNow.getUTCMonth() - 1, 1),
  )
    .toISOString()
    .slice(0, 7);
  await Promise.all([
    enqueueScorecardJobs(db, schedulerNow),
    enqueueScorecardJobs(db, schedulerNow),
  ]);
  expect(
    await db.collection('scheduledJobs').countDocuments({
      _id: 'work-scorecard/' + scope.clientId + '/' + previousMonth,
    }),
  ).toBe(1);
});

it('paginates task and work feeds on the server beyond the former record cap', async () => {
  const now = new Date();
  const scopeFields = {
    clientId: new ObjectId(scope.clientId),
    projectId: new ObjectId(scope.projectId),
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const taskRows = Array.from({ length: 255 }, (_, index) => ({
    _id: new ObjectId(),
    ...scopeFields,
    name: `pagination-task-${index}`,
    description: '',
    status: 'todo',
    priority: 'normal',
    dueAt: null,
  }));
  const workRows = Array.from({ length: 255 }, (_, index) => ({
    _id: new ObjectId(),
    ...scopeFields,
    name: `pagination-work-${index}`,
    description: '',
    status: 'delivered',
    category: 'seo',
    serviceId: new ObjectId(),
    performedAt: now,
    units: 1,
    evidenceIds: [],
    evidenceItems: [],
    metrics: {},
    shared: false,
  }));
  const slotRows = Array.from({ length: 255 }, (_, index) => ({
    _id: new ObjectId(),
    ...scopeFields,
    name: `pagination-slot-${index}`,
    scheduleKey: `pagination-slot-key-${index}`,
    status: 'pending',
    dueAt: now,
    periodKey: '2026-12-01',
  }));
  await db.collection('tasks').insertMany(taskRows);
  await db.collection('work').insertMany(workRows);
  await db.collection('serviceScheduleSlots').insertMany(slotRows);
  try {
    const sortedTasks = await admin
      .get('/api/tasks?page=1&pageSize=3&search=pagination-task-&sort=name_asc')
      .expect(200);
    expect(sortedTasks.body.items.map(({ name }) => name)).toEqual([
      'pagination-task-0',
      'pagination-task-1',
      'pagination-task-10',
    ]);
    await admin.get('/api/tasks?page=1&pageSize=3&sort=unknown').expect(400);
    for (const [agent, path, count] of [
      [admin, '/api/tasks', 255],
      [staff, '/api/tasks', 255],
      [admin, '/api/work', 255],
      [staff, '/api/work', 255],
    ]) {
      const firstPage = await agent
        .get(path + '?page=1&pageSize=25&search=pagination-')
        .expect(200);
      expect(firstPage.body.total).toBe(count);
      expect(firstPage.body.items).toHaveLength(25);
      if (path === '/api/tasks') {
        expect(firstPage.body.summary.total).toBe(count);
        expect(firstPage.body.summary.todo).toBe(count);
      } else {
        expect(firstPage.body.summary.total).toBe(count);
        expect(firstPage.body.summary.delivered).toBe(count);
      }
      const lastPage = await agent
        .get(path + '?page=11&pageSize=25&search=pagination-')
        .expect(200);
      expect(lastPage.body.items).toHaveLength(5);
      expect(lastPage.body.page).toBe(11);
      const legacyArray = await agent.get(path).expect(200);
      expect(
        legacyArray.body.filter((record) =>
          record.name.startsWith('pagination-'),
        ),
      ).toHaveLength(count);
    }
    const slotPage = await admin
      .get('/api/work/schedule-slots?page=1&pageSize=25')
      .expect(200);
    expect(slotPage.body.total).toBe(
      await db
        .collection('serviceScheduleSlots')
        .countDocuments({ archivedAt: null, status: 'pending' }),
    );
    expect(slotPage.body.total).toBeGreaterThan(250);
    expect(slotPage.body.items).toHaveLength(25);
    const allSlots = await staff.get('/api/work/schedule-slots').expect(200);
    expect(
      allSlots.body.filter((slot) => slot.name.startsWith('pagination-slot-')),
    ).toHaveLength(255);
  } finally {
    await db.collection('tasks').deleteMany({ name: /^pagination-task-/ });
    await db.collection('work').deleteMany({ name: /^pagination-work-/ });
    await db
      .collection('serviceScheduleSlots')
      .deleteMany({ name: /^pagination-slot-/ });
  }
});

it('keeps task discussion and follow actions scoped, private, and auditable', async () => {
  const clientId = (
    await write(admin.post('/api/clients'))
      .send({ name: 'Task collaboration scope', contactName: 'Owner' })
      .expect(201)
  ).body.id;
  const projectId = (
    await write(admin.post('/api/projects'))
      .send({ name: 'Task collaboration project', clientId })
      .expect(201)
  ).body.id;
  const task = await create(admin, 'tasks', {
    clientId,
    projectId,
    name: 'Review campaign plan',
  });
  await write(admin.post(`/api/tasks/${task.id}/comments`))
    .send({ body: 'Draft is ready for internal review.' })
    .expect(201)
    .then(({ body }) => {
      expect(body.shared).toBe(false);
      expect(body.authorName).toBe('administrator');
    });
  const comments = await write(
    admin.get(`/api/tasks/${task.id}/comments`),
  ).expect(200);
  expect(comments.body).toHaveLength(1);
  await write(admin.post(`/api/tasks/${task.id}/follow`))
    .send({})
    .expect(200);
  const followed = await db
    .collection('tasks')
    .findOne({ _id: new ObjectId(task.id) });
  expect(followed.followerIds.map(String)).toContain(adminId);
  await write(admin.delete(`/api/tasks/${task.id}/follow`)).expect(204);
  await write(observer.post(`/api/tasks/${task.id}/comments`))
    .send({ body: 'Out of scope comment' })
    .expect(403);
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'tasks',
      action: 'comment',
      recordId: new ObjectId(task.id),
    }),
  ).toBe(1);
  const assignedTask = await create(admin, 'tasks', {
    ...scope,
    name: 'Permission check task',
  });
  const operator = await db
    .collection('users')
    .findOne({ _id: new ObjectId(staffId) }, { projection: { roleId: 1 } });
  try {
    await db
      .collection('roles')
      .updateOne(
        { _id: operator.roleId },
        { $pull: { 'permissions.tasks': 'comment' } },
      );
    await write(staff.post(`/api/tasks/${assignedTask.id}/comments`))
      .send({ body: 'This comment permission is disabled.' })
      .expect(403);
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: operator.roleId },
        { $addToSet: { 'permissions.tasks': 'comment' } },
      );
  }
});

it('returns true task overview counts beyond pagination with assignment scope and sequential task codes', async () => {
  const beforeAdmin = await write(admin.get('/api/tasks/overview')).expect(200);
  const beforeStaff = await write(staff.get('/api/tasks/overview')).expect(200);
  const names = Array.from(
    { length: 12 },
    (_, index) => `overview-count-${index}`,
  );
  const created = await Promise.all(
    names.map((name, index) =>
      create(admin, 'tasks', {
        ...scope,
        name,
        status: 'todo',
        priority: 'normal',
        ...(index === 0 && { assigneeId: staffId }),
      }),
    ),
  );
  expect(created.every(({ code }) => /^TSK-\d{4,}$/.test(code))).toBe(true);
  expect(new Set(created.map(({ code }) => code)).size).toBe(created.length);

  const privateClient = await create(admin, 'clients', {
    name: 'Unassigned task overview client',
    contactName: 'Owner',
  });
  const privateProject = await create(admin, 'projects', {
    name: 'Unassigned task overview project',
    clientId: privateClient.id,
  });
  await create(admin, 'tasks', {
    clientId: privateClient.id,
    projectId: privateProject.id,
    name: 'overview-private-task',
    status: 'todo',
  });

  const afterAdmin = await write(admin.get('/api/tasks/overview')).expect(200);
  const afterStaff = await write(staff.get('/api/tasks/overview')).expect(200);
  expect(
    afterAdmin.body.counts.totalOpen - beforeAdmin.body.counts.totalOpen,
  ).toBe(13);
  expect(
    afterStaff.body.counts.totalOpen - beforeStaff.body.counts.totalOpen,
  ).toBe(12);
  expect(
    afterStaff.body.counts.assignedToMe - beforeStaff.body.counts.assignedToMe,
  ).toBe(1);
  expect(afterAdmin.body.tabs.created - beforeAdmin.body.tabs.created).toBe(13);
  expect(afterStaff.body.tabs.mine - beforeStaff.body.tabs.mine).toBe(1);

  const role = await db
    .collection('users')
    .findOne({ _id: new ObjectId(staffId) }, { projection: { roleId: 1 } });
  try {
    await db
      .collection('roles')
      .updateOne(
        { _id: role.roleId },
        { $pull: { 'permissions.tasks': 'view' } },
      );
    await write(staff.get('/api/tasks/overview')).expect(403);
    expect(
      await db.collection('auditLogs').findOne({
        module: 'tasks',
        action: 'view',
        outcome: 'denied',
        actorId: new ObjectId(staffId),
      }),
    ).toBeTruthy();
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: role.roleId },
        { $addToSet: { 'permissions.tasks': 'view' } },
      );
    await db.collection('tasks').deleteMany({ name: /^overview-/ });
  }
});

it('returns scoped Work Tracker dashboard totals and six month delivery data', async () => {
  const baselineAdmin = await write(
    admin.get('/api/work-tracker/overview'),
  ).expect(200);
  const baselineStaff = await write(
    staff.get('/api/work-tracker/overview'),
  ).expect(200);
  const now = new Date();
  const periodStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
  const periodEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  const periodKey = periodStart.toISOString().slice(0, 10);
  const serviceId = new ObjectId();
  const deliverableId = new ObjectId();
  const privateClient = await create(admin, 'clients', {
    name: 'Unassigned Work Tracker client',
    contactName: 'Owner',
  });
  const privateScope = {
    clientId: new ObjectId(privateClient.id),
    projectId: null,
  };
  const privateService = new ObjectId();
  const privateDeliverable = new ObjectId();
  const createdAt = new Date();
  await db.collection('serviceSchedulePeriods').insertMany([
    {
      serviceId,
      deliverableId,
      periodKey,
      periodStart,
      periodEnd,
      target: 6,
      clientId: new ObjectId(scope.clientId),
      projectId: new ObjectId(scope.projectId),
      archivedAt: null,
    },
    {
      serviceId: privateService,
      deliverableId: privateDeliverable,
      periodKey,
      periodStart,
      periodEnd,
      target: 90,
      ...privateScope,
      archivedAt: null,
    },
  ]);
  await db.collection('serviceScheduleSlots').insertMany([
    ...[
      { status: 'completed', dueAt: new Date(now.getTime() - 2 * 86_400_000) },
      { status: 'pending', dueAt: new Date(now.getTime() - 86_400_000) },
      { status: 'pending', dueAt: new Date(now.getTime() + 86_400_000) },
    ].map((item, index) => ({
      _id: new ObjectId(),
      scheduleKey: `work-overview-${createdAt.getTime()}-${index}`,
      serviceId,
      deliverableId,
      periodKey,
      ...item,
      clientId: new ObjectId(scope.clientId),
      projectId: new ObjectId(scope.projectId),
      archivedAt: null,
    })),
    {
      _id: new ObjectId(),
      scheduleKey: `work-overview-private-${createdAt.getTime()}`,
      serviceId: privateService,
      deliverableId: privateDeliverable,
      periodKey,
      status: 'pending',
      dueAt: new Date(now.getTime() - 86_400_000),
      ...privateScope,
      archivedAt: null,
    },
  ]);
  await db.collection('work').insertOne({
    _id: new ObjectId(),
    name: `work-overview-entry-${createdAt.getTime()}`,
    serviceId,
    serviceDeliverableId: deliverableId,
    servicePeriodKey: periodKey,
    category: 'seo',
    performedAt: now,
    units: 2,
    status: 'delivered',
    extraWork: true,
    ...{
      clientId: new ObjectId(scope.clientId),
      projectId: new ObjectId(scope.projectId),
    },
    archivedAt: null,
  });
  try {
    const currentAdmin = await write(
      admin.get('/api/work-tracker/overview'),
    ).expect(200);
    const currentStaff = await write(
      staff.get('/api/work-tracker/overview'),
    ).expect(200);
    expect(
      currentAdmin.body.counts.scheduled - baselineAdmin.body.counts.scheduled,
    ).toBe(4);
    expect(
      currentAdmin.body.counts.completed - baselineAdmin.body.counts.completed,
    ).toBe(1);
    expect(
      currentAdmin.body.counts.pending - baselineAdmin.body.counts.pending,
    ).toBe(3);
    expect(
      currentAdmin.body.counts.overdue - baselineAdmin.body.counts.overdue,
    ).toBe(2);
    expect(
      currentAdmin.body.counts.workEntries -
        baselineAdmin.body.counts.workEntries,
    ).toBe(1);
    expect(
      currentAdmin.body.counts.extraWork - baselineAdmin.body.counts.extraWork,
    ).toBe(1);
    expect(
      currentStaff.body.counts.scheduled - baselineStaff.body.counts.scheduled,
    ).toBe(3);
    expect(
      currentStaff.body.counts.overdue - baselineStaff.body.counts.overdue,
    ).toBe(1);
    expect(currentAdmin.body.deliveryPerformance).toHaveLength(6);
    expect(
      currentAdmin.body.deliveryPerformance.at(-1).planned,
    ).toBeGreaterThanOrEqual(6);
    expect(
      currentAdmin.body.deliveryPerformance.at(-1).completed,
    ).toBeGreaterThanOrEqual(2);

    const role = await db
      .collection('users')
      .findOne({ _id: new ObjectId(staffId) }, { projection: { roleId: 1 } });
    try {
      await db
        .collection('roles')
        .updateOne(
          { _id: role.roleId },
          { $pull: { 'permissions.work': 'view' } },
        );
      await write(staff.get('/api/work-tracker/overview')).expect(403);
      expect(
        await db.collection('auditLogs').findOne({
          module: 'work',
          action: 'view',
          outcome: 'denied',
          actorId: new ObjectId(staffId),
        }),
      ).toBeTruthy();
    } finally {
      await db
        .collection('roles')
        .updateOne(
          { _id: role.roleId },
          { $addToSet: { 'permissions.work': 'view' } },
        );
    }
  } finally {
    await db
      .collection('serviceSchedulePeriods')
      .deleteMany({ serviceId: { $in: [serviceId, privateService] } });
    await db
      .collection('serviceScheduleSlots')
      .deleteMany({ scheduleKey: { $regex: /^work-overview-/ } });
    await db.collection('work').deleteMany({
      name: new RegExp(`^work-overview-entry-${createdAt.getTime()}$`),
    });
  }
});

it('paginates approvals, returns scoped counts, and enforces ordered reviewers', async () => {
  const first = await create(admin, 'approvals', {
    ...scope,
    name: 'Enterprise approval queue sample',
    description: 'Reviewer sequence coverage',
    reviewerIds: [staffId, adminId],
    reviewMode: 'sequential',
    priority: 'high',
    dueAt: new Date(Date.now() + 86400000).toISOString(),
    checklist: [{ label: 'Confirm deliverable quality', complete: false }],
  });
  await create(admin, 'approvals', {
    ...otherScope,
    name: 'Hidden approval queue sample',
    description: 'Scope exclusion coverage',
    reviewerIds: [adminId],
  });
  await admin
    .get('/api/approvals?page=1&pageSize=1&search=Enterprise%20approval')
    .expect(200)
    .expect(({ body }) => {
      expect(body.total).toBe(1);
      expect(body.items).toHaveLength(1);
      expect(body.items[0].id).toBe(first.id);
    });
  await staff
    .get('/api/approvals?clientId=' + scope.clientId + '&page=1&pageSize=50')
    .expect(200)
    .expect(({ body }) => {
      expect(
        body.items.some((item) => item.name === 'Hidden approval queue sample'),
      ).toBe(false);
    });
  await staff
    .get('/api/approvals/overview?clientId=' + scope.clientId)
    .expect(200)
    .expect(({ body }) => expect(body.pending).toBeGreaterThanOrEqual(1));
  await write(admin.post('/api/approvals/' + first.id + '/decisions'))
    .send({ decision: 'approve_internal', note: '' })
    .expect(409);
  await write(staff.post('/api/approvals/' + first.id + '/decisions'))
    .send({ decision: 'approve_internal', note: '' })
    .expect(409);
  await write(staff.patch('/api/approvals/' + first.id + '/checklist'))
    .send({ items: [{ index: 0, complete: true }] })
    .expect(200);
  await write(staff.post('/api/approvals/' + first.id + '/decisions'))
    .send({ decision: 'approve_internal', note: '' })
    .expect(200)
    .expect(({ body }) => expect(body.stage).toBe('pending_internal'));
  await write(staff.post('/api/approvals/' + first.id + '/decisions'))
    .send({ decision: 'approve_internal', note: '' })
    .expect(409);
  await write(admin.post('/api/approvals/' + first.id + '/decisions'))
    .send({ decision: 'approve_internal', note: '' })
    .expect(200)
    .expect(({ body }) => expect(body.stage).toBe('approved'));
});

it('searches and paginates document metadata and hides internal notes without permission', async () => {
  const created = await write(admin.post('/api/documents'))
    .attach('file', Buffer.from('formal agreement text'), 'agreement.txt')
    .field(
      'metadata',
      JSON.stringify({
        ...scope,
        name: 'Enterprise agreement for metadata test',
        description: 'Formal agreement record',
        category: 'agreement',
        status: 'approved',
        effectiveDate: '2026-12-01',
        expiryDate: '2026-12-20',
        reviewDate: '2026-12-10',
        internalNotes: 'Restricted note for authorized staff.',
      }),
    )
    .expect(201);
  await admin
    .get(
      '/api/documents?page=1&pageSize=1&search=Enterprise%20agreement%20for%20metadata',
    )
    .expect(200)
    .expect(({ body }) => {
      expect(body.total).toBe(1);
      expect(body.items[0]).toMatchObject({
        status: 'approved',
        expiryDate: '2026-12-20',
      });
    });
  await admin
    .get('/api/documents/overview?clientId=' + scope.clientId)
    .expect(200)
    .expect(({ body }) => {
      expect(body.total).toBeGreaterThanOrEqual(1);
      expect(body.byStatus.approved).toBeGreaterThanOrEqual(1);
    });
  const role = await db
    .collection('users')
    .findOne({ _id: new ObjectId(staffId) }, { projection: { roleId: 1 } });
  const roleRecord = await db.collection('roles').findOne({ _id: role.roleId });
  const permissions = roleRecord.permissions.documents;
  try {
    await db
      .collection('roles')
      .updateOne(
        { _id: role.roleId },
        { $pull: { 'permissions.documents': 'view_internal_notes' } },
      );
    await staff
      .get('/api/documents/' + created.body.id)
      .expect(200)
      .expect(({ body }) => expect(body).not.toHaveProperty('internalNotes'));
  } finally {
    await db
      .collection('roles')
      .updateOne(
        { _id: role.roleId },
        { $set: { 'permissions.documents': permissions } },
      );
  }
});

it('returns real scoped operational analytics and validates the reporting window', async () => {
  const analyticsUrl =
    '/api/reports/analytics?from=2026-12-01&through=2026-12-31&clientId=' +
    scope.clientId +
    '&projectId=' +
    scope.projectId;
  await staff
    .get(analyticsUrl)
    .expect(200)
    .expect(({ body }) => {
      expect(body).toMatchObject({
        period: { from: '2026-12-01', through: '2026-12-31' },
        clients: { total: expect.any(Number) },
        projects: {
          total: expect.any(Number),
          byStatus: expect.objectContaining({ active: expect.any(Number) }),
        },
        tasks: {
          total: expect.any(Number),
          byStatus: expect.objectContaining({ done: expect.any(Number) }),
        },
        serviceDelivery: {
          totals: expect.any(Object),
          rows: expect.any(Array),
        },
        approvals: {
          total: expect.any(Number),
          byStatus: expect.any(Object),
        },
        teamWorkload: expect.any(Array),
      });
    });
  await staff
    .get(
      '/api/reports/analytics?from=2025-01-01&through=2026-12-31&clientId=' +
        scope.clientId,
    )
    .expect(400);
});
