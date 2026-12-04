import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/db/database.js';
import {
  deliverClientGoalSnapshot,
  enqueueClientGoalSnapshots,
} from '../src/features/clients/success.js';
import { enqueueClientContractReminders } from '../src/features/clients/contracts.js';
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
let offboardingEditor;
let offboardingEditorId;
let goalsEditor;
let goalsEditorId;
let goalsViewer;
let goalsViewerId;
let contractEditor;
let contractEditorId;
let contractViewer;
let contractViewerId;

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
  [offboardingEditor, offboardingEditorId] = await account(
    'Offboarding Editor',
    {
      clients: ['view', 'offboarding.view', 'offboarding.edit'],
      services: ['view'],
      projects: ['view'],
      tasks: ['view'],
      documents: ['view'],
      approvals: ['view'],
      requests: ['view'],
    },
  );
  [goalsEditor, goalsEditorId] = await account('Goals Editor', {
    clients: ['view', 'goals.view', 'goals.edit'],
    services: ['view'],
    projects: ['view'],
    workTracker: ['view'],
  });
  [goalsViewer, goalsViewerId] = await account('Goals Viewer', {
    clients: ['view', 'goals.view'],
    services: ['view'],
    projects: ['view'],
  });
  [contractEditor, contractEditorId] = await account('Contract Editor', {
    clients: ['view', 'contracts.view', 'contracts.edit'],
    services: ['view'],
    projects: ['view'],
    tasks: ['view'],
    documents: ['view'],
  });
  [contractViewer, contractViewerId] = await account('Contract Viewer', {
    clients: ['view', 'contracts.view'],
  });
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

it('keeps client creation drafts private to their creator and protects notes', async () => {
  const draft = await write(editor.post('/api/clients/drafts'))
    .send({
      data: {
        name: 'Private draft',
        contacts: [{ name: 'Contact' }],
      },
      setup: {
        serviceTemplateIds: [],
        onboardingTemplateId: null,
        projectTemplateId: null,
        projectName: '',
        projectStartDate: null,
      },
    })
    .expect(201);
  expect(draft.body.id).toBeTruthy();
  const editorDrafts = (await editor.get('/api/clients/drafts').expect(200))
    .body;
  expect(editorDrafts).toHaveLength(1);
  expect(editorDrafts[0].setup.projectName).toBe('');
  expect(
    (await admin.get('/api/clients/drafts').expect(200)).body,
  ).toHaveLength(0);
  await write(editor.post('/api/clients/drafts'))
    .send({ data: { name: 'Private notes draft', internalNotes: 'private' } })
    .expect(403);
  await write(editor.post('/api/clients/drafts'))
    .send({
      data: {
        name: 'Contact notes draft',
        contacts: [{ name: 'Contact', notes: 'private' }],
      },
    })
    .expect(403);
  await write(editor.delete('/api/clients/drafts/' + draft.body.id)).expect(
    204,
  );
  await write(editor.delete('/api/clients/drafts/' + draft.body.id)).expect(
    404,
  );
});

