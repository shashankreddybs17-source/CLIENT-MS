import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/db/database.js';
import { runDueJob } from '../src/features/operations/reminders.js';
import { hashPassword } from '../src/security/passwords.js';
import { seedRoles } from '../src/security/permissions.js';
import {
  generateServicePeriod,
  rolloverFor,
  servicePeriod,
  stateTargetForRange,
} from '../src/features/services/scheduling.js';

const clientOrigin = 'http://localhost:5180';
const write = (operation) =>
  operation.set('Origin', clientOrigin).set('X-Portal-Request', '1');
let mongo;
let connection;
let db;
let app;
let admin;
let planner;
let viewer;
let plannerId;
let permitted;
let unassigned;
let hiddenClient;

const deliverables = [
  {
    name: 'Review replies',
    frequency: 'daily',
    target: 3,
    evidenceRequired: true,
    approval: 'internal',
  },
  {
    name: 'Local listings',
    frequency: 'weekly',
    target: 2,
    evidenceRequired: false,
    approval: 'none',
  },
  {
    name: 'Client delivery summary',
    frequency: 'monthly',
    target: 1,
    evidenceRequired: true,
    approval: 'client',
  },
];
const plan = {
  name: 'Local visibility',
  startsOn: '2026-01-01',
  endsOn: '2027-01-01',
  deliverables,
};

