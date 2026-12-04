import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, name, objectId, read, publicRecord } from '../../http.js';
import {
  deny,
  requirePermission,
  scopedQuery,
} from '../../security/authorization.js';
import { audit } from '../../security/audit.js';
import { grants } from '../../security/permissions.js';
import { notify } from '../operations/notifications.js';
import { active, recordId } from '../operations/scope.js';
import { calculatePace } from '../operations/work-tracker.js';

const healthAction = 'health.view';
const onboardingView = 'onboarding.view';
const onboardingEdit = 'onboarding.edit';
const assetsView = 'assets.view';
const assetsEdit = 'assets.edit';
const handoverAction = 'handover';
const offboardingView = 'offboarding.view';
const offboardingEdit = 'offboarding.edit';
const offboardingOverride = 'offboarding.override';
const defaultHealthRules = {
  status: { green: 80, amber: 50 },
  delivery: {
    severe: 20,
    moderate: 10,
    severeThreshold: 0.25,
    moderateThreshold: 0.1,
  },
  overdueWork: { points: 5, cap: 25 },
  pendingApprovals: { points: 5, cap: 15, afterDays: 3 },
  unansweredRequests: { points: 5, cap: 15, afterDays: 2 },
  noRecentWork: { points: 10, afterDays: 7 },
  overdueOnboarding: { points: 5, cap: 10 },
};

const day = 86_400_000;
const id = (value) => String(value);
const own = (value, keys) =>
  Object.fromEntries(
    keys
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, value[key]]),
  );

export async function clientHealthRules(db) {
  const saved = await db
    .collection('workspaceSettings')
    .findOne({ _id: 'clientHealth' });
  return { ...defaultHealthRules, ...(saved?.rules ?? {}) };
}

async function scoreForClient(db, client, now = new Date(), rules) {
  const settings = rules ?? (await clientHealthRules(db));
  const reasons = [];
  let lost = 0;
  const add = (key, label, points) => {
    if (points <= 0) return;
    reasons.push({ key, label, pointsLost: points });
    lost += points;
  };
  const clientId = client._id;
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
  const [
    services,
    overdueTasks,
    milestoneRows,
    approvals,
    requests,
    lastWork,
    onboarding,
  ] = await Promise.all([
    db
      .collection('services')
      .find({
        clientId,
        archivedAt: null,
        $and: [
          {
            $or: [
              { startsOn: null },
              { startsOn: { $lte: now.toISOString().slice(0, 10) } },
            ],
          },
          {
            $or: [
              { endsOn: null },
              { endsOn: { $gte: now.toISOString().slice(0, 10) } },
            ],
          },
        ],
      })
      .project({ _id: 1, name: 1, deliverables: 1, frequency: 1, target: 1 })
      .toArray(),
    db.collection('tasks').countDocuments({
      clientId,
      archivedAt: null,
      status: { $ne: 'done' },
      dueAt: { $lt: now },
    }),
    db
      .collection('projects')
      .aggregate([
        { $match: { clientId, archivedAt: null } },
        { $unwind: '$milestones' },
        {
          $match: {
            'milestones.archivedAt': null,
            'milestones.status': { $ne: 'done' },
            'milestones.dueAt': { $lt: now },
          },
        },
        { $count: 'count' },
      ])
      .toArray(),
    db
      .collection('approvals')
      .find({ clientId, archivedAt: null, stage: 'pending_internal' })
      .project({ createdAt: 1 })
      .toArray(),
    db
      .collection('requests')
      .find({
        clientId,
        archivedAt: null,
        status: { $nin: ['resolved', 'rejected', 'closed', 'declined'] },
      })
      .project({ createdAt: 1 })
      .toArray(),
    db
      .collection('work')
      .findOne(
        { clientId, archivedAt: null },
        { sort: { performedAt: -1 }, projection: { performedAt: 1 } },
      ),
    db.collection('clientOnboardingItems').countDocuments({
      clientId,
      archivedAt: null,
      status: { $nin: ['done', 'skipped'] },
      dueAt: { $lt: now },
    }),
  ]);

  const periods = await db
    .collection('serviceSchedulePeriods')
    .find({
      serviceId: { $in: services.map(({ _id }) => _id) },
      periodStart: { $lte: now },
      periodEnd: { $gt: now },
      archivedAt: null,
    })
    .toArray();
  if (periods.length) {
    for (const period of periods) {
      const pace = await calculatePace(db, period, now);
      if (pace.paceStatus === 'on_track') continue;
      const points =
        pace.paceStatus === 'behind'
          ? settings.delivery.severe
          : settings.delivery.moderate;
      add(
        'delivery:' + period.serviceId + ':' + period.deliverableId,
        `${pace.serviceName}: ${pace.deliverableName} is ${pace.paceStatus.replaceAll('_', ' ')}`,
        points,
      );
    }
  }
  for (const service of services) {
    if (
      periods.some((period) => String(period.serviceId) === String(service._id))
    )
      continue;
    const entries = service.deliverables?.length
      ? service.deliverables
      : [
          {
            name: service.name,
            frequency: service.frequency,
            target: service.target,
          },
        ];
    for (const entry of entries) {
      if (!entry.target || !entry.frequency) continue;
      const today = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
      const weekStart = new Date(
        today.getTime() - ((today.getUTCDay() + 6) % 7) * day,
      );
      const start =
        entry.frequency === 'daily'
          ? today
          : entry.frequency === 'weekly'
            ? weekStart
            : monthStart;
      const actual = await db
        .collection('work')
        .aggregate([
          {
            $match: {
              clientId,
              serviceId: service._id,
              archivedAt: null,
              performedAt: { $gte: start, $lte: now },
              ...(entry.name && { name: entry.name }),
            },
          },
          { $group: { _id: null, units: { $sum: '$units' } } },
        ])
        .toArray();
      const delivered = actual[0]?.units ?? 0;
      const deficit = Math.max(0, (entry.target - delivered) / entry.target);
      if (deficit > settings.delivery.severeThreshold)
        add(
          'delivery:' + service._id + ':' + entry.name,
          `${service.name}: ${entry.name} is behind target`,
          settings.delivery.severe,
        );
      else if (deficit >= settings.delivery.moderateThreshold)
        add(
          'delivery:' + service._id + ':' + entry.name,
          `${service.name}: ${entry.name} is behind target`,
          settings.delivery.moderate,
        );
    }
  }
  const overdueMilestones = milestoneRows[0]?.count ?? 0;
  add(
    'overdue-work',
    'Overdue tasks and milestones',
    Math.min(
      settings.overdueWork.cap,
      (overdueTasks + overdueMilestones) * settings.overdueWork.points,
    ),
  );
  const oldApprovalCount = approvals.filter(
    (item) =>
      now - (item.createdAt ?? now) > settings.pendingApprovals.afterDays * day,
  ).length;
  add(
    'pending-approvals',
    'Approvals pending longer than ' +
      settings.pendingApprovals.afterDays +
      ' days',
    Math.min(
      settings.pendingApprovals.cap,
      oldApprovalCount * settings.pendingApprovals.points,
    ),
  );
  const openRequestIds = requests
    .filter(
      (item) =>
        now - (item.createdAt ?? now) >
        settings.unansweredRequests.afterDays * day,
    )
    .map((item) => item._id);
  const repliedRecently = openRequestIds.length
    ? await db.collection('requestReplies').distinct('requestId', {
        requestId: { $in: openRequestIds },
        createdAt: {
          $gte: new Date(
            now.getTime() - settings.unansweredRequests.afterDays * day,
          ),
        },
      })
    : [];
  const replied = new Set(repliedRecently.map(String));
  const oldRequestCount = openRequestIds.filter(
    (requestId) => !replied.has(String(requestId)),
  ).length;
  add(
    'unanswered-requests',
    'Open client requests without a recent response',
    Math.min(
      settings.unansweredRequests.cap,
      oldRequestCount * settings.unansweredRequests.points,
    ),
  );
  if (
    services.length &&
    (!lastWork ||
      now - lastWork.performedAt > settings.noRecentWork.afterDays * day)
  )
    add(
      'no-recent-work',
      'No work logged in the last ' + settings.noRecentWork.afterDays + ' days',
      settings.noRecentWork.points,
    );
  add(
    'overdue-onboarding',
    'Overdue onboarding items',
    Math.min(
      settings.overdueOnboarding.cap,
      onboarding * settings.overdueOnboarding.points,
    ),
  );
  const score = Math.max(0, 100 - lost);
  return {
    score,
    status:
      score >= settings.status.green
        ? 'green'
        : score >= settings.status.amber
          ? 'amber'
          : 'red',
    reasons,
  };
}