it('aggregates client overview metrics within scope and omits unpermitted modules', async () => {
  const assigned = await create(admin, 'clients', {
    name: 'Overview assigned',
  });
  const hidden = await create(admin, 'clients', { name: 'Overview hidden' });
  await assign(viewerId, assigned.id);
  const result = await viewer
    .get(clientPath(assigned.id) + '/overview')
    .expect(200);
  expect(result.body.metrics).toMatchObject({ services: 0, projects: 0 });
  expect(result.body.metrics).not.toHaveProperty('tasks');
  expect(result.body.metrics).not.toHaveProperty('approvals');
  await viewer.get(clientPath(hidden.id) + '/overview').expect(403);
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

it('logs communications only with permission and exposes details through shared activity scope', async () => {
  const client = await create(admin, 'clients', {
    name: 'Communication client',
    contacts: [{ name: 'Taylor Contact', email: 'taylor@example.test' }],
  });
  const hidden = await create(admin, 'clients', {
    name: 'Hidden communication client',
  });
  await assign(viewerId, client.id);
  await write(viewer.post(clientPath(client.id) + '/communications'))
    .send({
      channel: 'email',
      direction: 'outbound',
      summary: 'Sent the project update.',
    })
    .expect(403);
  await db
    .collection('roles')
    .updateOne(
      { nameKey: 'Viewer' },
      { $addToSet: { 'permissions.clients': 'communications.log' } },
    );
  await viewer
    .post(clientPath(hidden.id) + '/communications')
    .set('Origin', clientOrigin)
    .set('X-Portal-Request', '1')
    .send({
      channel: 'call',
      direction: 'inbound',
      summary: 'Out of scope contact.',
    })
    .expect(403);
  const saved = await write(
    viewer.post(clientPath(client.id) + '/communications'),
  )
    .send({
      channel: 'email',
      direction: 'outbound',
      contactName: 'Taylor Contact',
      summary: 'Sent the project update.',
      followUpAt: '2026-12-10',
    })
    .expect(201);
  expect(saved.body.shared).toBe(false);
  expect(saved.body.visibility).toBe('internal');
  const staffActivity = await viewer
    .get(clientPath(client.id) + '/activity')
    .expect(200);
  expect(
    staffActivity.body.items.some(
      (item) => item.action === 'communication_log',
    ),
  ).toBe(false);
  const adminActivity = await admin
    .get(clientPath(client.id) + '/activity')
    .expect(200);
  const item = adminActivity.body.items.find(
    (entry) => entry.action === 'communication_log',
  );
  expect(item.communication.summary).toBe('Sent the project update.');
  expect(item.communication.followUpAt).toBe('2026-12-10');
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

it('returns scoped portfolio totals and creates an immutable-format client reference', async () => {
  const beforeAdmin = (await admin.get('/api/clients/portfolio').expect(200))
    .body;
  const beforeViewer = (await viewer.get('/api/clients/portfolio').expect(200))
    .body;
  const activeClient = await create(admin, 'clients', {
    name: 'Portfolio active',
    status: 'active',
  });
  const pausedClient = await create(admin, 'clients', {
    name: 'Portfolio paused',
    status: 'paused',
  });
  expect(activeClient.clientRef).toMatch(/^CL-[A-F0-9]{24}$/);
  expect(pausedClient.clientRef).toMatch(/^CL-[A-F0-9]{24}$/);
  expect(activeClient.clientRef).not.toBe(pausedClient.clientRef);
  await assign(viewerId, activeClient.id);
  await db
    .collection('clients')
    .updateOne(
      { _id: new ObjectId(activeClient.id) },
      { $set: { accountOwnerId: new ObjectId(viewerId) } },
    );

  const afterAdmin = (await admin.get('/api/clients/portfolio').expect(200))
    .body;
  const afterViewer = (await viewer.get('/api/clients/portfolio').expect(200))
    .body;
  expect(afterAdmin).toMatchObject({
    total: beforeAdmin.total + 2,
    active: beforeAdmin.active + 1,
    paused: beforeAdmin.paused + 1,
    unassigned: beforeAdmin.unassigned + 1,
    archived: beforeAdmin.archived,
    scope: 'all',
  });
  expect(afterViewer).toMatchObject({
    total: beforeViewer.total + 1,
    active: beforeViewer.active + 1,
    myClients: beforeViewer.myClients + 1,
    archived: beforeViewer.archived,
    scope: 'assigned',
    atRisk: null,
    requiringAttention: null,
  });
});

it('returns validated portfolio analytics limited to assigned client records', async () => {
  const beforeStaff = (
    await viewer
      .get('/api/clients/analytics')
      .query({ range: '6m' })
      .expect(200)
  ).body;
  const beforePaused = (
    await admin
      .get('/api/clients/analytics')
      .query({ range: '3m', status: 'paused' })
      .expect(200)
  ).body.counts.total;
  const assigned = await create(admin, 'clients', {
    name: 'Analytics assigned client',
    status: 'active',
  });
  const outside = await create(admin, 'clients', {
    name: 'Analytics outside client',
    status: 'paused',
  });
  await assign(viewerId, assigned.id);

  const staffResult = await viewer
    .get('/api/clients/analytics')
    .query({ range: '6m' })
    .expect(200);
  expect(staffResult.body).toMatchObject({
    range: '6m',
    scope: 'assigned',
    counts: {
      total: beforeStaff.counts.total + 1,
      active: beforeStaff.counts.active + 1,
      atRisk: null,
      upcomingRenewals: null,
    },
    healthDistribution: null,
  });
  expect(staffResult.body.healthTrend).toBeNull();
  expect(staffResult.body.atRiskClients).toBeNull();
  expect(staffResult.body.upcomingRenewals).toBeNull();
  expect(JSON.stringify(staffResult.body)).not.toContain(outside.name);

  const adminResult = await admin
    .get('/api/clients/analytics')
    .query({ range: '3m', status: 'paused' })
    .expect(200);
  expect(adminResult.body).toMatchObject({
    range: '3m',
    scope: 'all',
    counts: { total: beforePaused + 1 },
  });
  expect(adminResult.body.healthDistribution.total).toBe(beforePaused + 1);
  expect(adminResult.body.healthTrend).toBeNull();

  await viewer
    .get('/api/clients/analytics')
    .query({ range: '24m' })
    .expect(400);
  await viewer
    .get('/api/clients/analytics')
    .query({ unsupported: 'true' })
    .expect(400);
});

it('returns the next logged follow-up only to users permitted to view communications', async () => {
  const client = await create(admin, 'clients', {
    name: 'Directory follow-up visibility',
    status: 'active',
  });
  await assign(viewerId, client.id);
  const followUpAt = new Date(Date.now() + 2 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  await write(admin.post(clientPath(client.id) + '/communications'))
    .send({
      channel: 'email',
      direction: 'outbound',
      summary: 'Send the requested update.',
      followUpAt,
    })
    .expect(201);
  await admin
    .get('/api/clients/directory?search=Directory%20follow-up%20visibility')
    .expect(200)
    .expect(({ body }) =>
      expect(body.items[0].nextFollowUpAt).toBe(followUpAt),
    );
  await viewer
    .get('/api/clients/directory?search=Directory%20follow-up%20visibility')
    .expect(200)
    .expect(({ body }) =>
      expect(body.items[0]).not.toHaveProperty('nextFollowUpAt'),
    );
});

it('counts upcoming client renewals only within visible client scope', async () => {
  const assigned = await create(admin, 'clients', {
    name: 'Renewal in authorized scope',
    status: 'active',
  });
  const outside = await create(admin, 'clients', {
    name: 'Renewal outside authorized scope',
    status: 'active',
  });
  await assign(contractViewerId, assigned.id);
  const adminBefore = (await admin.get('/api/clients/portfolio').expect(200))
    .body.upcomingRenewals;
  const viewerBefore = (
    await contractViewer.get('/api/clients/portfolio').expect(200)
  ).body.upcomingRenewals;
  const renewalDate = new Date(Date.now() + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const contract = (clientId, title) => ({
    _id: new ObjectId(),
    clientId: new ObjectId(clientId),
    title,
    agreementStatus: 'active',
    renewalDate,
    archivedAt: null,
  });
  const testContracts = [
    contract(assigned.id, 'Authorized renewal'),
    contract(outside.id, 'Unassigned renewal'),
  ];
  await db.collection('clientContracts').insertMany(testContracts);

  await admin
    .get('/api/clients/portfolio')
    .expect(200)
    .expect(({ body }) => expect(body.upcomingRenewals).toBe(adminBefore + 2));
  await contractViewer
    .get('/api/clients/portfolio')
    .expect(200)
    .expect(({ body }) => expect(body.upcomingRenewals).toBe(viewerBefore + 1));
  await contractViewer
    .get('/api/clients/directory?renewalDue=true')
    .expect(200)
    .expect(({ body }) => {
      expect(body.items.map((item) => item.id)).toContain(assigned.id);
      expect(body.items.map((item) => item.id)).not.toContain(outside.id);
    });
  await viewer.get('/api/clients/directory?renewalDue=true').expect(403);
  await viewer
    .get('/api/clients/portfolio')
    .expect(200)
    .expect(({ body }) => expect(body.upcomingRenewals).toBeNull());
  await db.collection('clientContracts').deleteMany({
    _id: { $in: testContracts.map(({ _id }) => _id) },
  });
});

it('stores a validated company logo URL and rejects an inverted health score range', async () => {
  const client = await create(admin, 'clients', {
    name: 'Logo Profile',
    logoUrl: 'https://assets.example.test/logo.svg',
  });
  expect(client.logoUrl).toBe('https://assets.example.test/logo.svg');
  await write(admin.post('/api/clients'))
    .send({ name: 'Unsafe logo', logoUrl: 'javascript:alert(1)' })
    .expect(400);
  await admin
    .get('/api/clients/directory?healthMin=80&healthMax=20')
    .expect(400);
});

it("keeps service filter options inside the staff member's assigned client scope", async () => {
  const client = await create(admin, 'clients', {
    name: 'Service filter assigned',
  });
  const hiddenClient = await create(admin, 'clients', {
    name: 'Service filter hidden',
  });
  const service = await create(admin, 'services', {
    clientId: hiddenClient.id,
    name: 'Confidential service option',
    frequency: 'weekly',
    target: 1,
  });
  await assign(viewerId, client.id);
  await viewer
    .get('/api/clients/directory')
    .expect(200)
    .expect(({ body }) => {
      expect(body.serviceOptions).toEqual([]);
      expect(body.items.map(({ id }) => id)).toContain(client.id);
    });
  await viewer
    .get('/api/clients/directory')
    .query({ serviceId: service.id })
    .expect(200)
    .expect(({ body }) => expect(body.items).toEqual([]));
});

it('previews lifecycle impact and records reasoned, permission-checked status history', async () => {
  const client = await create(admin, 'clients', {
    name: 'Lifecycle preview client',
  });
  const outOfScope = await create(admin, 'clients', {
    name: 'Lifecycle out of scope',
  });
  await assign(editorId, client.id);
  await assign(viewerId, client.id);
  await db
    .collection('roles')
    .updateOne(
      { nameKey: 'Editor' },
      { $addToSet: { 'permissions.clients': 'lifecycle.view' } },
    );
  await editor
    .get(clientPath(outOfScope.id) + '/lifecycle-preview?status=paused')
    .expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(editorId),
      recordId: new ObjectId(outOfScope.id),
      action: 'lifecycle.view',
      outcome: 'denied',
    }),
  ).toBeTruthy();
  await admin
    .get(clientPath(client.id) + '/lifecycle-preview?status=paused')
    .expect(200)
    .expect(({ body }) => {
      expect(body).toMatchObject({
        currentStatus: 'active',
        proposedStatus: 'paused',
        changesStatus: true,
        automaticLinkedRecordChanges: false,
      });
      expect(body.linkedRecords).toHaveProperty('openTasks');
    });
  await write(editor.patch(clientPath(client.id)))
    .send({
      status: 'paused',
      lifecycleReason: 'The client requested a temporary pause.',
    })
    .expect(403);
  await write(
    viewer.get(clientPath(client.id) + '/lifecycle-preview?status=paused'),
  ).expect(403);
  await write(admin.patch(clientPath(client.id)))
    .send({ status: 'paused' })
    .expect(400);
  await write(admin.patch(clientPath(client.id)))
    .send({
      status: 'paused',
      lifecycleReason: 'The client requested a temporary pause.',
      lifecycleEffectiveAt: '2026-12-03',
    })
    .expect(200);
  await admin
    .get(clientPath(client.id) + '/lifecycle-history')
    .expect(200)
    .expect(({ body }) => {
      expect(body).toHaveLength(1);
      expect(body[0]).toMatchObject({
        from: 'active',
        to: 'paused',
        reason: 'The client requested a temporary pause.',
        effectiveAt: '2026-12-03',
        shared: false,
      });
    });
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(editorId),
      action: 'lifecycle.edit',
      outcome: 'denied',
    }),
  ).toBeTruthy();
});