async function create(agent, path, body) {
  const response = await write(agent.post('/api/' + path)).send(body);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body;
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  connection = await MongoClient.connect(mongo.getUri());
  db = connection.db('services_integration');
  await initializeDatabase(db);
  const roles = db.collection('roles');
  await roles.updateOne(
    { nameKey: 'admin' },
    { $set: { 'permissions.services': ['view', 'create', 'edit', 'delete'] } },
  );
  await seedRoles(db);
  const adminRole = await roles.findOne({ nameKey: 'admin' });
  expect(adminRole.permissions.services).toEqual(
    expect.arrayContaining([
      'share',
      'create_template',
      'edit_template',
      'archive_template',
      'schedule.view',
      'playbook.edit',
      'pause',
      'history.view',
    ]),
  );
  const makeRole = async (name, actions) =>
    (
      await roles.insertOne({
        name,
        nameKey: name,
        permissions: { services: actions },
      })
    ).insertedId;
  const plannerRole = await makeRole('Planner', [
    'view',
    'create',
    'edit',
    'delete',
    'share',
    'create_template',
  ]);
  const observerRole = await makeRole('Viewer', ['view']);
  app = createApp({ db, config: { clientOrigin, secureCookies: false } });
  const password = randomBytes(24).toString('base64url');
  const passwordHash = await hashPassword(password);

  async function login(name, userType, roleId) {
    const email = name + '@example.test';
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
    return [agent, insertedId.toHexString()];
  }
  [admin] = await login('admin', 'admin', adminRole._id);
  [planner, plannerId] = await login('planner', 'staff', plannerRole);
  const [observer, observerId] = await login('viewer', 'staff', observerRole);
  viewer = observer;
  const { id: clientId } = await create(admin, 'clients', {
    name: 'Assigned client',
  });
  hiddenClient = (await create(admin, 'clients', { name: 'Other client' })).id;
  const { id: projectId } = await create(admin, 'projects', {
    name: 'Assigned project',
    clientId,
  });
  unassigned = {
    clientId,
    projectId: (
      await create(admin, 'projects', {
        name: 'Other project on same client',
        clientId,
      })
    ).id,
  };
  permitted = { clientId, projectId };
  for (const userId of [plannerId, observerId]) {
    await create(admin, 'team/' + userId + '/assignments', permitted);
    await create(admin, 'team/' + userId + '/assignments', { clientId });
  }
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

it('assigns reusable plans as snapshots and saves independent custom deliverable rules', async () => {
  const reusable = await create(planner, 'service-templates', plan);
  const assigned = await create(planner, 'services', {
    ...permitted,
    templateId: reusable.id,
  });
  const custom = await create(planner, 'services', {
    clientId: permitted.clientId,
    ...plan,
    name: 'Client-level custom service',
  });
  expect(assigned).toMatchObject({
    templateId: reusable.id,
    shared: false,
    deliverables,
  });
  expect(custom).toMatchObject({
    templateId: null,
    shared: false,
    projectId: null,
    deliverables,
  });
  await write(planner.put('/api/service-templates/' + reusable.id))
    .send({ name: 'Planner edit' })
    .expect(403);
  await write(admin.put('/api/service-templates/' + reusable.id))
    .send({
      deliverables: [{ ...deliverables[0], target: 22 }],
    })
    .expect(200);
  await write(admin.delete('/api/service-templates/' + reusable.id)).expect(
    204,
  );
  await write(planner.post('/api/services'))
    .send({ ...permitted, templateId: reusable.id })
    .expect(404);
  await planner
    .get('/api/services/' + assigned.id)
    .expect(200)
    .expect(({ body }) =>
      expect(body.deliverables).toMatchObject(deliverables),
    );
  await write(planner.patch('/api/services/' + custom.id))
    .send({
      description: 'Internal notes',
      reason: 'Clarified scope',
      effectiveAt: new Date().toISOString(),
    })
    .expect(200)
    .expect(({ body }) =>
      expect(body.deliverables).toMatchObject(deliverables),
    );
  await write(planner.post('/api/services/' + custom.id + '/sharing'))
    .send({ shared: true })
    .expect(200)
    .expect(({ body }) => expect(body.shared).toBe(true));
  await write(planner.post('/api/services/' + custom.id + '/sharing'))
    .send({ shared: false })
    .expect(200)
    .expect(({ body }) => expect(body.shared).toBe(false));
  const loggedActions = await db
    .collection('auditLogs')
    .find({ module: 'services', recordId: new ObjectId(custom.id) })
    .map(({ action }) => action)
    .toArray();
  expect(loggedActions).toEqual(
    expect.arrayContaining(['create', 'edit', 'share', 'unshare']),
  );
});

it('returns full-scope service portfolio totals and persists scoped assignment details', async () => {
  const reusable = await create(planner, 'service-templates', {
    ...plan,
    name: 'Portfolio count plan',
  });
  const assigned = await create(planner, 'services', {
    ...permitted,
    templateId: reusable.id,
    ownerId: plannerId,
    deliveryTeamIds: [plannerId],
    priority: 'high',
    renewalAt: '2027-01-01',
    renewalType: 'Annual renewal',
    noticePeriodDays: 30,
    autoRenewal: true,
    notes: 'Renewal discussion required.',
  });
  await create(admin, 'risks', {
    scopeType: 'service',
    scopeId: assigned.id,
    title: 'Renewal dependency',
    severity: 'high',
  });
  expect(assigned).toMatchObject({
    ownerId: plannerId,
    deliveryTeamIds: [plannerId],
    priority: 'high',
    renewalAt: '2027-01-01',
    renewalType: 'Annual renewal',
    noticePeriodDays: 30,
    autoRenewal: true,
    notes: 'Renewal discussion required.',
  });
  await create(admin, 'services', {
    clientId: hiddenClient,
    ...plan,
    name: 'Out of scope portfolio plan',
  });
  const scoped = await write(planner.get('/api/services/portfolio')).expect(
    200,
  );
  expect(scoped.body).toMatchObject({
    servicePlans: expect.any(Number),
    activeAssignments: 3,
    clientsReceiving: 1,
    paused: 0,
  });
  expect(scoped.body.atRisk).toBeNull();
  const activity = await planner
    .get('/api/services/' + assigned.id + '/activity')
    .expect(200);
  expect(activity.body.some((item) => item.action === 'create')).toBe(true);
  const all = await write(admin.get('/api/services/portfolio')).expect(200);
  expect(all.body.activeAssignments).toBeGreaterThan(
    scoped.body.activeAssignments,
  );
  expect(all.body.atRisk).toBeGreaterThanOrEqual(1);
});

it('stores complete reusable service metadata and prevents duplicate plan names or codes', async () => {
  const fields = {
    ...plan,
    name: 'Organic Growth Plan',
    code: 'SEO-CORE-01',
    category: 'SEO',
    scope: 'Technical, on-page and local search delivery.',
    exclusions: 'Paid media management.',
    defaultDurationDays: 90,
    milestones: ['Audit complete', 'Optimization shipped'],
  };
  const created = await create(admin, 'service-templates', fields);
  expect(created).toMatchObject(fields);
  await write(admin.post('/api/service-templates'))
    .send({ ...fields, name: 'organic growth plan', code: 'SEO-CORE-02' })
    .expect(409)
    .expect(({ body }) => expect(body.code).toBe('DUPLICATE_SERVICE_PLAN'));
  await write(admin.post('/api/service-templates'))
    .send({ ...fields, name: 'Local Search', code: 'seo-core-01' })
    .expect(409)
    .expect(({ body }) => expect(body.code).toBe('DUPLICATE_SERVICE_PLAN'));
});

it('returns and audits 403 for missing service permissions and unassigned client or project scope', async () => {
  const mine = await create(planner, 'services', { ...permitted, ...plan });
  const inaccessible = await create(admin, 'services', {
    ...unassigned,
    ...plan,
    name: 'Inaccessible project plan',
  });
  const other = await create(admin, 'services', {
    clientId: hiddenClient,
    ...plan,
    name: 'Inaccessible client plan',
  });
  const { body: visible } = await planner.get('/api/services').expect(200);
  expect(visible.items.map(({ id }) => id)).toContain(mine.id);
  expect(visible.items.map(({ id }) => id)).not.toContain(inaccessible.id);
  expect(visible.items.map(({ id }) => id)).not.toContain(other.id);
  await planner
    .get('/api/services?projectId=' + permitted.projectId)
    .expect(200);
  await planner
    .get('/api/services?projectId=' + unassigned.projectId)
    .expect(403);
  await planner.get('/api/services?clientId=' + hiddenClient).expect(403);
  await planner.get('/api/services/' + inaccessible.id).expect(403);
  await write(planner.patch('/api/services/' + inaccessible.id))
    .send({ name: 'Changed' })
    .expect(403);
  await write(planner.delete('/api/services/' + inaccessible.id)).expect(403);
  await write(planner.post('/api/services/' + inaccessible.id + '/sharing'))
    .send({ shared: true })
    .expect(403);
  await write(planner.post('/api/services'))
    .send({ clientId: hiddenClient, ...plan })
    .expect(403);
  await write(planner.post('/api/services'))
    .send({ ...unassigned, ...plan })
    .expect(403);
  await viewer.get('/api/services/' + mine.id).expect(200);
  await write(viewer.post('/api/services'))
    .send({ ...permitted, ...plan })
    .expect(403);
  await write(viewer.patch('/api/services/' + mine.id))
    .send({ name: 'Changed' })
    .expect(403);
  await write(viewer.post('/api/services/' + mine.id + '/sharing'))
    .send({ shared: true })
    .expect(403);
  await write(viewer.delete('/api/services/' + mine.id)).expect(403);
  await write(viewer.post('/api/service-templates')).send(plan).expect(403);
  const entries = await db
    .collection('auditLogs')
    .find({
      actorId: new ObjectId(plannerId),
      module: 'services',
      recordId: new ObjectId(inaccessible.id),
      outcome: 'denied',
    })
    .toArray();
  expect(entries.map(({ action }) => action)).toEqual(
    expect.arrayContaining(['view', 'edit', 'delete', 'share']),
  );
  expect(
    await db.collection('auditLogs').findOne({
      module: 'services',
      action: 'create_template',
      outcome: 'denied',
    }),
  ).toBeTruthy();
});

it('validates dates, duplicate deliverables, targets and client visibility server-side', async () => {
  const bad = [
    { ...plan, endsOn: '2025-01-01' },
    {
      ...plan,
      deliverables: [
        deliverables[0],
        { ...deliverables[0], name: 'review replies' },
      ],
    },
    { ...plan, deliverables: [{ ...deliverables[0], target: -1 }] },
    { ...plan, deliverables: [{ ...deliverables[0], approval: 'auto' }] },
    { ...plan, deliverables: [] },
    { ...plan, shared: true },
  ];
  for (const invalid of bad)
    await write(planner.post('/api/services'))
      .send({ ...permitted, ...invalid })
      .expect(400);
  const legacy = await create(planner, 'services', {
    ...permitted,
    name: 'Legacy one-target input',
    frequency: 'weekly',
    target: 5,
    evidenceRequired: true,
  });
  expect(legacy.deliverables).toMatchObject([
    {
      name: legacy.name,
      frequency: 'weekly',
      target: 5,
      evidenceRequired: true,
      approval: 'none',
      rollover: 'lapse',
    },
  ]);
  expect(legacy.deliverables[0].deliverableId).toMatch(/^[a-f0-9]{24}$/i);
  await write(planner.patch('/api/services/' + legacy.id))
    .send({ projectId: unassigned.projectId })
    .expect(400);
  await write(planner.post('/api/services/' + legacy.id + '/sharing'))
    .send({ shared: 'true' })
    .expect(400);
  await write(planner.delete('/api/services/' + legacy.id)).expect(204);
  const archived = await db
    .collection('services')
    .findOne({ _id: new ObjectId(legacy.id) });
  expect(archived).toMatchObject({ status: 'ended' });
  expect(archived.archivedAt).toBeInstanceOf(Date);
  await planner.get('/api/services/' + legacy.id).expect(403);
});

it('generates scheduled slots and linked checklist tasks idempotently, then records immutable versions', async () => {
  const service = await create(admin, 'services', {
    ...permitted,
    name: 'Scheduled service',
    deliverables: [
      {
        name: 'Weekly content',
        frequency: 'weekly',
        target: 3,
        evidenceRequired: false,
        approval: 'none',
        rollover: 'lapse',
      },
    ],
    playbook: {
      checklist: ['Review brief', 'Attach evidence'],
      acceptedEvidenceTypes: ['link', 'file'],
      approval: 'internal',
    },
  });
  const deliverableId = service.deliverables[0].deliverableId;
  const period = servicePeriod(new Date(), 'weekly');
  await Promise.all(
    Array.from({ length: 5 }, () =>
      generateServicePeriod(db, {
        serviceId: service.id,
        deliverableId,
        periodKey: period.periodKey,
        generatedAhead: false,
      }),
    ),
  );
  const slots = await db
    .collection('serviceScheduleSlots')
    .find({
      serviceId: new ObjectId(service.id),
      periodKey: period.periodKey,
      archivedAt: null,
    })
    .toArray();
  const periodRecord = await db.collection('serviceSchedulePeriods').findOne({
    serviceId: new ObjectId(service.id),
    periodKey: period.periodKey,
  });
  const tasks = await db
    .collection('tasks')
    .find({
      serviceId: new ObjectId(service.id),
      servicePeriodKey: period.periodKey,
      archivedAt: null,
    })
    .toArray();
  expect(slots).toHaveLength(Math.ceil(periodRecord.target));
  expect(tasks).toHaveLength(Math.ceil(periodRecord.target));
  expect(tasks[0].checklist).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: 'Review brief', required: true }),
    ]),
  );
  const firstSlot = slots[0];
  const work = await write(admin.post('/api/work'))
    .send({
      ...permitted,
      name: 'Completed scheduled delivery',
      serviceId: service.id,
      serviceDeliverableId: deliverableId,
      taskId: tasks[0]._id.toHexString(),
      serviceScheduleSlotId: firstSlot._id.toHexString(),
      category: 'blog',
      performedAt: new Date().toISOString(),
      units: 1,
    })
    .expect(201)
    .expect(({ body }) =>
      expect(body).toMatchObject({
        serviceId: service.id,
        serviceDeliverableId: deliverableId,
        servicePeriodKey: period.periodKey,
        servicePlaybook: {
          approval: 'internal',
          checklist: ['Review brief', 'Attach evidence'],
        },
      }),
    );
  await write(admin.post('/api/work/' + work.body.id + '/submit'))
    .send({})
    .expect(201);
  const approval = await db
    .collection('approvals')
    .findOne({ workId: new ObjectId(work.body.id) });
  await write(admin.post('/api/approvals/' + approval._id + '/decisions'))
    .send({ decision: 'approve_internal' })
    .expect(200);
  await db
    .collection('serviceScheduleSlots')
    .findOne({ _id: firstSlot._id })
    .then((slot) => expect(slot.status).toBe('completed'));
  await write(admin.patch('/api/tasks/' + tasks[0]._id))
    .send({ status: 'done' })
    .expect(409)
    .expect(({ body }) =>
      expect(body.code).toBe('SERVICE_CHECKLIST_INCOMPLETE'),
    );
  for (const item of tasks[0].checklist)
    await write(
      admin.patch('/api/tasks/' + tasks[0]._id + '/checklist/' + item._id),
    )
      .send({ done: true })
      .expect(200);
  await write(admin.patch('/api/tasks/' + tasks[0]._id))
    .send({ status: 'done' })
    .expect(200);
  const initialCount = await db
    .collection('serviceVersions')
    .countDocuments({ serviceId: new ObjectId(service.id) });
  await write(admin.patch('/api/services/' + service.id))
    .send({
      deliverables: [{ ...service.deliverables[0], target: 8 }],
      reason: 'Increase delivery target',
      effectiveAt: new Date().toISOString(),
    })
    .expect(200);
  const versions = await db
    .collection('serviceVersions')
    .find({ serviceId: new ObjectId(service.id) })
    .sort({ version: 1 })
    .toArray();
  expect(versions).toHaveLength(initialCount + 1);
  expect(versions[1]).toMatchObject({
    reason: 'Increase delivery target',
    before: expect.any(Object),
    after: expect.any(Object),
  });
  await admin
    .get('/api/services/' + service.id + '/history')
    .expect(200)
    .expect(({ body }) => expect(body).toHaveLength(initialCount + 1));
  const nextPeriod = servicePeriod(period.end, 'weekly');
  const jobId = `service-schedule/${service.id}/${deliverableId}/${nextPeriod.periodKey}`;
  await db.collection('scheduledJobs').updateOne(
    { _id: jobId },
    {
      $setOnInsert: {
        type: 'service-period',
        payload: {
          serviceId: service.id,
          deliverableId,
          periodKey: nextPeriod.periodKey,
          generatedAhead: true,
        },
        runAt: new Date(),
        status: 'pending',
        attempts: 0,
        maxAttempts: 3,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    },
    { upsert: true },
  );
  const results = await Promise.all([
    runDueJob(db, 'service-test-worker-a'),
    runDueJob(db, 'service-test-worker-b'),
  ]);
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(
    await db.collection('serviceScheduleSlots').countDocuments({
      serviceId: new ObjectId(service.id),
      periodKey: nextPeriod.periodKey,
      archivedAt: null,
    }),
  ).toBe(8);
});

