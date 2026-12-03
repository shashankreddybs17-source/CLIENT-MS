import { randomBytes } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { initializeDatabase } from '../src/db/database.js';
import {
  defaultHealthRules,
  enqueueClientAssetExpiryReminders,
  scoreForClient,
} from '../src/features/clients/extensions.js';
import { hashPassword } from '../src/security/passwords.js';

const clientOrigin = 'http://localhost:5180';
const write = (operation) =>
  operation.set('Origin', clientOrigin).set('X-Portal-Request', '1');
let mongo;
let connection;
let db;
let admin;
let staff;
let viewer;
let staffId;
let viewerId;
let app;

async function account(label, permissions) {
  const roles = db.collection('roles');
  const roleId = (
    await roles.insertOne({
      name: label,
      nameKey: label.toLowerCase(),
      permissions,
    })
  ).insertedId;
  const password = randomBytes(24).toString('base64url');
  const { insertedId } = await db.collection('users').insertOne({
    name: label,
    email: label.toLowerCase() + '@extensions.example.test',
    userType: 'staff',
    roleId,
    passwordHash: await hashPassword(password),
    status: 'active',
    securityVersion: 1,
    mustChangePassword: false,
  });
  const agent = request.agent(app);
  await write(agent.post('/api/auth/login'))
    .send({ email: label.toLowerCase() + '@extensions.example.test', password })
    .expect(200);
  return [agent, String(insertedId)];
}

async function createClient(name) {
  const response = await write(admin.post('/api/clients'))
    .send({ name, status: 'active', startDate: '2026-01-01' })
    .expect(201);
  return response.body;
}

async function assign(userId, clientId) {
  await write(admin.post('/api/team/' + userId + '/assignments'))
    .send({ clientId })
    .expect(201);
}

const fullPermissions = {
  clients: [
    'view',
    'create',
    'edit',
    'delete',
    'health.view',
    'onboarding.view',
    'onboarding.edit',
    'assets.view',
    'assets.edit',
    'handover',
  ],
  notifications: ['view'],
};

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  connection = await MongoClient.connect(mongo.getUri());
  db = connection.db('client_extensions');
  await initializeDatabase(db);
  app = createApp({ db, config: { clientOrigin, secureCookies: false } });
  const roles = db.collection('roles');
  const adminRole = await roles.findOne({ nameKey: 'admin' });
  const password = randomBytes(24).toString('base64url');
  await db.collection('users').insertOne({
    name: 'Admin',
    email: 'admin@extensions.example.test',
    userType: 'admin',
    roleId: adminRole._id,
    passwordHash: await hashPassword(password),
    status: 'active',
    securityVersion: 1,
    mustChangePassword: false,
  });
  admin = request.agent(app);
  await write(admin.post('/api/auth/login'))
    .send({ email: 'admin@extensions.example.test', password })
    .expect(200);
  [staff, staffId] = await account('Owner', fullPermissions);
  [viewer, viewerId] = await account('Limited', {
    clients: ['view'],
    notifications: ['view'],
  });
}, 120_000);

afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});

it('calculates client health deductions, caps and status thresholds in backend code', async () => {
  const clientId = new ObjectId();
  const now = new Date('2026-12-02T12:00:00.000Z');
  const old = new Date(now.getTime() - 10 * 86_400_000);
  const serviceId = new ObjectId();
  await db.collection('services').insertOne({
    _id: serviceId,
    clientId,
    name: 'SEO',
    frequency: 'monthly',
    target: 10,
    startsOn: null,
    endsOn: null,
    archivedAt: null,
    deliverables: [{ name: 'Articles', frequency: 'monthly', target: 10 }],
  });
  await db.collection('tasks').insertMany(
    Array.from({ length: 8 }, () => ({
      clientId,
      status: 'todo',
      dueAt: old,
      archivedAt: null,
    })),
  );
  await db.collection('projects').insertOne({
    clientId,
    archivedAt: null,
    milestones: [{ status: 'pending', dueAt: old, archivedAt: null }],
  });
  await db.collection('approvals').insertMany(
    Array.from({ length: 4 }, () => ({
      clientId,
      stage: 'pending_internal',
      createdAt: old,
      archivedAt: null,
    })),
  );
  const requests = Array.from({ length: 4 }, () => ({
    _id: new ObjectId(),
    clientId,
    status: 'new',
    createdAt: old,
    archivedAt: null,
  }));
  await db.collection('requests').insertMany(requests);
  await db.collection('clientOnboardingItems').insertMany(
    Array.from({ length: 3 }, () => ({
      clientId,
      status: 'open',
      dueAt: old,
      archivedAt: null,
    })),
  );
  const score = await scoreForClient(db, { _id: clientId }, now);
  expect(score).toEqual({
    score: 5,
    status: 'red',
    reasons: expect.arrayContaining([
      expect.objectContaining({ key: 'overdue-work', pointsLost: 25 }),
      expect.objectContaining({ key: 'pending-approvals', pointsLost: 15 }),
      expect.objectContaining({ key: 'unanswered-requests', pointsLost: 15 }),
      expect.objectContaining({ key: 'no-recent-work', pointsLost: 10 }),
      expect.objectContaining({ key: 'overdue-onboarding', pointsLost: 10 }),
    ]),
  });

  const amberId = new ObjectId();
  await db.collection('tasks').insertMany(
    Array.from({ length: 5 }, () => ({
      clientId: amberId,
      status: 'todo',
      dueAt: old,
      archivedAt: null,
    })),
  );
  expect((await scoreForClient(db, { _id: amberId }, now)).status).toBe(
    'amber',
  );
  expect((await scoreForClient(db, { _id: new ObjectId() }, now)).status).toBe(
    'green',
  );
  const configuredThresholds = {
    ...defaultHealthRules,
    status: { green: 100, amber: 90 },
  };
  const configuredClient = new ObjectId();
  await db.collection('tasks').insertOne({
    clientId: configuredClient,
    status: 'todo',
    dueAt: old,
    archivedAt: null,
  });
  expect(
    (
      await scoreForClient(
        db,
        { _id: configuredClient },
        now,
        configuredThresholds,
      )
    ).status,
  ).toBe('amber');
});