it('validates primary contact uniqueness and preserves expanded contact fields', async () => {
  await write(admin.post('/api/clients'))
    .send({
      name: 'Primary Contact Validation',
      contacts: [
        { name: 'First', primary: true },
        { name: 'Second', primary: true },
      ],
    })
    .expect(400);
  const saved = await create(admin, 'clients', {
    name: 'Expanded contact profile',
    clientType: 'enterprise',
    priority: 'strategic',
    contacts: [
      {
        name: 'Primary contact',
        primary: true,
        roles: ['decision_maker', 'approval'],
        whatsapp: '+1 555 0101',
      },
    ],
  });
  expect(saved).toMatchObject({
    clientType: 'enterprise',
    priority: 'strategic',
    contacts: [
      {
        name: 'Primary contact',
        primary: true,
        roles: ['decision_maker', 'approval'],
        whatsapp: '+1 555 0101',
      },
    ],
  });
});

it('stores and scopes the client business brief', async () => {
  const brief = {
    objectives: 'Increase qualified organic leads.',
    targetAudience: 'Small businesses in South India.',
    competitors: ['Acme Digital', 'Northstar Studio'],
    targetLocations: ['Bengaluru', 'Hyderabad'],
    expectations: 'Monthly performance review and clear delivery updates.',
    brandRequirements: 'Use approved logo and accessible color contrast.',
  };
  const client = await create(admin, 'clients', {
    name: 'Business brief client',
    businessBrief: brief,
  });
  await assign(editorId, client.id);
  await editor
    .get(clientPath(client.id))
    .expect(200)
    .expect(({ body }) => expect(body.businessBrief).toEqual(brief));
  await write(editor.patch(clientPath(client.id)))
    .send({ businessBrief: { ...brief, expectations: 'Quarterly review.' } })
    .expect(200)
    .expect(({ body }) =>
      expect(body.businessBrief.expectations).toBe('Quarterly review.'),
    );
  await write(editor.patch(clientPath(client.id)))
    .send({ businessBrief: { expectations: 'Monthly check-in.' } })
    .expect(200)
    .expect(({ body }) => {
      expect(body.businessBrief.objectives).toBe(brief.objectives);
      expect(body.businessBrief.expectations).toBe('Monthly check-in.');
    });
  await viewer.get(clientPath(client.id)).expect(403);
  await write(editor.patch(clientPath(client.id)))
    .send({ businessBrief: { ...brief, objectives: 'x'.repeat(4001) } })
    .expect(400);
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

it('previews duplicate client matches without exposing out-of-scope records', async () => {
  const existing = await create(admin, 'clients', {
    name: 'Preview agency',
    email: 'main@preview.example',
    contacts: [{ name: 'Decision maker', email: 'contact@preview.example' }],
  });
  const visible = await write(admin.post('/api/clients/duplicate-check'))
    .send({
      name: '  PREVIEW   AGENCY ',
      emails: ['contact@preview.example'],
    })
    .expect(200);
  expect(visible.body.matches).toEqual([
    expect.objectContaining({
      id: existing.id,
      matchedBy: ['company name', 'email address'],
    }),
  ]);
  const scoped = await write(editor.post('/api/clients/duplicate-check'))
    .send({ name: 'Preview agency', emails: ['contact@preview.example'] })
    .expect(200);
  expect(scoped.body.matches).toEqual([]);
  await write(viewer.post('/api/clients/duplicate-check'))
    .send({ name: 'Preview agency', emails: [] })
    .expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      action: 'create',
      outcome: 'denied',
      actorId: new ObjectId(viewerId),
    }),
  ).toBeTruthy();
});