it('requires reasons for assignment edits and audits missing schedule, pause and history scope', async () => {
  const service = await create(admin, 'services', {
    ...unassigned,
    ...plan,
    name: 'Scoped schedule service',
  });
  const mine = await create(admin, 'services', {
    ...permitted,
    ...plan,
    name: 'Reason required service',
  });
  await write(admin.patch('/api/services/' + mine.id))
    .send({ name: 'No reason' })
    .expect(400);
  const plannerUser = await db.collection('users').findOne({ name: 'planner' });
  await db.collection('roles').updateOne(
    { _id: plannerUser.roleId },
    {
      $set: {
        'permissions.services': [
          'view',
          'edit',
          'schedule.view',
          'history.view',
          'pause',
        ],
        'permissions.work': ['view'],
      },
    },
  );
  await write(planner.patch('/api/services/' + mine.id))
    .send({ name: 'No edit permission' })
    .expect(400);
  await write(planner.patch('/api/services/' + mine.id))
    .send({
      playbook: {
        checklist: ['Changed item'],
        acceptedEvidenceTypes: ['text'],
        approval: 'internal',
      },
      reason: 'Update checklist',
      effectiveAt: new Date().toISOString(),
    })
    .expect(403);
  await planner.get('/api/services/' + service.id + '/schedule').expect(403);
  await planner.get('/api/services/' + service.id + '/history').expect(403);
  await planner
    .get('/api/work/schedule-slots?projectId=' + unassigned.projectId)
    .expect(403);
  await viewer.get('/api/services/' + service.id + '/schedule').expect(403);
  await viewer.get('/api/services/' + mine.id + '/history').expect(403);
  await write(planner.post('/api/services/' + service.id + '/pause'))
    .send({
      from: '2026-12-02',
      through: null,
      reason: 'Pause',
      effectiveAt: new Date().toISOString(),
    })
    .expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'services',
      recordId: new ObjectId(service.id),
      outcome: 'denied',
      action: 'schedule.view',
    }),
  ).toBeTruthy();
});