export async function applyOnboardingTemplate(db, request, client, template) {
  const items = db.collection('clientOnboardingItems');
  const assignments = await db
    .collection('assignments')
    .find({ clientId: client._id, projectId: null })
    .toArray();
  const staffIds = assignments.map((row) => row.userId);
  const staff = await db
    .collection('users')
    .find({ _id: { $in: staffIds }, status: 'active', userType: 'staff' })
    .project({ name: 1, roleId: 1 })
    .toArray();
  const roles = await db
    .collection('roles')
    .find({ _id: { $in: staff.map((row) => row.roleId) } })
    .toArray();
  const roleNames = new Map(
    roles.map((role) => [String(role._id), role.nameKey]),
  );
  const now = new Date();
  for (const [position, definition] of template.items.entries()) {
    const match = {
      clientId: client._id,
      templateId: template._id,
      templateItemId: definition._id,
    };
    if (await items.findOne(match)) continue;
    const selectedOwner = staff.find(
      (person) =>
        roleNames.get(String(person.roleId)) ===
        (definition.ownerRole ?? '').trim().toLowerCase(),
    );
    const owner = definition.ownerRole ? selectedOwner : staff[0];
    const dueAt = client.startDate
      ? new Date(
          new Date(client.startDate + 'T00:00:00Z').getTime() +
            definition.dueDaysAfterStart * day,
        )
      : null;
    const record = {
      ...match,
      title: definition.title,
      description: definition.description,
      position,
      ownerId: owner?._id ?? null,
      dueAt,
      status: 'open',
      shared: false,
      createdAt: now,
      updatedAt: now,
    };
    if (definition.createTask) {
      const taskKey =
        String(client._id) +
        '/' +
        String(template._id) +
        '/' +
        String(definition._id);
      const task = {
        name: definition.title,
        description: definition.description,
        clientId: client._id,
        projectId: null,
        assigneeId: owner?._id ?? null,
        parentId: null,
        dueAt,
        priority: 'normal',
        status: 'todo',
        recurrence: 'none',
        recurrenceUntil: null,
        recurrencePaused: false,
        dependencies: [],
        extraWork: false,
        shared: false,
        archivedAt: null,
        createdBy: request.auth.user._id,
        createdAt: now,
        updatedAt: now,
        sourceOnboardingItemKey: taskKey,
      };
      const savedTask = await db
        .collection('tasks')
        .findOneAndUpdate(
          { sourceOnboardingItemKey: taskKey },
          { $setOnInsert: { _id: new ObjectId(), ...task } },
          { upsert: true, returnDocument: 'after' },
        );
      record.taskId = (savedTask?.value ?? savedTask)._id;
    }
    try {
      await items.insertOne(record);
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
    await audit(db, request, {
      module: 'clients',
      action: 'onboarding_item_create',
      recordId: record._id,
      clientId: client._id,
      details: { title: definition.title },
    });
  }
  await audit(db, request, {
    module: 'clients',
    action: 'onboarding_start',
    recordId: client._id,
    clientId: client._id,
    details: { templateId: template._id },
  });
}

export async function applyDefaultClientOnboarding(db, request, client) {
  const settings = await db
    .collection('workspaceSettings')
    .findOne({ _id: 'clientOnboarding' });
  if (!settings?.defaultTemplateId) return;
  const template = await db
    .collection('clientOnboardingTemplates')
    .findOne({ _id: settings.defaultTemplateId, archivedAt: null });
  if (template) await applyOnboardingTemplate(db, request, client, template);
}

const itemDef = z.strictObject({
  title: name,
  description: z.string().trim().max(1000).default(''),
  ownerRole: z.string().trim().max(100).default(''),
  dueDaysAfterStart: z.number().int().min(0).max(3650).default(0),
  createTask: z.boolean().default(false),
});
const templateInput = z.strictObject({
  name,
  description: z.string().trim().max(2000).default(''),
  items: z.array(itemDef).min(1).max(100),
});
const assetTypes = [
  'google_business_profile',
  'website',
  'domain',
  'hosting',
  'ad_account',
  'social_page',
  'analytics',
  'other',
];
const assetInput = z.strictObject({
  type: z.enum(assetTypes),
  name,
  linkOrIdentifier: z.string().trim().max(2000).default(''),
  accessHolder: z.string().trim().max(200).default(''),
  accessStatus: z
    .enum(['requested', 'granted', 'revoked'])
    .default('requested'),
  expiresAt: z.iso.date().nullable().default(null),
  notes: z.string().trim().max(3000).default(''),
});
const secretText =
  /(?:password|passwd|api[\s_-]*key|secret|token|private[\s_-]*key|credential)\s*[:=]/i;
const ownerInput = z
  .strictObject({
    accountOwnerId: objectId.nullable(),
    backupOwnerId: objectId.nullable(),
  })
  .refine(
    ({ accountOwnerId, backupOwnerId }) =>
      !accountOwnerId ||
      !backupOwnerId ||
      !accountOwnerId.equals(backupOwnerId),
    'Choose different account and backup owners.',
  );
const handoverInput = z
  .strictObject({
    clientId: objectId.optional(),
    fromStaffId: objectId.optional(),
    toStaffId: objectId,
    reason: z.string().trim().min(1).max(1000),
    reassignOpenTasks: z.boolean().default(false),
  })
  .refine(
    (v) => Boolean(v.clientId) !== Boolean(v.fromStaffId),
    'Choose one client or one staff member.',
  );
const onboardingChange = z.strictObject({
  status: z.enum(['open', 'done', 'skipped']),
  skipReason: z.string().trim().max(1000).default(''),
  ownerId: objectId.nullable().optional(),
});
const offboardingCategories = [
  'final_deliverable',
  'task_review',
  'approval_review',
  'request_review',
  'contract_termination',
  'service_termination',
  'asset_handover',
  'access_revocation',
  'document_handover',
  'exit_feedback',
  'signoff',
  'other',
];
const offboardingTemplateItem = z.strictObject({
  title: name,
  category: z.enum(offboardingCategories),
  mandatory: z.boolean().default(true),
  description: z.string().trim().max(2000).default(''),
});
const offboardingTemplateInput = z.strictObject({
  name,
  description: z.string().trim().max(2000).default(''),
  items: z.array(offboardingTemplateItem).min(1).max(100),
});
const linkedRecord = z.strictObject({
  type: z.enum(['task', 'document', 'service']),
  id: objectId,
});
const offboardingStartInput = z.strictObject({
  templateId: objectId.nullable().default(null),
  reason: z.string().trim().min(1).max(2000),
  effectiveDate: z.iso.date(),
  ownerId: objectId.nullable().default(null),
  contractTerminationReference: z.string().trim().max(500).default(''),
  relatedRecords: z.array(linkedRecord).max(100).default([]),
});
const offboardingItemChange = z.strictObject({
  status: z.enum(['open', 'done', 'not_applicable']),
  note: z.string().trim().max(2000).default(''),
});
const reasonInput = z.strictObject({
  reason: z.string().trim().min(1).max(2000),
});
const completeOffboardingInput = z.strictObject({
  overrideReason: z.string().trim().max(2000).default(''),
});
const healthSettings = z.strictObject({
  status: z
    .strictObject({
      green: z.number().int().min(1).max(100),
      amber: z.number().int().min(0).max(99),
    })
    .refine(
      ({ green, amber }) => green > amber,
      'Green threshold must be higher than amber threshold.',
    ),
  delivery: z.strictObject({
    severe: z.number().int().min(0).max(100),
    moderate: z.number().int().min(0).max(100),
    severeThreshold: z.number().min(0).max(1),
    moderateThreshold: z.number().min(0).max(1),
  }),
  overdueWork: z.strictObject({
    points: z.number().int().min(0).max(100),
    cap: z.number().int().min(0).max(100),
  }),
  pendingApprovals: z.strictObject({
    points: z.number().int().min(0).max(100),
    cap: z.number().int().min(0).max(100),
    afterDays: z.number().int().min(1).max(365),
  }),
  unansweredRequests: z.strictObject({
    points: z.number().int().min(0).max(100),
    cap: z.number().int().min(0).max(100),
    afterDays: z.number().int().min(1).max(365),
  }),
  noRecentWork: z.strictObject({
    points: z.number().int().min(0).max(100),
    afterDays: z.number().int().min(1).max(365),
  }),
  overdueOnboarding: z.strictObject({
    points: z.number().int().min(0).max(100),
    cap: z.number().int().min(0).max(100),
  }),
});

export function clientExtensionRoutes(db) {
  const router = Router();
  const clients = db.collection('clients');
  const permit = (action) => requirePermission(db, 'clients', action);
  async function scopedClient(request, action, overrideId) {
    const clientId = overrideId ?? recordId(request);
    const query = await scopedQuery(
      db,
      request.auth,
      'clients',
      action,
      '_id',
      undefined,
      { _id: clientId, ...active },
    );
    const client = await clients.findOne(query);
    if (client) return client;
    if (request.auth.user.userType !== 'admin')
      await deny(db, request, 'clients', action, clientId);
    throw new HttpError(404, 'Client not found.', 'NOT_FOUND');
  }
  const log = (request, action, clientId, details) =>
    audit(db, request, {
      module: 'clients',
      action,
      recordId: clientId,
      clientId,
      details,
    });

  router.get('/clients/:id/health', permit(healthAction), async (req, res) => {
    const client = await scopedClient(req, healthAction);
    res.json(await scoreForClient(db, client));
  });
  router.get(
    '/workspace-settings/client-health',
    requirePermission(db, 'settings', 'view', { adminOnly: true }),
    async (_req, res) => res.json(await clientHealthRules(db)),
  );
  router.put(
    '/workspace-settings/client-health',
    requirePermission(db, 'settings', 'edit', { adminOnly: true }),
    async (req, res) => {
      const rules = read(healthSettings, req.body);
      await db
        .collection('workspaceSettings')
        .updateOne(
          { _id: 'clientHealth' },
          { $set: { rules, updatedAt: new Date() } },
          { upsert: true },
        );
      await log(req, 'health_rules_edit', null, {});
      res.json(rules);
    },
  );

  router.get(
    '/client-onboarding/templates',
    permit(onboardingView),
    async (_req, res) => {
      const rows = await db
        .collection('clientOnboardingTemplates')
        .find({ archivedAt: null })
        .sort({ name: 1 })
        .toArray();
      res.json(rows.map(publicRecord));
    },
  );
  router.post(
    '/client-onboarding/templates',
    permit(onboardingEdit),
    async (req, res) => {
      const fields = read(templateInput, req.body);
      const now = new Date();
      const record = {
        ...fields,
        items: fields.items.map((item) => ({ ...item, _id: new ObjectId() })),
        shared: false,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      const { insertedId } = await db
        .collection('clientOnboardingTemplates')
        .insertOne(record);
      await log(req, 'onboarding_template_create', insertedId, {});
      res.status(201).json(publicRecord({ ...record, _id: insertedId }));
    },
  );
  router.patch(
    '/client-onboarding/templates/:id',
    permit(onboardingEdit),
    async (req, res) => {
      const templateId = read(objectId, req.params.id);
      const changes = read(templateInput.partial(), req.body);
      const existing = await db
        .collection('clientOnboardingTemplates')
        .findOne({ _id: templateId, archivedAt: null });
      if (!existing)
        throw new HttpError(404, 'Template not found.', 'NOT_FOUND');
      const fields = {
        ...changes,
        ...(changes.items && {
          items: changes.items.map((item, index) => ({
            ...item,
            _id: existing.items[index]?._id ?? new ObjectId(),
          })),
        }),
        updatedAt: new Date(),
      };
      await db
        .collection('clientOnboardingTemplates')
        .updateOne({ _id: templateId, archivedAt: null }, { $set: fields });
      await log(req, 'onboarding_template_edit', templateId, {});
      res.json(publicRecord({ ...existing, ...fields, _id: templateId }));
    },
  );
  router.delete(
    '/client-onboarding/templates/:id',
    permit(onboardingEdit),
    async (req, res) => {
      const templateId = read(objectId, req.params.id);
      const result = await db.collection('clientOnboardingTemplates').updateOne(
        { _id: templateId, archivedAt: null },
        {
          $set: {
            archivedAt: new Date(),
            shared: false,
            updatedAt: new Date(),
          },
        },
      );
      if (!result.modifiedCount)
        throw new HttpError(404, 'Template not found.', 'NOT_FOUND');
      await log(req, 'onboarding_template_archive', templateId, {});
      res.sendStatus(204);
    },
  );
  router.put(
    '/workspace-settings/client-onboarding',
    requirePermission(db, 'settings', 'edit', { adminOnly: true }),
    async (req, res) => {
      const input = z.strictObject({ defaultTemplateId: objectId.nullable() });
      const { defaultTemplateId } = read(input, req.body);
      if (
        defaultTemplateId &&
        !(await db
          .collection('clientOnboardingTemplates')
          .findOne({ _id: defaultTemplateId, archivedAt: null }))
      )
        throw new HttpError(
          400,
          'Choose an active onboarding template.',
          'INVALID_TEMPLATE',
        );
      await db
        .collection('workspaceSettings')
        .updateOne(
          { _id: 'clientOnboarding' },
          { $set: { defaultTemplateId } },
          { upsert: true },
        );
      await log(req, 'onboarding_default_template_edit', defaultTemplateId, {});
      res.json({ defaultTemplateId });
    },
  );
  router.get(
    '/workspace-settings/client-onboarding',
    requirePermission(db, 'settings', 'view', { adminOnly: true }),
    async (_req, res) => {
      const settings = await db
        .collection('workspaceSettings')
        .findOne({ _id: 'clientOnboarding' });
      const templates = await db
        .collection('clientOnboardingTemplates')
        .find({ archivedAt: null })
        .project({ name: 1 })
        .sort({ name: 1 })
        .toArray();
      res.json({
        defaultTemplateId: settings?.defaultTemplateId ?? null,
        templates: templates.map(publicRecord),
      });
    },
  );
  router.get(
    '/clients/:id/onboarding',
    permit(onboardingView),
    async (req, res) => {
      const client = await scopedClient(req, onboardingView);
      const items = await db
        .collection('clientOnboardingItems')
        .find({ clientId: client._id, archivedAt: null })
        .sort({ position: 1, createdAt: 1 })
        .toArray();
      const templates = await db
        .collection('clientOnboardingTemplates')
        .find({
          _id: {
            $in: [
              ...new Set(items.map((item) => item.templateId).filter(Boolean)),
            ],
          },
        })
        .project({ name: 1 })
        .toArray();
      const names = new Map(templates.map((item) => [id(item._id), item.name]));
      const ownerIds = items.map((item) => item.ownerId).filter(Boolean);
      const owners = ownerIds.length
        ? await db
            .collection('users')
            .find({ _id: { $in: ownerIds } }, { projection: { name: 1 } })
            .toArray()
        : [];
      const ownerNames = new Map(
        owners.map((owner) => [id(owner._id), owner.name]),
      );
      res.json({
        items: items.map((item) => ({
          ...publicRecord(item),
          templateName: names.get(id(item.templateId)) ?? '',
          ownerName: item.ownerId
            ? (ownerNames.get(id(item.ownerId)) ?? null)
            : null,
        })),
        progress: {
          total: items.length,
          done: items.filter((item) =>
            ['done', 'skipped'].includes(item.status),
          ).length,
        },
      });
    },
  );
  router.post(
    '/clients/:id/onboarding',
    permit(onboardingEdit),
    async (req, res) => {
      const client = await scopedClient(req, onboardingEdit);
      const { templateId } = read(
        z.strictObject({ templateId: objectId }),
        req.body,
      );
      const template = await db
        .collection('clientOnboardingTemplates')
        .findOne({ _id: templateId, archivedAt: null });
      if (!template)
        throw new HttpError(404, 'Template not found.', 'NOT_FOUND');
      await applyOnboardingTemplate(db, req, client, template);
      const items = await db
        .collection('clientOnboardingItems')
        .find({ clientId: client._id, templateId, archivedAt: null })
        .sort({ position: 1 })
        .toArray();
      res.status(201).json(items.map(publicRecord));
    },
  );
  router.patch(
    '/clients/:id/onboarding/:itemId',
    permit(onboardingEdit),
    async (req, res) => {
      const client = await scopedClient(req, onboardingEdit);
      const itemId = read(objectId, req.params.itemId);
      const changes = read(onboardingChange, req.body);
      if (changes.status === 'skipped' && !changes.skipReason)
        throw new HttpError(
          400,
          'A reason is required when skipping an onboarding item.',
          'SKIP_REASON_REQUIRED',
        );
      if (changes.ownerId) {
        const assignment = await db.collection('assignments').findOne({
          clientId: client._id,
          projectId: null,
          userId: changes.ownerId,
        });
        const assignee = await db.collection('users').findOne({
          _id: changes.ownerId,
          status: 'active',
          userType: 'staff',
        });
        if (!assignment || !assignee)
          throw new HttpError(
            400,
            'Choose an active staff member assigned to this client.',
            'INVALID_ASSIGNEE',
          );
      }
      const item = await db
        .collection('clientOnboardingItems')
        .findOne({ _id: itemId, clientId: client._id, archivedAt: null });
      if (!item)
        throw new HttpError(404, 'Onboarding item not found.', 'NOT_FOUND');
      const set = {
        ...own(changes, ['status', 'ownerId']),
        ...(changes.status === 'skipped' && { skipReason: changes.skipReason }),
        updatedAt: new Date(),
        shared: false,
      };
      await db
        .collection('clientOnboardingItems')
        .updateOne({ _id: itemId, clientId: client._id }, { $set: set });
      await log(req, 'onboarding_item_change', client._id, {
        itemId,
        title: item.title,
        from: item.status,
        to: changes.status,
        ownerId: changes.ownerId,
        ...(changes.status === 'skipped' && { skipReason: changes.skipReason }),
      });
      res.json(publicRecord({ ...item, ...set }));
    },
  );

  router.get('/clients/:id/assets', permit(assetsView), async (req, res) => {
    const client = await scopedClient(req, assetsView);
    res.json(
      (
        await db
          .collection('clientAssets')
          .find({ clientId: client._id, archivedAt: null })
          .sort({ createdAt: -1 })
          .toArray()
      ).map(publicRecord),
    );
  });
  router.post('/clients/:id/assets', permit(assetsEdit), async (req, res) => {
    const client = await scopedClient(req, assetsEdit);
    const fields = read(assetInput, req.body);
    if (
      Object.values(fields).some(
        (value) => typeof value === 'string' && secretText.test(value),
      )
    )
      throw new HttpError(
        400,
        'Do not store passwords, keys, tokens, or other credentials in the asset register.',
        'CREDENTIALS_NOT_ALLOWED',
      );
    const now = new Date();
    const record = {
      ...fields,
      _id: new ObjectId(),
      clientId: client._id,
      shared: false,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await db.collection('clientAssets').insertOne(record);
    await log(req, 'asset_create', client._id, {
      assetId: record._id,
      name: record.name,
      type: record.type,
      accessHolder: record.accessHolder,
      accessStatus: record.accessStatus,
      expiresAt: record.expiresAt,
    });
    res.status(201).json(publicRecord(record));
  });
  router.patch(
    '/clients/:id/assets/:assetId',
    permit(assetsEdit),
    async (req, res) => {
      const client = await scopedClient(req, assetsEdit);
      const assetId = read(objectId, req.params.assetId);
      const fields = read(assetInput.partial(), req.body);
      if (
        Object.values(fields).some(
          (value) => typeof value === 'string' && secretText.test(value),
        )
      )
        throw new HttpError(
          400,
          'Do not store passwords, keys, tokens, or other credentials in the asset register.',
          'CREDENTIALS_NOT_ALLOWED',
        );
      const prior = await db
        .collection('clientAssets')
        .findOne({ _id: assetId, clientId: client._id, archivedAt: null });
      if (!prior) throw new HttpError(404, 'Asset not found.', 'NOT_FOUND');
      const changes = { ...fields, updatedAt: new Date(), shared: false };
      await db
        .collection('clientAssets')
        .updateOne({ _id: assetId, clientId: client._id }, { $set: changes });
      await log(
        req,
        fields.accessStatus === 'revoked' && prior.accessStatus !== 'revoked'
          ? 'asset_access_revoked'
          : 'asset_edit',
        client._id,
        {
          assetId,
          changes: fields,
          fromAccessStatus: prior.accessStatus,
          toAccessStatus: changes.accessStatus ?? prior.accessStatus,
        },
      );
      res.json(publicRecord({ ...prior, ...changes }));
    },
  );
  router.delete(
    '/clients/:id/assets/:assetId',
    permit(assetsEdit),
    async (req, res) => {
      const client = await scopedClient(req, assetsEdit);
      const assetId = read(objectId, req.params.assetId);
      const result = await db.collection('clientAssets').updateOne(
        { _id: assetId, clientId: client._id, archivedAt: null },
        {
          $set: {
            archivedAt: new Date(),
            shared: false,
            updatedAt: new Date(),
          },
        },
      );
      if (!result.modifiedCount)
        throw new HttpError(404, 'Asset not found.', 'NOT_FOUND');
      await log(req, 'asset_archive', client._id, { assetId });
      res.sendStatus(204);
    },
  );

  router.get('/clients/:id/owners', permit('view'), async (req, res) => {
    const client = await scopedClient(req, 'view');
    const assigned = await db
      .collection('assignments')
      .find({ clientId: client._id, projectId: null })
      .toArray();
    const users = await db
      .collection('users')
      .find({
        _id: { $in: assigned.map((row) => row.userId) },
        status: 'active',
        userType: 'staff',
      })
      .project({ name: 1, email: 1 })
      .toArray();
    res.json({
      accountOwnerId: client.accountOwnerId ?? null,
      backupOwnerId: client.backupOwnerId ?? null,
      warning: Boolean(
        client.accountOwnerDeactivatedAt ||
        (client.accountOwnerId &&
          !users.some(({ _id }) => _id.equals(client.accountOwnerId))),
      ),
      candidates: users.map(publicRecord),
    });
  });
  router.get(
    '/client-handover/options',
    permit(handoverAction),
    async (req, res) => {
      const query = await scopedQuery(
        db,
        req.auth,
        'clients',
        handoverAction,
        '_id',
        undefined,
        { archivedAt: null, accountOwnerId: { $ne: null } },
      );
      const owned = await clients
        .find(query)
        .project({ accountOwnerId: 1, backupOwnerId: 1 })
        .toArray();
      const assigned = owned.length
        ? await db.collection('assignments').distinct('userId', {
            clientId: { $in: owned.map((client) => client._id) },
            projectId: null,
          })
        : [];
      const ids = [
        ...new Set(
          [
            ...owned.flatMap((client) => [
              client.accountOwnerId,
              client.backupOwnerId,
            ]),
            ...assigned,
          ]
            .filter(Boolean)
            .map(String),
        ),
      ].map((value) => new ObjectId(value));
      const staff = ids.length
        ? await db
            .collection('users')
            .find(
              { _id: { $in: ids }, userType: 'staff', status: 'active' },
              { projection: { name: 1 } },
            )
            .sort({ name: 1 })
            .toArray()
        : [];
      res.json({ staff: staff.map(publicRecord) });
    },
  );
  router.put('/clients/:id/owners', permit('edit'), async (req, res) => {
    const client = await scopedClient(req, 'edit');
    const owners = read(ownerInput, req.body);
    for (const value of [owners.accountOwnerId, owners.backupOwnerId].filter(
      Boolean,
    )) {
      if (
        !(await db
          .collection('assignments')
          .findOne({ clientId: client._id, projectId: null, userId: value })) ||
        !(await db
          .collection('users')
          .findOne({ _id: value, userType: 'staff', status: 'active' }))
      )
        throw new HttpError(
          400,
          'Owners must be active staff assigned to this client.',
          'INVALID_CLIENT_OWNER',
        );
    }
    await clients.updateOne(
      { _id: client._id },
      {
        $set: {
          ...owners,
          accountOwnerDeactivatedAt: null,
          updatedAt: new Date(),
        },
      },
    );
    await log(req, 'client_owners_edit', client._id, {
      accountOwnerId: owners.accountOwnerId,
      backupOwnerId: owners.backupOwnerId,
    });
    res.json(owners);
  });
  router.post('/client-handover', permit(handoverAction), async (req, res) => {
    const fields = read(handoverInput, req.body);
    const newOwner = await db
      .collection('users')
      .findOne({ _id: fields.toStaffId, status: 'active', userType: 'staff' });
    if (!newOwner)
      throw new HttpError(
        400,
        'Choose an active staff member.',
        'INVALID_ASSIGNEE',
      );
    const handoverScope = await scopedQuery(
      db,
      req.auth,
      'clients',
      handoverAction,
      '_id',
      undefined,
      { accountOwnerId: fields.fromStaffId, archivedAt: null },
    );
    const candidates = fields.clientId
      ? [await scopedClient(req, handoverAction, fields.clientId)]
      : await clients.find(handoverScope).toArray();
    const handoverTargets = candidates.filter((client) =>
      fields.clientId
        ? true
        : client.accountOwnerId?.equals(fields.fromStaffId),
    );
    if (handoverTargets.length) {
      const assignmentCount = await db
        .collection('assignments')
        .countDocuments({
          clientId: { $in: handoverTargets.map((client) => client._id) },
          projectId: null,
          userId: fields.toStaffId,
        });
      if (assignmentCount !== handoverTargets.length)
        throw new HttpError(
          400,
          'The new owner must be assigned to every selected client.',
          'INVALID_CLIENT_OWNER',
        );
    }
    const moved = [];
    for (const client of handoverTargets) {
      if (fields.clientId && !fields.fromStaffId) {
        /* one-client handover does not require a current owner */
      } else if (!client.accountOwnerId?.equals(fields.fromStaffId)) continue;
      const assigned = await db.collection('assignments').findOne({
        clientId: client._id,
        projectId: null,
        userId: fields.toStaffId,
      });
      if (!assigned)
        throw new HttpError(
          400,
          'The new owner must be assigned to every selected client.',
          'INVALID_CLIENT_OWNER',
        );
      const previousOwnerId = client.accountOwnerId ?? null;
      await clients.updateOne(
        { _id: client._id, archivedAt: null },
        {
          $set: {
            accountOwnerId: fields.toStaffId,
            backupOwnerId: client.backupOwnerId?.equals(fields.toStaffId)
              ? (client.accountOwnerId ?? null)
              : (client.backupOwnerId ?? null),
            updatedAt: new Date(),
            accountOwnerDeactivatedAt: null,
          },
        },
      );
      if (fields.reassignOpenTasks && previousOwnerId)
        await db.collection('tasks').updateMany(
          {
            clientId: client._id,
            archivedAt: null,
            status: { $ne: 'done' },
            assigneeId: previousOwnerId,
          },
          { $set: { assigneeId: fields.toStaffId, updatedAt: new Date() } },
        );
      await log(req, 'client_handover', client._id, {
        fromStaffId: previousOwnerId,
        toStaffId: fields.toStaffId,
        reason: fields.reason,
        reassignOpenTasks: fields.reassignOpenTasks,
      });
      await notify(db, {
        module: 'clients',
        collection: 'clients',
        record: {
          ...client,
          _id: client._id,
          clientId: client._id,
          projectId: null,
        },
        key: 'client-handover/' + client._id + '/' + new Date().toISOString(),
        title: 'Client ownership handed over: ' + client.name,
        recipients: [fields.toStaffId],
        actorId: req.auth.user._id,
      });
      moved.push(String(client._id));
    }
    res.json({ moved });
  });

  const templates = db.collection('clientOffboardingTemplates');
  const offboardings = db.collection('clientOffboardings');
  async function validateOffboardingLinks(request, clientId, records) {
    for (const record of records) {
      const collection =
        record.type === 'task'
          ? 'tasks'
          : record.type === 'document'
            ? 'documents'
            : 'services';
      const permissionModule = collection;
      if (!grants(request.auth.role, permissionModule, 'view'))
        await deny(db, request, permissionModule, 'view', record.id);
      const query = await scopedQuery(
        db,
        request.auth,
        permissionModule,
        'view',
        'clientId',
        'projectId',
        { _id: record.id, clientId, archivedAt: null },
        { mixed: true },
      );
      const found = await db.collection(collection).findOne(query);
      if (!found && request.auth.user.userType !== 'admin')
        await deny(db, request, permissionModule, 'view', record.id);
      if (!found)
        throw new HttpError(
          400,
          `Choose an active ${record.type} belonging to this client.`,
          'INVALID_OFFBOARDING_LINK',
        );
    }
  }
  async function getOffboardingView(client, request) {
    const rows = await offboardings
      .find({ clientId: client._id })
      .sort({ createdAt: -1 })
      .toArray();
    const authorizedRows = async (
      module,
      collection,
      filter,
      projection,
      sort,
    ) => {
      if (!grants(request.auth.role, module, 'view')) return [];
      const query = await scopedQuery(
        db,
        request.auth,
        module,
        'view',
        'clientId',
        'projectId',
        { clientId: client._id, archivedAt: null, ...filter },
        { mixed: true },
      );
      return db
        .collection(collection)
        .find(query)
        .project(projection)
        .sort(sort)
        .limit(100)
        .toArray();
    };
    const [tasks, approvals, requests, services, documents] = await Promise.all(
      [
        authorizedRows(
          'tasks',
          'tasks',
          { status: { $ne: 'done' } },
          { title: 1, status: 1, dueAt: 1 },
          { dueAt: 1 },
        ),
        authorizedRows(
          'approvals',
          'approvals',
          { stage: { $in: ['pending_internal', 'pending_client'] } },
          { title: 1, stage: 1, createdAt: 1 },
          { createdAt: 1 },
        ),
        authorizedRows(
          'requests',
          'requests',
          { status: { $nin: ['resolved', 'rejected', 'closed', 'declined'] } },
          { title: 1, status: 1, dueAt: 1 },
          { dueAt: 1 },
        ),
        authorizedRows(
          'services',
          'services',
          { status: { $ne: 'ended' } },
          { name: 1, status: 1, endsOn: 1 },
          { name: 1 },
        ),
        authorizedRows(
          'documents',
          'documents',
          {},
          { name: 1, category: 1, shared: 1 },
          { name: 1 },
        ),
      ],
    );
    return {
      current: rows.find((row) => row.status === 'in_progress') ?? null,
      history: rows.map(publicRecord),
      review: {
        tasks: tasks.map(publicRecord),
        approvals: approvals.map(publicRecord),
        requests: requests.map(publicRecord),
        services: services.map(publicRecord),
        documents: documents.map(publicRecord),
      },
    };
  }
  router.get(
    '/client-offboarding/templates',
    permit(offboardingView),
    async (_req, res) => {
      res.json(
        (
          await templates.find({ archivedAt: null }).sort({ name: 1 }).toArray()
        ).map(publicRecord),
      );
    },
  );
  router.post(
    '/client-offboarding/templates',
    permit(offboardingEdit),
    async (req, res) => {
      const fields = read(offboardingTemplateInput, req.body);
      const now = new Date();
      const record = {
        ...fields,
        items: fields.items.map((item, position) => ({
          ...item,
          position,
          _id: new ObjectId(),
        })),
        _id: new ObjectId(),
        shared: false,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await templates.insertOne(record);
      await log(req, 'offboarding_template_create', record._id, {
        name: record.name,
      });
      res.status(201).json(publicRecord(record));
    },
  );
  router.patch(
    '/client-offboarding/templates/:id',
    permit(offboardingEdit),
    async (req, res) => {
      const templateId = read(objectId, req.params.id);
      const fields = read(offboardingTemplateInput.partial(), req.body);
      const prior = await templates.findOne({
        _id: templateId,
        archivedAt: null,
      });
      if (!prior)
        throw new HttpError(
          404,
          'Offboarding template not found.',
          'NOT_FOUND',
        );
      const changes = {
        ...fields,
        ...(fields.items && {
          items: fields.items.map((item, position) => ({
            ...item,
            position,
            _id: prior.items[position]?._id ?? new ObjectId(),
          })),
        }),
        updatedAt: new Date(),
      };
      await templates.updateOne(
        { _id: templateId, archivedAt: null },
        { $set: changes },
      );
      await log(req, 'offboarding_template_edit', templateId, {
        fields: Object.keys(fields),
      });
      res.json(publicRecord({ ...prior, ...changes }));
    },
  );
  router.delete(
    '/client-offboarding/templates/:id',
    permit(offboardingEdit),
    async (req, res) => {
      const templateId = read(objectId, req.params.id);
      const result = await templates.updateOne(
        { _id: templateId, archivedAt: null },
        {
          $set: {
            archivedAt: new Date(),
            shared: false,
            updatedAt: new Date(),
          },
        },
      );
      if (!result.modifiedCount)
        throw new HttpError(
          404,
          'Offboarding template not found.',
          'NOT_FOUND',
        );
      await log(req, 'offboarding_template_archive', templateId, {});
      res.sendStatus(204);
    },
  );
  router.get(
    '/clients/:id/offboarding',
    permit(offboardingView),
    async (req, res) => {
      const client = await scopedClient(req, offboardingView);
      res.json(await getOffboardingView(client, req));
    },
  );
  router.post(
    '/clients/:id/offboarding',
    permit(offboardingEdit),
    async (req, res) => {
      const client = await scopedClient(req, offboardingEdit);
      const fields = read(offboardingStartInput, req.body);
      if (client.status === 'ended')
        throw new HttpError(
          409,
          'This client relationship has already ended.',
          'CLIENT_ENDED',
        );
      if (
        fields.ownerId &&
        !(await db.collection('assignments').findOne({
          clientId: client._id,
          projectId: null,
          userId: fields.ownerId,
        }))
      )
        throw new HttpError(
          400,
          'The responsible owner must be assigned to this client.',
          'INVALID_ASSIGNEE',
        );
      await validateOffboardingLinks(req, client._id, fields.relatedRecords);
      const template = fields.templateId
        ? await templates.findOne({ _id: fields.templateId, archivedAt: null })
        : null;
      if (fields.templateId && !template)
        throw new HttpError(
          400,
          'Choose an active offboarding template.',
          'INVALID_TEMPLATE',
        );
      const now = new Date();
      const record = {
        _id: new ObjectId(),
        clientId: client._id,
        status: 'in_progress',
        reason: fields.reason,
        effectiveDate: fields.effectiveDate,
        ownerId: fields.ownerId,
        contractTerminationReference: fields.contractTerminationReference,
        templateId: template?._id ?? null,
        templateName: template?.name ?? null,
        relatedRecords: fields.relatedRecords,
        items: (template?.items ?? []).map((item, position) => ({
          ...item,
          position,
          status: 'open',
          note: '',
          completedBy: null,
          completedAt: null,
        })),
        history: [
          {
            action: 'started',
            actorId: req.auth.user._id,
            at: now,
            reason: fields.reason,
          },
        ],
        shared: false,
        createdBy: req.auth.user._id,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      };
      try {
        await offboardings.insertOne(record);
      } catch (error) {
        if (error.code === 11000)
          throw new HttpError(
            409,
            'An offboarding workflow is already in progress.',
            'OFFBOARDING_EXISTS',
          );
        throw error;
      }
      await log(req, 'offboarding_started', client._id, {
        offboardingId: record._id,
        effectiveDate: fields.effectiveDate,
        reason: fields.reason,
      });
      res.status(201).json(publicRecord(record));
    },
  );
  router.patch(
    '/clients/:id/offboarding/items/:itemId',
    permit(offboardingEdit),
    async (req, res) => {
      const client = await scopedClient(req, offboardingEdit);
      const itemId = read(objectId, req.params.itemId);
      const fields = read(offboardingItemChange, req.body);
      const record = await offboardings.findOne({
        clientId: client._id,
        status: 'in_progress',
      });
      const item = record?.items.find((row) => row._id.equals(itemId));
      if (!record || !item)
        throw new HttpError(404, 'Offboarding item not found.', 'NOT_FOUND');
      const now = new Date();
      const updated = {
        ...item,
        ...fields,
        completedBy: fields.status === 'done' ? req.auth.user._id : null,
        completedAt: fields.status === 'done' ? now : null,
      };
      await offboardings.updateOne(
        { _id: record._id, status: 'in_progress', 'items._id': itemId },
        {
          $set: { 'items.$': updated, updatedAt: now },
          $push: {
            history: {
              action: 'item_changed',
              itemId,
              title: item.title,
              from: item.status,
              to: fields.status,
              actorId: req.auth.user._id,
              at: now,
              note: fields.note,
            },
          },
        },
      );
      await log(req, 'offboarding_item_changed', client._id, {
        offboardingId: record._id,
        itemId,
        title: item.title,
        from: item.status,
        to: fields.status,
      });
      res.json(publicRecord(updated));
    },
  );
  router.post(
    '/clients/:id/offboarding/links',
    permit(offboardingEdit),
    async (req, res) => {
      const client = await scopedClient(req, offboardingEdit);
      const fields = read(linkedRecord, req.body);
      await validateOffboardingLinks(req, client._id, [fields]);
      const record = await offboardings.findOne({
        clientId: client._id,
        status: 'in_progress',
      });
      if (!record)
        throw new HttpError(404, 'Active offboarding not found.', 'NOT_FOUND');
      const exists = record.relatedRecords.some(
        (row) => row.type === fields.type && row.id.equals(fields.id),
      );
      if (exists) return res.json({ relatedRecords: record.relatedRecords });
      const now = new Date();
      await offboardings.updateOne(
        { _id: record._id, status: 'in_progress' },
        {
          $addToSet: { relatedRecords: fields },
          $set: { updatedAt: now },
          $push: {
            history: {
              action: 'record_linked',
              actorId: req.auth.user._id,
              at: now,
              type: fields.type,
              linkedRecordId: fields.id,
            },
          },
        },
      );
      await log(req, 'offboarding_record_linked', client._id, {
        offboardingId: record._id,
        type: fields.type,
        linkedRecordId: fields.id,
      });
      res
        .status(201)
        .json({ relatedRecords: [...record.relatedRecords, fields] });
    },
  );
  router.delete(
    '/clients/:id/offboarding/links/:type/:recordId',
    permit(offboardingEdit),
    async (req, res) => {
      const client = await scopedClient(req, offboardingEdit);
      const type = read(
        z.enum(['task', 'document', 'service']),
        req.params.type,
      );
      const linkedRecordId = read(objectId, req.params.recordId);
      const record = await offboardings.findOne({
        clientId: client._id,
        status: 'in_progress',
      });
      if (!record)
        throw new HttpError(404, 'Active offboarding not found.', 'NOT_FOUND');
      const result = await offboardings.updateOne(
        { _id: record._id, status: 'in_progress' },
        {
          $pull: { relatedRecords: { type, id: linkedRecordId } },
          $set: { updatedAt: new Date() },
          $push: {
            history: {
              action: 'record_unlinked',
              actorId: req.auth.user._id,
              at: new Date(),
              type,
              linkedRecordId,
            },
          },
        },
      );
      if (!result.modifiedCount)
        throw new HttpError(404, 'Linked record not found.', 'NOT_FOUND');
      await log(req, 'offboarding_record_unlinked', client._id, {
        offboardingId: record._id,
        type,
        linkedRecordId,
      });
      res.sendStatus(204);
    },
  );
  router.post(
    '/clients/:id/offboarding/complete',
    permit(offboardingEdit),
    async (req, res) => {
      const client = await scopedClient(req, offboardingEdit);
      const { overrideReason } = read(completeOffboardingInput, req.body);
      const record = await offboardings.findOne({
        clientId: client._id,
        status: 'in_progress',
      });
      if (!record)
        throw new HttpError(404, 'Active offboarding not found.', 'NOT_FOUND');
      const pending = record.items.filter(
        (item) => item.mandatory && item.status !== 'done',
      );
      if (pending.length) {
        if (!overrideReason)
          throw new HttpError(
            409,
            'Complete all mandatory items or provide an authorized override reason.',
            'MANDATORY_ITEMS_OPEN',
            { pending: pending.map(({ title }) => title) },
          );
        if (!grants(req.auth.role, 'clients', offboardingOverride))
          await deny(db, req, 'clients', offboardingOverride, client._id);
      }
      const now = new Date();
      const updated = await offboardings.findOneAndUpdate(
        { _id: record._id, status: 'in_progress' },
        {
          $set: { status: 'completed', completedAt: now, updatedAt: now },
          $push: {
            history: {
              action: 'completed',
              actorId: req.auth.user._id,
              at: now,
              overrideReason: pending.length ? overrideReason : '',
            },
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated)
        throw new HttpError(
          409,
          'Offboarding changed; refresh and retry.',
          'CONFLICT',
        );
      await clients.updateOne(
        { _id: client._id, archivedAt: null },
        { $set: { status: 'ended', updatedAt: now } },
      );
      await log(req, 'offboarding_completed', client._id, {
        offboardingId: record._id,
        pendingItemsOverridden: pending.length,
        overrideReason: pending.length ? overrideReason : '',
      });
      res.json(publicRecord(updated));
    },
  );
  router.post(
    '/clients/:id/offboarding/cancel',
    permit(offboardingEdit),
    async (req, res) => {
      const client = await scopedClient(req, offboardingEdit);
      const { reason } = read(reasonInput, req.body);
      const record = await offboardings.findOne({
        clientId: client._id,
        status: 'in_progress',
      });
      if (!record)
        throw new HttpError(404, 'Active offboarding not found.', 'NOT_FOUND');
      const now = new Date();
      const result = await offboardings.updateOne(
        { _id: record._id, status: 'in_progress' },
        {
          $set: { status: 'cancelled', cancelledAt: now, updatedAt: now },
          $push: {
            history: {
              action: 'cancelled',
              actorId: req.auth.user._id,
              at: now,
              reason,
            },
          },
        },
      );
      if (!result.modifiedCount)
        throw new HttpError(
          409,
          'Offboarding changed; refresh and retry.',
          'CONFLICT',
        );
      if (client.status === 'ended')
        await clients.updateOne(
          { _id: client._id },
          { $set: { status: 'active', updatedAt: now } },
        );
      await log(req, 'offboarding_cancelled', client._id, {
        offboardingId: record._id,
        reason,
      });
      res.sendStatus(204);
    },
  );
  router.post(
    '/clients/:id/offboarding/reopen',
    permit(offboardingEdit),
    async (req, res) => {
      const client = await scopedClient(req, offboardingEdit);
      const { reason } = read(reasonInput, req.body);
      const record = await offboardings
        .find({
          clientId: client._id,
          status: { $in: ['cancelled', 'completed'] },
        })
        .sort({ createdAt: -1 })
        .limit(1)
        .next();
      if (!record)
        throw new HttpError(
          404,
          'A completed or cancelled offboarding workflow was not found.',
          'NOT_FOUND',
        );
      const now = new Date();
      const result = await offboardings.updateOne(
        { _id: record._id, status: record.status },
        {
          $set: {
            status: 'in_progress',
            completedAt: null,
            cancelledAt: null,
            updatedAt: now,
          },
          $push: {
            history: {
              action: 'reopened',
              actorId: req.auth.user._id,
              at: now,
              reason,
            },
          },
        },
      );
      if (!result.modifiedCount)
        throw new HttpError(
          409,
          'Offboarding changed; refresh and retry.',
          'CONFLICT',
        );
      if (client.status === 'ended')
        await clients.updateOne(
          { _id: client._id },
          { $set: { status: 'active', updatedAt: now } },
        );
      await log(req, 'offboarding_reopened', client._id, {
        offboardingId: record._id,
        reason,
      });
      res.json(
        publicRecord({
          ...record,
          status: 'in_progress',
          completedAt: null,
          cancelledAt: null,
          updatedAt: now,
        }),
      );
    },
  );
  return router;
}

export async function enqueueClientAssetExpiryReminders(db, now = new Date()) {
  const assets = await db
    .collection('clientAssets')
    .find({ archivedAt: null, expiresAt: { $type: 'string' } })
    .limit(1000)
    .toArray();
  const jobs = db.collection('scheduledJobs');
  let queued = 0;
  for (const asset of assets) {
    const expiry = new Date(asset.expiresAt + 'T00:00:00.000Z');
    if (expiry <= now) continue;
    for (const offsetDays of [30, 7, 1]) {
      const runAt = new Date(expiry.getTime() - offsetDays * day);
      if (runAt > new Date(now.getTime() + 90_000)) continue;
      const key = `client-asset-expiry/${asset._id}/${asset.expiresAt}/${offsetDays}`;
      const result = await jobs.updateOne(
        { _id: key },
        {
          $setOnInsert: {
            type: 'client-asset-expiry',
            payload: {
              assetId: String(asset._id),
              clientId: String(asset.clientId),
              expiresAt: asset.expiresAt,
              offsetDays,
            },
            runAt,
            status: 'pending',
            attempts: 0,
            maxAttempts: 3,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true },
      );
      queued += result.upsertedCount;
    }
  }
  return queued;
}

export async function deliverClientAssetExpiryReminder(db, payload) {
  const asset = await db.collection('clientAssets').findOne({
    _id: new ObjectId(payload.assetId),
    clientId: new ObjectId(payload.clientId),
    expiresAt: payload.expiresAt,
    archivedAt: null,
  });
  if (!asset) return;
  const client = await db
    .collection('clients')
    .findOne({ _id: asset.clientId, archivedAt: null });
  if (!client?.accountOwnerId) return;
  await notify(db, {
    module: 'clients',
    collection: 'clientAssets',
    record: { ...asset, name: asset.name },
    key: `client-asset-expiry/${asset._id}/${payload.expiresAt}/${payload.offsetDays}`,
    title: `${asset.name} expires in ${payload.offsetDays} days for ${client.name}`,
    recipients: [client.accountOwnerId],
  });
}

export { defaultHealthRules, scoreForClient };