it('protects contact-specific notes and preserves them during edits by limited staff', async () => {
  const client = await create(admin, 'clients', {
    name: 'Private contact notes',
    contacts: [
      {
        name: 'Private person',
        email: 'private@example.test',
        notes: 'Sensitive relationship context',
      },
    ],
  });
  await assign(editorId, client.id);
  await write(editor.patch(clientPath(client.id)))
    .send({
      contacts: [
        {
          name: 'Private person',
          email: 'private@example.test',
          phone: '555-0101',
        },
      ],
    })
    .expect(200)
    .expect(({ body }) => {
      expect(body.contacts[0].phone).toBe('555-0101');
      expect(body.contacts[0]).not.toHaveProperty('notes');
    });
  await write(editor.patch(clientPath(client.id)))
    .send({
      contacts: [
        {
          name: 'Private person',
          email: 'private@example.test',
          notes: 'Unauthorized edit',
        },
      ],
    })
    .expect(403);
  await admin
    .get(clientPath(client.id))
    .expect(200)
    .expect(({ body }) =>
      expect(body.contacts[0].notes).toBe('Sensitive relationship context'),
    );
});

it('does not transfer a private contact note to a replacement contact', async () => {
  const client = await create(admin, 'clients', {
    name: 'Contact replacement privacy',
    contacts: [
      {
        name: 'Original contact',
        email: 'original@example.test',
        notes: 'Private note for original person',
      },
    ],
  });
  await assign(editorId, client.id);
  await write(editor.patch(clientPath(client.id)))
    .send({
      contacts: [{ name: 'Replacement contact', email: 'new@example.test' }],
    })
    .expect(200);
  await admin
    .get(clientPath(client.id))
    .expect(200)
    .expect(({ body }) => expect(body.contacts[0].notes).toBe(''));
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

it('restores an archived client only with restore permission and preserves its prior status', async () => {
  const client = await create(admin, 'clients', {
    name: 'Restore in scope',
    status: 'paused',
  });
  await assign(viewerId, client.id);
  await assign(editorId, client.id);
  await write(admin.delete(clientPath(client.id))).expect(204);
  await write(viewer.post(clientPath(client.id) + '/restore'))
    .send({})
    .expect(403);
  await db
    .collection('roles')
    .updateOne(
      { nameKey: 'Editor' },
      { $addToSet: { 'permissions.clients': 'restore' } },
    );
  await write(editor.post(clientPath(client.id) + '/restore'))
    .send({})
    .expect(200)
    .expect(({ body }) => {
      expect(body.status).toBe('paused');
      expect(body.archivedAt).toBeNull();
      expect(body.shared).toBe(false);
    });
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(viewerId),
      action: 'restore',
      outcome: 'denied',
    }),
  ).toBeTruthy();
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      recordId: new ObjectId(client.id),
      action: 'restore',
      outcome: 'success',
    }),
  ).toBeTruthy();
});