it('denies unassigned clients and missing permissions on client feature endpoints with audit records', async () => {
  const client = await createClient('Scope client');
  await write(staff.get(`/api/clients/${client.id}/health`)).expect(403);
  await write(staff.get(`/api/clients/${client.id}/onboarding`)).expect(403);
  await write(staff.get(`/api/clients/${client.id}/assets`)).expect(403);
  await write(staff.get(`/api/clients/${client.id}/owners`)).expect(403);
  await write(staff.post(`/api/clients/${client.id}/onboarding`))
    .send({})
    .expect(403);
  await write(
    staff.patch(`/api/clients/${client.id}/onboarding/${new ObjectId()}`),
  )
    .send({})
    .expect(403);
  await write(staff.post(`/api/clients/${client.id}/assets`))
    .send({})
    .expect(403);
  await write(staff.patch(`/api/clients/${client.id}/assets/${new ObjectId()}`))
    .send({})
    .expect(403);
  await write(
    staff.delete(`/api/clients/${client.id}/assets/${new ObjectId()}`),
  ).expect(403);
  await write(staff.put(`/api/clients/${client.id}/owners`))
    .send({})
    .expect(403);
  await write(staff.post('/api/client-handover'))
    .send({ clientId: client.id, toStaffId: viewerId, reason: 'test' })
    .expect(403);
  await write(viewer.get(`/api/clients/${client.id}/onboarding`)).expect(403);
  await write(viewer.get(`/api/clients/${client.id}/assets`)).expect(403);
  await write(viewer.get(`/api/clients/${client.id}/health`)).expect(403);
  await write(viewer.get('/api/client-onboarding/templates')).expect(403);
  await write(viewer.post('/api/client-onboarding/templates'))
    .send({})
    .expect(403);
  await write(
    viewer.patch(`/api/client-onboarding/templates/${new ObjectId()}`),
  )
    .send({})
    .expect(403);
  await write(
    viewer.delete(`/api/client-onboarding/templates/${new ObjectId()}`),
  ).expect(403);
  await write(viewer.get('/api/client-handover/options')).expect(403);
  await write(viewer.post('/api/client-handover')).send({}).expect(403);
  await write(viewer.get('/api/workspace-settings/client-health')).expect(403);
  await write(viewer.put('/api/workspace-settings/client-health'))
    .send({})
    .expect(403);
  await write(viewer.get('/api/workspace-settings/client-onboarding')).expect(
    403,
  );
  await write(viewer.put('/api/workspace-settings/client-onboarding'))
    .send({})
    .expect(403);
  await write(viewer.get('/api/clients/directory?health=red')).expect(403);
  const denied = await db.collection('auditLogs').countDocuments({
    module: 'clients',
    outcome: 'denied',
    recordId: new ObjectId(client.id),
  });
  expect(denied).toBeGreaterThanOrEqual(5);
});