it('prorates target by each effective version date and excludes paused days', () => {
  const deliverableId = new ObjectId();
  const state = (target, pauses = []) => ({
    deliverables: [{ deliverableId, frequency: 'monthly', target }],
    status: 'active',
    pauses,
  });
  const service = state(8);
  const versions = [
    { effectiveAt: new Date('2026-01-01T00:00:00Z'), after: state(8) },
    { effectiveAt: new Date('2026-01-11T00:00:00Z'), after: state(20) },
    { effectiveAt: new Date('2026-01-21T00:00:00Z'), after: state(10) },
  ];
  const range = {
    start: new Date('2026-01-01T00:00:00Z'),
    end: new Date('2026-02-01T00:00:00Z'),
  };
  expect(
    stateTargetForRange(service, versions, deliverableId, range).target,
  ).toBe(12.58);
  const paused = [
    {
      effectiveAt: new Date('2026-01-01T00:00:00Z'),
      after: state(8, [{ from: '2026-01-11', through: '2026-01-15' }]),
    },
  ];
  expect(
    stateTargetForRange(service, paused, deliverableId, range).target,
  ).toBe(6.71);
});

it('carries forward only missed targets when the deliverable rollover mode is enabled', async () => {
  const serviceId = new ObjectId();
  const deliverableId = new ObjectId();
  const priorPeriod = servicePeriod(new Date('2026-01-05T00:00:00Z'), 'weekly');
  const currentPeriod = servicePeriod(
    new Date('2026-01-12T00:00:00Z'),
    'weekly',
  );
  await db.collection('serviceSchedulePeriods').insertOne({
    serviceId,
    deliverableId,
    periodKey: priorPeriod.periodKey,
    periodStart: priorPeriod.start,
    periodEnd: priorPeriod.end,
    target: 5,
    makeupTarget: 2,
    archivedAt: null,
  });
  await db.collection('work').insertOne({
    serviceId,
    serviceDeliverableId: deliverableId,
    servicePeriodKey: priorPeriod.periodKey,
    units: 3,
    archivedAt: null,
  });
  expect(
    await rolloverFor(
      db,
      { _id: serviceId },
      { deliverableId, rollover: 'carry_over' },
      currentPeriod,
    ),
  ).toBe(4);
  expect(
    await rolloverFor(
      db,
      { _id: serviceId },
      { deliverableId, rollover: 'lapse' },
      currentPeriod,
    ),
  ).toBe(0);
});