it('shows scoped client, service, project, and assignment events using the shared audit log', async () => {
  const client = await create(admin, 'clients', { name: 'Activity Client' });
  const other = await create(admin, 'clients', { name: 'Activity Elsewhere' });
  await assign(editorId, client.id);
  await assign(viewerId, client.id);
  await write(editor.patch(clientPath(client.id)))
    .send({ industry: 'Design' })
    .expect(200);
  await write(admin.patch(clientPath(client.id)))
    .send({
      status: 'paused',
      lifecycleReason: 'Client requested a temporary service pause.',
    })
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

it('scopes client offboarding and requires a recorded override for incomplete mandatory items', async () => {
  const client = await create(admin, 'clients', {
    name: 'Offboarding Account',
  });
  const outside = await create(admin, 'clients', {
    name: 'Offboarding Outside Scope',
  });
  await assign(offboardingEditorId, client.id);

  await viewer.get(clientPath(client.id) + '/offboarding').expect(403);
  await offboardingEditor
    .get(clientPath(outside.id) + '/offboarding')
    .expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(offboardingEditorId),
      recordId: new ObjectId(outside.id),
      action: 'offboarding.view',
      outcome: 'denied',
    }),
  ).toBeTruthy();

  const template = await create(admin, 'client-offboarding/templates', {
    name: 'Standard exit',
    items: [
      {
        title: 'Verify final deliverables',
        category: 'final_deliverable',
        mandatory: true,
      },
      {
        title: 'Confirm access handover',
        category: 'access_revocation',
        mandatory: false,
      },
    ],
  });
  const workflow = await create(
    offboardingEditor,
    'clients/' + client.id + '/offboarding',
    {
      templateId: template.id,
      reason: 'The engagement has concluded.',
      effectiveDate: '2026-12-31',
      ownerId: null,
      contractTerminationReference: 'TERM-204',
    },
  );
  expect(workflow.items).toHaveLength(2);
  await write(admin.patch('/api/client-offboarding/templates/' + template.id))
    .send({
      name: 'Standard exit revised',
      items: [{ title: 'Future-only checklist item', category: 'other' }],
    })
    .expect(200);
  expect(
    (
      await db
        .collection('clientOffboardings')
        .findOne({ _id: new ObjectId(workflow.id) })
    ).items[0].title,
  ).toBe('Verify final deliverables');
  const linkedTaskId = new ObjectId();
  const outOfScopeTaskId = new ObjectId();
  await db.collection('tasks').insertOne({
    _id: linkedTaskId,
    clientId: new ObjectId(client.id),
    title: 'Final task',
    status: 'open',
    archivedAt: null,
  });
  await db.collection('tasks').insertOne({
    _id: outOfScopeTaskId,
    clientId: new ObjectId(outside.id),
    title: 'Hidden task',
    status: 'open',
    archivedAt: null,
  });
  await write(
    offboardingEditor.post(clientPath(client.id) + '/offboarding/links'),
  )
    .send({ type: 'task', id: outOfScopeTaskId.toHexString() })
    .expect(403);
  await write(
    offboardingEditor.post(clientPath(client.id) + '/offboarding/links'),
  )
    .send({ type: 'task', id: linkedTaskId.toHexString() })
    .expect(201);
  await write(
    offboardingEditor.delete(
      clientPath(client.id) +
        '/offboarding/links/task/' +
        linkedTaskId.toHexString(),
    ),
  ).expect(204);
  await write(viewer.post('/api/client-offboarding/templates'))
    .send({
      name: 'Denied template',
      items: [{ title: 'Item', category: 'other' }],
    })
    .expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(viewerId),
      action: 'offboarding.edit',
      outcome: 'denied',
    }),
  ).toBeTruthy();
  await offboardingEditor
    .post(clientPath(client.id) + '/offboarding')
    .set('Origin', clientOrigin)
    .set('X-Portal-Request', '1')
    .send({
      reason: 'Duplicate workflow.',
      effectiveDate: '2026-12-31',
    })
    .expect(409);
  await write(
    offboardingEditor.post(clientPath(client.id) + '/offboarding/complete'),
  )
    .send({})
    .expect(409)
    .expect(({ body }) => expect(body.code).toBe('MANDATORY_ITEMS_OPEN'));

  await write(
    offboardingEditor.post(clientPath(client.id) + '/offboarding/complete'),
  )
    .send({ overrideReason: 'The client has approved the exception.' })
    .expect(403);
  await write(admin.post(clientPath(client.id) + '/offboarding/complete'))
    .send({ overrideReason: 'The client has approved the exception.' })
    .expect(200)
    .expect(({ body }) => expect(body.status).toBe('completed'));
  expect(
    (await db.collection('clients').findOne({ _id: new ObjectId(client.id) }))
      .status,
  ).toBe('ended');

  await write(admin.post(clientPath(client.id) + '/offboarding/reopen'))
    .send({ reason: 'A final correction is required.' })
    .expect(200);
  expect(
    (
      await db
        .collection('clientOffboardings')
        .findOne({ clientId: new ObjectId(client.id) })
    ).history.map(({ action }) => action),
  ).toContain('reopened');
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'clients',
      clientId: new ObjectId(client.id),
      action: {
        $in: [
          'offboarding_started',
          'offboarding_completed',
          'offboarding_reopened',
        ],
      },
      outcome: 'success',
    }),
  ).toBe(3);
  const activity = await offboardingEditor
    .get(clientPath(client.id) + '/activity')
    .expect(200);
  expect(activity.body.items.map(({ action }) => action)).toEqual(
    expect.arrayContaining([
      'offboarding_started',
      'offboarding_completed',
      'offboarding_reopened',
    ]),
  );
  await write(admin.post(clientPath(client.id) + '/offboarding/cancel'))
    .send({ reason: 'The exit plan was superseded.' })
    .expect(204);
  await offboardingEditor
    .get(clientPath(client.id) + '/offboarding')
    .expect(200)
    .expect(({ body }) => expect(body.current).toBeNull());
});