it('applies onboarding templates idempotently and rejects credential-like asset values', async () => {
  const client = await createClient('Onboarding client');
  await assign(staffId, client.id);
  const template = (
    await write(admin.post('/api/client-onboarding/templates'))
      .send({
        name: 'Launch setup',
        description: '',
        items: [
          {
            title: 'Access review',
            description: 'Confirm access',
            ownerRole: '',
            dueDaysAfterStart: 2,
            createTask: true,
          },
        ],
      })
      .expect(201)
  ).body;
  await write(staff.post(`/api/clients/${client.id}/onboarding`))
    .send({ templateId: template.id })
    .expect(201);
  await write(staff.post(`/api/clients/${client.id}/onboarding`))
    .send({ templateId: template.id })
    .expect(201);
  expect(
    await db.collection('clientOnboardingItems').countDocuments({
      clientId: new ObjectId(client.id),
      templateId: new ObjectId(template.id),
    }),
  ).toBe(1);
  expect(
    await db.collection('tasks').countDocuments({
      clientId: new ObjectId(client.id),
      sourceOnboardingItemKey: { $exists: true },
    }),
  ).toBe(1);
  const item = await db
    .collection('clientOnboardingItems')
    .findOne({ clientId: new ObjectId(client.id) });
  await write(staff.patch(`/api/clients/${client.id}/onboarding/${item._id}`))
    .send({ status: 'skipped', skipReason: '' })
    .expect(400);
  await write(staff.patch(`/api/clients/${client.id}/onboarding/${item._id}`))
    .send({ status: 'skipped', skipReason: 'Not required for this client' })
    .expect(200);
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'clients',
      action: 'onboarding_item_change',
      clientId: new ObjectId(client.id),
    }),
  ).toBe(1);
  expect(
    (
      await db.collection('auditLogs').findOne({
        module: 'clients',
        action: 'onboarding_item_change',
        clientId: new ObjectId(client.id),
      })
    ).details.skipReason,
  ).toBe('Not required for this client');

  await write(admin.put('/api/workspace-settings/client-onboarding'))
    .send({ defaultTemplateId: new ObjectId(template.id) })
    .expect(200);
  const automatic = await createClient('Automatic onboarding client');
  expect(
    await db.collection('clientOnboardingItems').countDocuments({
      clientId: new ObjectId(automatic.id),
      templateId: new ObjectId(template.id),
    }),
  ).toBe(1);

  await write(staff.post(`/api/clients/${client.id}/assets`))
    .send({
      type: 'hosting',
      name: 'Hosting',
      notes: 'password: avoid storing',
    })
    .expect(400);
  const expiry = new Date(Date.UTC(2026, 11, 2));
  expiry.setUTCDate(expiry.getUTCDate() + 30);
  const asset = (
    await write(staff.post(`/api/clients/${client.id}/assets`))
      .send({
        type: 'domain',
        name: 'Domain',
        accessHolder: 'Owner',
        accessStatus: 'granted',
        expiresAt: expiry.toISOString().slice(0, 10),
      })
      .expect(201)
  ).body;
  const at = new Date('2026-12-02T00:00:00.000Z');
  await enqueueClientAssetExpiryReminders(db, at);
  await enqueueClientAssetExpiryReminders(db, at);
  expect(
    await db.collection('scheduledJobs').countDocuments({
      type: 'client-asset-expiry',
      'payload.assetId': asset.id,
    }),
  ).toBe(1);
  await write(staff.patch(`/api/clients/${client.id}/assets/${asset.id}`))
    .send({ accessStatus: 'revoked' })
    .expect(200);
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'clients',
      action: 'asset_access_revoked',
      clientId: new ObjectId(client.id),
    }),
  ).toBe(1);
  await write(
    staff.delete(`/api/clients/${client.id}/assets/${asset.id}`),
  ).expect(204);
  expect(
    await db
      .collection('clientAssets')
      .findOne({ _id: new ObjectId(asset.id) }),
  ).toMatchObject({ archivedAt: expect.any(Date), shared: false });
});

it('hands over client ownership, records activity, notifies the new owner, and warns on owner deactivation', async () => {
  const client = await createClient('Handover client');
  await assign(staffId, client.id);
  await assign(viewerId, client.id);
  await write(admin.put(`/api/clients/${client.id}/owners`))
    .send({
      accountOwnerId: new ObjectId(staffId),
      backupOwnerId: new ObjectId(viewerId),
    })
    .expect(200);
  await write(admin.post('/api/client-handover'))
    .send({
      clientId: client.id,
      toStaffId: viewerId,
      reason: 'Coverage change',
      reassignOpenTasks: true,
    })
    .expect(200);
  expect(
    (
      await db.collection('clients').findOne({ _id: new ObjectId(client.id) })
    ).accountOwnerId.toString(),
  ).toBe(viewerId);
  expect(
    await db.collection('auditLogs').countDocuments({
      module: 'clients',
      action: 'client_handover',
      clientId: new ObjectId(client.id),
    }),
  ).toBe(1);
  expect(
    await db.collection('notifications').countDocuments({
      userId: new ObjectId(viewerId),
      module: 'clients',
      recordId: new ObjectId(client.id),
    }),
  ).toBeGreaterThan(0);
  await write(admin.patch(`/api/team/${viewerId}`))
    .send({ status: 'deactivated' })
    .expect(204);
  const ownership = await write(
    admin.get(`/api/clients/${client.id}/owners`),
  ).expect(200);
  expect(ownership.body.warning).toBe(true);
  expect(ownership.body.backupOwnerId.toString()).toBe(staffId);
});