it('pauses generation for the paused range and keeps template changes opt-in for assigned services', async () => {
  const template = await create(admin, 'service-templates', {
    name: 'Reusable Opt-in Plan',
    deliverables: [
      {
        name: 'Content package',
        frequency: 'daily',
        target: 2,
        evidenceRequired: false,
        approval: 'none',
      },
    ],
  });
  await viewer
    .get('/api/service-templates/' + template.id + '/assignment-preview')
    .expect(403);
  await write(
    viewer.post(
      '/api/service-templates/' + template.id + '/update-assignments',
    ),
  )
    .send({
      confirm: true,
      reason: 'Attempt',
      effectiveAt: new Date().toISOString(),
    })
    .expect(403);
  const assignment = await create(admin, 'services', {
    ...permitted,
    templateId: template.id,
  });
  const changedTemplate = await write(
    admin.put('/api/service-templates/' + template.id),
  )
    .send({
      deliverables: [{ ...template.deliverables[0], target: 7 }],
    })
    .expect(200);
  expect(changedTemplate.body.deliverables[0].target).toBe(7);
  await admin
    .get('/api/services/' + assignment.id)
    .expect(200)
    .expect(({ body }) => expect(body.deliverables[0].target).toBe(2));
  const preview = await admin
    .get('/api/service-templates/' + template.id + '/assignment-preview')
    .expect(200);
  expect(preview.body.map(({ id }) => id)).toContain(assignment.id);
  await write(
    admin.post('/api/service-templates/' + template.id + '/update-assignments'),
  )
    .send({
      confirm: true,
      reason: 'Align with updated package',
      effectiveAt: new Date().toISOString(),
    })
    .expect(200);
  await admin
    .get('/api/services/' + assignment.id)
    .expect(200)
    .expect(({ body }) => expect(body.deliverables[0].target).toBe(7));

  const today = new Date().toISOString().slice(0, 10);
  const daily = await create(admin, 'services', {
    ...permitted,
    name: 'Pause check',
    deliverables: [
      {
        name: 'Daily review',
        frequency: 'daily',
        target: 2,
        evidenceRequired: false,
        approval: 'none',
      },
    ],
  });
  await write(admin.post('/api/services/' + daily.id + '/pause'))
    .send({
      from: today,
      through: today,
      reason: 'Client unavailable',
      effectiveAt: new Date().toISOString(),
    })
    .expect(200);
  const pausedPeriod = servicePeriod(new Date(), 'daily');
  const record = await db.collection('serviceSchedulePeriods').findOne({
    serviceId: new ObjectId(daily.id),
    periodKey: pausedPeriod.periodKey,
  });
  expect(record.target).toBe(0);
  expect(
    await db.collection('serviceScheduleSlots').countDocuments({
      serviceId: new ObjectId(daily.id),
      dueAt: { $gte: pausedPeriod.start, $lt: pausedPeriod.end },
      archivedAt: null,
    }),
  ).toBe(0);
  const ending = await create(admin, 'services', {
    ...permitted,
    name: 'End generation check',
    deliverables: [
      {
        name: 'Monthly report',
        frequency: 'monthly',
        target: 2,
        evidenceRequired: false,
        approval: 'none',
      },
    ],
  });
  const endingNext = servicePeriod(
    new Date(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 5),
    'monthly',
  );
  await write(admin.post('/api/services/' + ending.id + '/end'))
    .send({ reason: 'Contract ended', effectiveAt: new Date().toISOString() })
    .expect(200);
  await generateServicePeriod(db, {
    serviceId: ending.id,
    deliverableId: ending.deliverables[0].deliverableId,
    periodKey: endingNext.periodKey,
    generatedAhead: true,
  });
  expect(
    await db.collection('serviceScheduleSlots').countDocuments({
      serviceId: new ObjectId(ending.id),
      periodKey: endingNext.periodKey,
      archivedAt: null,
    }),
  ).toBe(0);
});