it('scopes client goals and calculates audited manual and Work Tracker progress', async () => {
  const client = await create(admin, 'clients', {
    name: 'Goal Metrics Client',
  });
  const outOfScope = await create(admin, 'clients', {
    name: 'Goal Metrics Hidden',
  });
  await assign(goalsEditorId, client.id);
  await goalsViewer.get(clientPath(outOfScope.id) + '/goals').expect(403);
  await viewer.get(clientPath(client.id) + '/goals').expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(goalsViewerId),
      recordId: new ObjectId(outOfScope.id),
      action: 'goals.view',
      outcome: 'denied',
    }),
  ).toBeTruthy();

  const manual = await write(goalsEditor.post(clientPath(client.id) + '/goals'))
    .send({
      name: 'Organic traffic',
      category: 'Acquisition',
      measurementUnit: 'sessions',
      baselineValue: 100,
      targetValue: 200,
      currentValue: 150,
      direction: 'increase',
      startDate: '2026-01-01',
      targetDate: '2027-01-01',
      dataSource: 'manual',
      updateFrequency: 'monthly',
    })
    .expect(201);
  expect(manual.body.progress).toBe(50);
  expect(manual.body.dataSourceLabel).toBe('Manual entry');
  await write(goalsEditor.post(clientPath(client.id) + '/goals'))
    .send({
      name: 'Page load time',
      measurementUnit: 'seconds',
      baselineValue: 100,
      targetValue: 50,
      currentValue: 75,
      direction: 'decrease',
      startDate: '2026-01-01',
      targetDate: '2027-01-01',
    })
    .expect(201)
    .expect(({ body }) => expect(body.progress).toBe(50));
  await write(goalsEditor.post(clientPath(client.id) + '/goals'))
    .send({
      name: 'Keep load time under threshold',
      measurementUnit: 'seconds',
      baselineValue: 100,
      targetValue: 50,
      currentValue: 80,
      direction: 'threshold',
      thresholdOperator: 'at_most',
      startDate: '2026-01-01',
      targetDate: '2027-01-01',
    })
    .expect(201)
    .expect(({ body }) => expect(body.progress).toBe(40));
  await write(
    goalsEditor.patch(clientPath(client.id) + '/goals/' + manual.body.id),
  )
    .send({ currentValue: 180, reviewNotes: 'Monthly review complete.' })
    .expect(200)
    .expect(({ body }) => {
      expect(body.progress).toBe(80);
      expect(body.progressHistory).toHaveLength(2);
    });

  const serviceId = new ObjectId();
  await db.collection('services').insertOne({
    _id: serviceId,
    clientId: new ObjectId(client.id),
    name: 'SEO',
    status: 'active',
    archivedAt: null,
  });
  await db.collection('work').insertOne({
    clientId: new ObjectId(client.id),
    serviceId,
    name: 'SEO article',
    units: 3,
    performedAt: new Date('2026-05-01T00:00:00Z'),
    archivedAt: null,
  });
  const workGoal = await write(
    goalsEditor.post(clientPath(client.id) + '/goals'),
  )
    .send({
      name: 'SEO articles delivered',
      measurementUnit: 'articles',
      baselineValue: 0,
      targetValue: 6,
      direction: 'increase',
      startDate: '2026-01-01',
      targetDate: '2027-01-01',
      dataSource: 'work_tracker',
      serviceId: serviceId.toHexString(),
      metricName: 'SEO article',
      updateFrequency: 'daily',
    })
    .expect(201);
  expect(workGoal.body.currentValue).toBe(3);
  expect(workGoal.body.progress).toBe(50);
  expect(workGoal.body.dataSourceLabel).toBe('Work Tracker delivered units');
  const nextDay = new Date(Date.now() + 86_400_000);
  const periodKey = nextDay.toISOString().slice(0, 10);
  expect(await enqueueClientGoalSnapshots(db, nextDay)).toBe(1);
  expect(await enqueueClientGoalSnapshots(db, nextDay)).toBe(0);
  const payload = { goalId: workGoal.body.id, periodKey };
  await deliverClientGoalSnapshot(db, payload, nextDay);
  await deliverClientGoalSnapshot(db, payload, nextDay);
  expect(
    (
      await db
        .collection('clientGoals')
        .findOne({ _id: new ObjectId(workGoal.body.id) })
    ).progressHistory.filter((entry) => entry.periodKey === periodKey),
  ).toHaveLength(1);

  const projectId = new ObjectId();
  await db.collection('projects').insertOne({
    _id: projectId,
    clientId: new ObjectId(client.id),
    name: 'Unassigned project',
    archivedAt: null,
  });
  await write(goalsEditor.post(clientPath(client.id) + '/goals'))
    .send({
      name: 'Unauthorized linked project',
      measurementUnit: 'points',
      baselineValue: 0,
      targetValue: 10,
      direction: 'increase',
      startDate: '2026-01-01',
      targetDate: '2027-01-01',
      projectId: projectId.toHexString(),
    })
    .expect(403);
  expect(
    await db.collection('auditLogs').findOne({
      module: 'projects',
      actorId: new ObjectId(goalsEditorId),
      recordId: projectId,
      action: 'view',
      outcome: 'denied',
    }),
  ).toBeTruthy();
  await write(
    goalsEditor.delete(clientPath(client.id) + '/goals/' + manual.body.id),
  ).expect(204);
  expect(
    await db.collection('clientGoals').findOne({
      _id: new ObjectId(manual.body.id),
      archivedAt: { $type: 'date' },
    }),
  ).toBeTruthy();
});

it('scopes contract records, protects internal notes and records immutable amendments and renewal reminders', async () => {
  const client = await create(admin, 'clients', { name: 'Contract Client' });
  const outside = await create(admin, 'clients', { name: 'Contract Outside' });
  await assign(contractEditorId, client.id);
  await assign(contractViewerId, client.id);
  await contractViewer.get(clientPath(outside.id) + '/contracts').expect(403);
  await write(contractEditor.post(clientPath(client.id) + '/contracts'))
    .send({
      referenceId: 'AG-100',
      title: 'Managed services agreement',
      contractType: 'Service agreement',
      startDate: '2026-01-01',
      endDate: '2027-01-01',
      renewalDate: '2027-01-01',
      internalNotes: 'Unpermitted private content',
    })
    .expect(403);
  const contract = await create(admin, 'clients/' + client.id + '/contracts', {
    referenceId: 'AG-100',
    title: 'Managed services agreement',
    contractType: 'Service agreement',
    ownerId: contractEditorId,
    startDate: '2026-01-01',
    endDate: '2027-01-01',
    renewalDate: '2027-01-01',
    noticePeriodDays: 30,
    internalNotes: 'Private contract note',
  });
  await contractEditor
    .get(clientPath(client.id) + '/contracts')
    .expect(200)
    .expect(({ body }) => {
      expect(body[0]).not.toHaveProperty('internalNotes');
      expect(body[0].amendmentHistory[0].values).not.toHaveProperty(
        'internalNotes',
      );
    });
  await contractViewer.get(clientPath(client.id) + '/contracts').expect(200);
  await write(
    contractEditor.patch(clientPath(client.id) + '/contracts/' + contract.id),
  )
    .send({
      renewalStatus: 'in_discussion',
      changeReason: 'Renewal meeting scheduled.',
      effectiveDate: '2026-12-01',
    })
    .expect(200)
    .expect(({ body }) => {
      expect(body.version).toBe(2);
      expect(body.amendmentHistory).toHaveLength(2);
      expect(body.renewalDate).toBe('2027-01-01');
    });
  await write(
    contractEditor.patch(clientPath(client.id) + '/contracts/' + contract.id),
  )
    .send({
      internalNotes: 'Attempted unauthorized change',
      changeReason: 'Trying to change private notes.',
      effectiveDate: '2026-12-02',
    })
    .expect(403);
  await write(
    contractEditor.patch(clientPath(client.id) + '/contracts/' + contract.id),
  )
    .send({
      endDate: '2025-01-01',
      changeReason: 'Invalid date test.',
      effectiveDate: '2026-12-02',
    })
    .expect(400);
  expect(
    (
      await db
        .collection('clientContracts')
        .findOne({ _id: new ObjectId(contract.id) })
    ).amendmentHistory[0].values.title,
  ).toBe('Managed services agreement');

  await write(admin.get('/api/workspace-settings/client-contract-reminders'))
    .expect(200)
    .expect(({ body }) =>
      expect(body.offsetsDays).toEqual([90, 60, 30, 15, 7]),
    );
  expect(await enqueueClientContractReminders(db)).toBe(3);
  expect(await enqueueClientContractReminders(db)).toBe(0);
  expect(
    await db.collection('scheduledJobs').countDocuments({
      type: 'client-contract-renewal',
      'payload.contractId': contract.id,
    }),
  ).toBe(3);
  await write(
    admin.post(
      clientPath(client.id) + '/contracts/' + contract.id + '/terminate',
    ),
  )
    .send({
      reason: 'Agreement ended by mutual consent.',
      effectiveDate: '2026-12-31',
    })
    .expect(200)
    .expect(({ body }) => expect(body.agreementStatus).toBe('terminated'));
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      clientId: new ObjectId(client.id),
      action: 'contract_amend',
      outcome: 'success',
    }),
  ).toBeTruthy();
  expect(
    await db.collection('auditLogs').findOne({
      module: 'clients',
      actorId: new ObjectId(contractViewerId),
      recordId: new ObjectId(outside.id),
      action: 'contracts.view',
      outcome: 'denied',
    }),
  ).toBeTruthy();
});