it('paginates and searches the reusable service plan catalog', async () => {
  const now = new Date();
  const entries = Array.from({ length: 55 }, (_, index) => ({
    _id: new ObjectId(),
    name: `catalog-pagination-${String(index).padStart(2, '0')}`,
    description: '',
    category: 'General',
    scope: '',
    exclusions: '',
    deliverables: [
      {
        name: 'Monthly report',
        frequency: 'monthly',
        target: 1,
        evidenceRequired: false,
        approval: 'none',
        rollover: 'lapse',
      },
    ],
    playbook: { checklist: [], acceptedEvidenceTypes: [], approval: 'none' },
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  }));
  await db.collection('serviceTemplates').insertMany(entries);
  try {
    const first = await admin.get(
      '/api/service-templates?page=1&pageSize=20&search=catalog-pagination-',
    );
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.total).toBe(55);
    expect(first.body.items).toHaveLength(20);
    const last = await admin
      .get(
        '/api/service-templates?page=3&pageSize=20&search=catalog-pagination-',
      )
      .expect(200);
    expect(last.body.items).toHaveLength(15);
    const legacy = await admin
      .get('/api/service-templates?search=catalog-pagination-')
      .expect(200);
    expect(legacy.body).toHaveLength(55);
  } finally {
    await db
      .collection('serviceTemplates')
      .deleteMany({ name: /^catalog-pagination-/ });
  }
});
