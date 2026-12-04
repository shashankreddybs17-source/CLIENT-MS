import { Router } from 'express';
import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { HttpError, objectId, publicRecord, read } from '../../http.js';
import {
  deny,
  requirePermission,
  scopedQuery,
} from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { notify } from '../operations/notifications.js';
import {
  active,
  assignedUser,
  assertScope,
  event,
  insertRecord,
  recordId,
  recordQuery,
  scopedRecord,
} from '../operations/scope.js';
import {
  planChanges,
  planFrom,
  serviceInput,
  sharingInput,
  versionedPlanChanges,
} from './schema.js';
import {
  servicePeriod,
  nextServicePeriod,
  generateServicePeriod,
} from './scheduling.js';

const module = 'services';
const filterInput = z.strictObject({
  clientId: objectId.optional(),
  projectId: objectId.optional(),
  search: z.string().trim().max(120).default(''),
  status: z.enum(['all', 'active', 'paused', 'ended']).default('all'),
  archived: z.coerce.boolean().default(false),
  category: z.string().trim().max(80).default('all'),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
const templateFilterInput = z.strictObject({
  search: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
const reasonInput = z.strictObject({
  reason: z.string().trim().min(1).max(2000),
  effectiveAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value)),
});
const pauseInput = reasonInput
  .extend({
    from: z.iso.date(),
    through: z.iso.date().nullable(),
  })
  .refine(
    (value) => !value.through || value.from <= value.through,
    'Pause end must follow its start.',
  );
const applyTemplateInput = z.strictObject({
  confirm: z.literal(true),
  reason: z.string().trim().min(1).max(2000),
  effectiveAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value)),
});
const historyView = ({ _id, ...fields }) => ({
  id: _id.toHexString(),
  ...fields,
});
const serviceSnapshot = (record) => ({
  name: record.name,
  description: record.description ?? '',
  category: record.category ?? 'General',
  scope: record.scope ?? '',
  exclusions: record.exclusions ?? '',
  startsOn: record.startsOn ?? null,
  endsOn: record.endsOn ?? null,
  deliverables: record.deliverables ?? [],
  playbook: record.playbook ?? {
    checklist: [],
    acceptedEvidenceTypes: [],
    approval: 'none',
  },
  pauses: record.pauses ?? [],
  status: record.status ?? 'active',
  templateId: record.templateId ?? null,
  ownerId: record.ownerId ?? null,
  deliveryTeamIds: record.deliveryTeamIds ?? [],
  priority: record.priority ?? 'normal',
  renewalAt: record.renewalAt ?? null,
  renewalType: record.renewalType ?? null,
  noticePeriodDays: record.noticePeriodDays ?? null,
  autoRenewal: record.autoRenewal ?? false,
  notes: record.notes ?? '',
});
const stableDeliverables = (fields, base) => {
  const old = base?.deliverables ?? [];
  return {
    ...fields,
    deliverables: (fields.deliverables ?? []).map((item) => {
      const prior = old.find(
        (candidate) =>
          (item.deliverableId &&
            String(candidate.deliverableId) === String(item.deliverableId)) ||
          candidate.name.toLowerCase() === item.name.toLowerCase(),
      );
      return {
        ...item,
        deliverableId:
          prior?.deliverableId ?? item.deliverableId ?? new ObjectId(),
      };
    }),
  };
};
const immutableSnapshot = (record) =>
  JSON.parse(JSON.stringify(serviceSnapshot(record)));
const pausedNow = (record, now = new Date()) =>
  (record.pauses ?? []).some(({ from, through }) => {
    const current = now.toISOString().slice(0, 10);
    return (
      current >= String(from).slice(0, 10) &&
      (!through || current <= String(through).slice(0, 10))
    );
  });
const externalView = (record) =>
  publicRecord({
    ...record,
    ...planFrom(record),
    shared: record.shared === true,
    status:
      record.status === 'ended' || record.archivedAt
        ? 'ended'
        : pausedNow(record)
          ? 'paused'
          : 'active',
    version: record.version ?? 1,
    pauses: record.pauses ?? [],
  });
const templateView = (record) =>
  publicRecord({ ...record, ...planFrom(record) });
const nextUpdate = (record) =>
  new Date(Math.max(Date.now(), (record.updatedAt?.getTime() ?? 0) + 1));

async function validateFilter(db, request, { clientId, projectId }) {
  if (!clientId && !projectId) return;
  const query = projectId
    ? { ...active, _id: projectId, ...(clientId && { clientId }) }
    : { ...active, _id: clientId };
  const scoped = await scopedQuery(
    db,
    request.auth,
    module,
    'view',
    projectId ? 'clientId' : '_id',
    projectId ? '_id' : undefined,
    query,
  );
  const found = await db
    .collection(projectId ? 'projects' : 'clients')
    .findOne(scoped, { projection: { _id: 1 } });
  if (!found) await deny(db, request, module, 'view', projectId ?? clientId);
}

async function ensureUniqueTemplate(db, fields, exceptId) {
  for (const key of ['name', 'code']) {
    if (!fields[key]) continue;
    const duplicate = await db
      .collection('serviceTemplates')
      .findOne(
        { [key]: fields[key], ...(exceptId && { _id: { $ne: exceptId } }) },
        { collation: { locale: 'en', strength: 2 }, projection: { _id: 1 } },
      );
    if (duplicate)
      throw new HttpError(
        409,
        'A service plan with this ' + key + ' already exists.',
        'DUPLICATE_SERVICE_PLAN',
      );
  }
}

export function serviceRoutes(db) {
  const router = Router();
  const services = db.collection(module);
  const templates = db.collection('serviceTemplates');
  const permit = (action) => requirePermission(db, module, action);
  const one = (request, action) =>
    scopedRecord(db, request, module, module, action, {
      _id: recordId(request),
      ...(request.query.archived === '1' && { archivedAt: { $ne: null } }),
    });

  async function loadTemplate(id) {
    const template = await templates.findOne({ _id: id, ...active });
    if (!template)
      throw new HttpError(404, 'Service plan not found.', 'NOT_FOUND');
    return template;
  }

  async function validateAssignmentTeam(
    request,
    scope,
    ownerId,
    deliveryTeamIds,
  ) {
    const ids = [
      ...new Set(
        [ownerId, ...(deliveryTeamIds ?? [])].filter(Boolean).map(String),
      ),
    ];
    for (const id of ids) await assignedUser(db, scope, new ObjectId(id));
  }

  async function announce(request, service, created) {
    await notify(db, {
      module,
      record: service,
      key: module + '/' + service._id + '/' + service.updatedAt.toISOString(),
      title: (created ? 'New service: ' : 'Service updated: ') + service.name,
      actorId: request.auth.user._id,
    });
  }

  async function update(collection, record, fields) {
    const updated = await collection.findOneAndUpdate(
      { _id: record._id, updatedAt: record.updatedAt, ...active },
      {
        $set: { ...fields, updatedAt: nextUpdate(record) },
      },
      { returnDocument: 'after' },
    );
    if (!updated)
      throw new HttpError(
        409,
        'This plan changed. Refresh and try again.',
        'RECORD_CHANGED',
      );
    return updated;
  }

  async function versionChange(
    request,
    record,
    fields,
    { reason, effectiveAt, action = 'edit' },
  ) {
    const before = immutableSnapshot(record);
    const planKeys = [
      'code',
      'name',
      'description',
      'category',
      'scope',
      'exclusions',
      'defaultDurationDays',
      'milestones',
      'startsOn',
      'endsOn',
      'frequency',
      'target',
      'evidenceRequired',
      'approval',
      'deliverables',
      'playbook',
    ];
    const planFields = Object.fromEntries(
      Object.entries(fields).filter(([key]) => planKeys.includes(key)),
    );
    const normalized = {
      ...stableDeliverables(planFrom(record, planFields), record),
      ...Object.fromEntries(
        Object.entries(fields).filter(([key]) => !planKeys.includes(key)),
      ),
    };
    const saved = await update(services, record, {
      ...normalized,
      version: (record.version ?? 1) + 1,
    });
    await db.collection('serviceVersions').insertOne({
      serviceId: record._id,
      version: saved.version,
      clientId: saved.clientId,
      projectId: saved.projectId ?? null,
      actorId: request.auth.user._id,
      actorName: request.auth.user.name,
      reason,
      effectiveAt,
      before,
      after: immutableSnapshot(saved),
      createdAt: new Date(),
    });
    await event(db, request, module, action, saved);
    return saved;
  }

  async function cancelFutureJobs(serviceId) {
    await db.collection('scheduledJobs').updateMany(
      {
        type: 'service-period',
        'payload.serviceId': String(serviceId),
        status: 'pending',
      },
      { $set: { status: 'cancelled', updatedAt: new Date() } },
    );
  }

  async function stopFutureGenerated(serviceId, from = new Date()) {
    const slots = db.collection('serviceScheduleSlots');
    const pending = await slots
      .find({
        serviceId,
        status: 'pending',
        dueAt: { $gte: from },
        archivedAt: null,
      })
      .project({ _id: 1 })
      .toArray();
    const ids = pending.map(({ _id }) => _id);
    if (!ids.length) return;
    const now = new Date();
    await slots.updateMany(
      { _id: { $in: ids }, status: 'pending' },
      {
        $set: {
          status: 'cancelled',
          archivedAt: now,
          shared: false,
          updatedAt: now,
        },
      },
    );
    await db.collection('tasks').updateMany(
      {
        serviceScheduleSlotId: { $in: ids },
        status: { $ne: 'done' },
        archivedAt: null,
      },
      { $set: { archivedAt: now, updatedAt: now } },
    );
  }

  async function generateAssignment(service) {
    const now = new Date();
    for (const deliverable of service.deliverables ?? []) {
      const current = servicePeriod(now, deliverable.frequency);
      await generateServicePeriod(
        db,
        {
          serviceId: String(service._id),
          deliverableId: String(deliverable.deliverableId),
          periodKey: current.periodKey,
          generatedAhead: false,
        },
        now,
      );
      const next = nextServicePeriod(current, deliverable.frequency);
      await generateServicePeriod(
        db,
        {
          serviceId: String(service._id),
          deliverableId: String(deliverable.deliverableId),
          periodKey: next.periodKey,
          generatedAhead: true,
        },
        now,
      );
    }
  }

  router.get('/services', permit('view'), async (request, response) => {
    const filter = read(filterInput, request.query);
    await validateFilter(db, request, filter);
    const today = new Date().toISOString().slice(0, 10);
    const statusQuery =
      filter.status === 'ended'
        ? { status: 'ended' }
        : filter.status === 'paused'
          ? {
              pauses: {
                $elemMatch: {
                  from: { $lte: today },
                  $or: [{ through: null }, { through: { $gte: today } }],
                },
              },
            }
          : filter.status === 'active'
            ? {
                status: { $ne: 'ended' },
                $nor: [
                  {
                    pauses: {
                      $elemMatch: {
                        from: { $lte: today },
                        $or: [{ through: null }, { through: { $gte: today } }],
                      },
                    },
                  },
                ],
              }
            : {};
    const baseQuery = await recordQuery(db, request.auth, module, 'view', {
      archivedAt: filter.archived ? { $ne: null } : null,
      ...(filter.clientId && { clientId: filter.clientId }),
      ...(filter.projectId && { projectId: filter.projectId }),
      ...(filter.category !== 'all' && { category: filter.category }),
      ...(filter.search && {
        $or: [
          {
            name: {
              $regex: filter.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
              $options: 'i',
            },
          },
          {
            code: {
              $regex: filter.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
              $options: 'i',
            },
          },
        ],
      }),
    });
    const query = { ...baseQuery, ...statusQuery };
    const rows = await services
      .find(query)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((filter.page - 1) * filter.pageSize)
      .limit(filter.pageSize)
      .toArray();
    const total = await services.countDocuments(query);
    const pauseClause = {
      pauses: {
        $elemMatch: {
          from: { $lte: today },
          $or: [{ through: null }, { through: { $gte: today } }],
        },
      },
    };
    const [portfolioTotal, ended, paused] = await Promise.all([
      services.countDocuments(baseQuery),
      services.countDocuments({ $and: [baseQuery, { status: 'ended' }] }),
      services.countDocuments({
        $and: [baseQuery, pauseClause, { status: { $ne: 'ended' } }],
      }),
    ]);
    const items = await Promise.all(
      rows.map(async (record) => {
        const periods = (record.deliverables ?? []).map((item) =>
          servicePeriod(new Date(), item.frequency),
        );
        const keys = periods.map(({ periodKey }) => periodKey);
        const [schedulePeriods, delivered] = await Promise.all([
          db
            .collection('serviceSchedulePeriods')
            .find({
              serviceId: record._id,
              periodKey: { $in: keys },
              archivedAt: null,
            })
            .toArray(),
          db
            .collection('work')
            .aggregate([
              {
                $match: {
                  serviceId: record._id,
                  servicePeriodKey: { $in: keys },
                  archivedAt: null,
                },
              },
              {
                $group: {
                  _id: '$serviceDeliverableId',
                  total: { $sum: '$units' },
                },
              },
            ])
            .toArray(),
        ]);
        const target = schedulePeriods.reduce(
          (sum, period) => sum + (period.target ?? 0),
          0,
        );
        const units = delivered.reduce((sum, item) => sum + item.total, 0);
        return {
          ...externalView(record),
          currentPeriod: { target, delivered: units },
        };
      }),
    );
    response.json({
      items,
      page: filter.page,
      pageSize: filter.pageSize,
      total,
      summary: {
        total: portfolioTotal,
        active: Math.max(0, portfolioTotal - ended - paused),
        paused,
        ended,
      },
    });
  });
  router.get(
    '/services/portfolio',
    permit('view'),
    async (request, response) => {
      const query = await recordQuery(db, request.auth, module, 'view');
      const now = new Date();
      const today = now.toISOString().slice(0, 10);
      const inSevenDays = new Date(now.getTime() + 7 * 86400000);
      const [records, planCount] = await Promise.all([
        services
          .find(query, {
            projection: {
              _id: 1,
              clientId: 1,
              status: 1,
              pauses: 1,
              deliverables: 1,
            },
          })
          .toArray(),
        templates.countDocuments(active),
      ]);
      const activeRecords = records.filter(
        (record) => record.status !== 'ended' && !pausedNow(record, now),
      );
      const ids = records.map(({ _id }) => _id);
      const [dueSlots, overdueSlots, periods, riskRows] = await Promise.all([
        db
          .collection('serviceScheduleSlots')
          .find(
            {
              serviceId: { $in: ids },
              archivedAt: null,
              status: 'pending',
              dueAt: { $gte: now, $lte: inSevenDays },
            },
            { projection: { _id: 1 } },
          )
          .toArray(),
        db
          .collection('serviceScheduleSlots')
          .find(
            {
              serviceId: { $in: ids },
              archivedAt: null,
              status: 'pending',
              dueAt: { $lt: now },
            },
            { projection: { serviceId: 1 } },
          )
          .toArray(),
        db
          .collection('serviceSchedulePeriods')
          .find(
            {
              serviceId: { $in: ids },
              archivedAt: null,
              periodStart: { $lte: today },
              periodEnd: { $gte: today },
            },
            { projection: { serviceId: 1, periodKey: 1, target: 1 } },
          )
          .toArray(),
        grants(request.auth.role, 'risks', 'view')
          ? db
              .collection('risks')
              .find(
                {
                  scopeType: 'service',
                  scopeId: { $in: ids },
                  archivedAt: null,
                  status: { $in: ['open', 'mitigating'] },
                },
                { projection: { scopeId: 1 } },
              )
              .toArray()
          : Promise.resolve([]),
      ]);
      const currentPeriods = periods.map((period) => ({
        serviceId: period.serviceId,
        periodKey: period.periodKey,
      }));
      const deliveredRows = currentPeriods.length
        ? await db
            .collection('work')
            .aggregate([
              {
                $match: {
                  serviceId: { $in: ids },
                  servicePeriodKey: {
                    $in: [
                      ...new Set(
                        currentPeriods.map(({ periodKey }) => periodKey),
                      ),
                    ],
                  },
                  archivedAt: null,
                },
              },
              { $group: { _id: null, units: { $sum: '$units' } } },
            ])
            .toArray()
        : [];
      const target = periods.reduce(
        (sum, period) => sum + (period.target ?? 0),
        0,
      );
      const delivered = deliveredRows[0]?.units ?? 0;
      const paused = records.filter(
        (record) => record.status !== 'ended' && pausedNow(record, now),
      ).length;
      response.json({
        servicePlans: planCount,
        activeAssignments: activeRecords.length,
        clientsReceiving: new Set(
          activeRecords.map(({ clientId }) => String(clientId)),
        ).size,
        deliverablesDue: dueSlots.length,
        completion: target
          ? Math.min(100, Math.round((delivered / target) * 100))
          : null,
        missed: overdueSlots.length,
        atRisk: grants(request.auth.role, 'risks', 'view')
          ? new Set(riskRows.map(({ scopeId }) => String(scopeId))).size
          : null,
        paused,
      });
    },
  );
  router.get(
    '/services/portfolio/schedule',
    permit('schedule.view'),
    async (request, response) => {
      const query = await recordQuery(
        db,
        request.auth,
        module,
        'schedule.view',
      );
      const records = await services
        .find(query, { projection: { _id: 1 } })
        .toArray();
      const ids = records.map(({ _id }) => _id);
      const periods = await db
        .collection('serviceSchedulePeriods')
        .find({ serviceId: { $in: ids }, archivedAt: null })
        .sort({ periodStart: -1 })
        .limit(1000)
        .toArray();
      const delivered = periods.length
        ? await db
            .collection('work')
            .aggregate([
              {
                $match: {
                  serviceId: { $in: ids },
                  archivedAt: null,
                  servicePeriodKey: {
                    $in: [
                      ...new Set(periods.map(({ periodKey }) => periodKey)),
                    ],
                  },
                },
              },
              {
                $group: {
                  _id: {
                    serviceId: '$serviceId',
                    periodKey: '$servicePeriodKey',
                    deliverableId: '$serviceDeliverableId',
                  },
                  units: { $sum: '$units' },
                },
              },
            ])
            .toArray()
        : [];
      const amounts = new Map(
        delivered.map((item) => [
          `${item._id.serviceId}/${item._id.periodKey}/${item._id.deliverableId}`,
          item.units,
        ]),
      );
      const names = new Map(
        (
          await services
            .find(
              { _id: { $in: ids } },
              { projection: { name: 1, deliverables: 1 } },
            )
            .toArray()
        ).map((service) => [String(service._id), service]),
      );
      response.json(
        periods.map((period) => {
          const service = names.get(String(period.serviceId));
          const deliverable = service?.deliverables?.find(
            (item) =>
              String(item.deliverableId) === String(period.deliverableId),
          );
          const value =
            amounts.get(
              `${period.serviceId}/${period.periodKey}/${period.deliverableId}`,
            ) ?? 0;
          return {
            ...publicRecord(period),
            serviceName: service?.name ?? 'Service',
            deliverableName: deliverable?.name ?? 'Deliverable',
            delivered: value,
            progress: period.target
              ? Math.min(100, Math.round((value / period.target) * 100))
              : 0,
            paceStatus:
              value >= period.target
                ? 'on_track'
                : period.periodEnd < new Date().toISOString().slice(0, 10)
                  ? 'behind'
                  : 'at_risk',
          };
        }),
      );
    },
  );
  router.get('/services/:id', permit('view'), async (request, response) =>
    response.json(externalView(await one(request, 'view'))),
  );
  router.post('/services', permit('create'), async (request, response) => {
    const {
      clientId,
      projectId,
      templateId,
      ownerId,
      deliveryTeamIds,
      priority,
      renewalAt,
      renewalType,
      noticePeriodDays,
      autoRenewal,
      notes,
      ...changes
    } = read(serviceInput, request.body);
    await assertScope(db, request, module, 'create', { clientId, projectId });
    await validateAssignmentTeam(
      request,
      { clientId, projectId },
      ownerId,
      deliveryTeamIds,
    );
    let base;
    if (templateId) {
      if (!grants(request.auth.role, module, 'view'))
        await deny(db, request, module, 'view', templateId);
      base = await loadTemplate(templateId);
    }
    const planned = stableDeliverables(planFrom(base, changes), undefined);
    const record = await insertRecord(db, request, module, module, {
      ...planned,
      clientId,
      projectId,
      templateId,
      ownerId,
      deliveryTeamIds,
      priority,
      renewalAt,
      renewalType,
      noticePeriodDays,
      autoRenewal,
      notes,
      shared: false,
      version: 1,
      status: 'active',
      pauses: [],
    });
    await db.collection('serviceVersions').insertOne({
      serviceId: record._id,
      version: 1,
      clientId,
      projectId: projectId ?? null,
      actorId: request.auth.user._id,
      actorName: request.auth.user.name,
      reason: 'Initial assignment',
      effectiveAt: record.createdAt,
      before: null,
      after: immutableSnapshot(record),
      createdAt: record.createdAt,
    });
    await generateAssignment(record);
    await announce(request, record, true);
    response.status(201).json(externalView(record));
  });
  router.patch('/services/:id', permit('edit'), async (request, response) => {
    const record = await one(request, 'edit');
    const change = read(versionedPlanChanges, request.body);
    if (
      change.playbook &&
      JSON.stringify(change.playbook) !== JSON.stringify(record.playbook) &&
      !grants(request.auth.role, module, 'playbook.edit')
    )
      await deny(db, request, module, 'playbook.edit', record._id);
    const { reason, effectiveAt, ...fields } = change;
    await validateAssignmentTeam(
      request,
      record,
      fields.ownerId ?? record.ownerId,
      fields.deliveryTeamIds ?? record.deliveryTeamIds,
    );
    const saved = await versionChange(request, record, fields, {
      reason,
      effectiveAt,
    });
    await generateAssignment(saved);
    await announce(request, saved);
    response.json(externalView(saved));
  });
  router.get(
    '/services/:id/history',
    permit('history.view'),
    async (request, response) => {
      const record = await one(request, 'history.view');
      const rows = await db
        .collection('serviceVersions')
        .find({ serviceId: record._id })
        .sort({ version: -1 })
        .toArray();
      response.json(rows.map(historyView));
    },
  );
  router.get(
    '/services/:id/activity',
    permit('view'),
    async (request, response) => {
      const record = await one(request, 'view');
      const rows = await db
        .collection('auditLogs')
        .find({
          module,
          recordId: record._id,
          clientId: record.clientId,
          projectId: record.projectId ?? null,
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(100)
        .toArray();
      const actorIds = rows.map(({ actorId }) => actorId).filter(Boolean);
      const actors = new Map(
        (
          await db
            .collection('users')
            .find({ _id: { $in: actorIds } }, { projection: { name: 1 } })
            .toArray()
        ).map(({ _id, name }) => [String(_id), name]),
      );
      response.json(
        rows.map((item) => ({
          ...publicRecord(item),
          actorName: actors.get(String(item.actorId)) ?? 'System',
        })),
      );
    },
  );
  router.get(
    '/services/:id/schedule',
    permit('schedule.view'),
    async (request, response) => {
      const record = await one(request, 'schedule.view');
      const [periods, slots, delivery] = await Promise.all([
        db
          .collection('serviceSchedulePeriods')
          .find({ serviceId: record._id, archivedAt: null })
          .sort({ periodStart: -1 })
          .limit(120)
          .toArray(),
        db
          .collection('serviceScheduleSlots')
          .find({ serviceId: record._id, archivedAt: null })
          .sort({ dueAt: 1 })
          .limit(500)
          .toArray(),
        db
          .collection('work')
          .aggregate([
            { $match: { serviceId: record._id, archivedAt: null } },
            {
              $group: {
                _id: {
                  periodKey: '$servicePeriodKey',
                  deliverableId: '$serviceDeliverableId',
                },
                units: { $sum: '$units' },
              },
            },
          ])
          .toArray(),
      ]);
      const delivered = new Map(
        delivery.map((item) => [
          `${item._id.periodKey}/${item._id.deliverableId}`,
          item.units,
        ]),
      );
      response.json({
        periods: periods.map((period) => ({
          ...publicRecord(period),
          delivered:
            delivered.get(`${period.periodKey}/${period.deliverableId}`) ?? 0,
        })),
        slots: slots.map(publicRecord),
      });
    },
  );
  router.post(
    '/services/:id/pause',
    permit('pause'),
    async (request, response) => {
      const record = await one(request, 'pause');
      const fields = read(pauseInput, request.body);
      const overlaps = (record.pauses ?? []).some((item) => {
        const itemEnd = item.through ?? '9999-12-31';
        const newEnd = fields.through ?? '9999-12-31';
        return fields.from <= itemEnd && item.from <= newEnd;
      });
      if (overlaps)
        throw new HttpError(
          409,
          'Pause dates overlap an existing pause.',
          'PAUSE_OVERLAP',
        );
      const pause = {
        id: new ObjectId(),
        from: fields.from,
        through: fields.through,
        reason: fields.reason,
        effectiveAt: fields.effectiveAt,
        createdBy: request.auth.user._id,
      };
      const saved = await versionChange(
        request,
        record,
        { pauses: [...(record.pauses ?? []), pause] },
        { ...fields, action: 'pause' },
      );
      await cancelFutureJobs(saved._id);
      await stopFutureGenerated(
        saved._id,
        new Date(fields.effectiveAt.toISOString().slice(0, 10)),
      );
      await generateAssignment(saved);
      await announce(request, saved);
      response.json(externalView(saved));
    },
  );
  router.post(
    '/services/:id/resume/:pauseId',
    permit('pause'),
    async (request, response) => {
      const record = await one(request, 'pause');
      const fields = read(reasonInput, request.body);
      const pause = (record.pauses ?? []).find(
        (item) => String(item.id) === request.params.pauseId,
      );
      if (!pause || pause.through)
        throw new HttpError(404, 'Active pause not found.', 'NOT_FOUND');
      const yesterday = new Date(fields.effectiveAt);
      yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      const pauses = record.pauses.map((item) =>
        String(item.id) === request.params.pauseId
          ? {
              ...item,
              through: yesterday.toISOString().slice(0, 10),
              clearedBy: request.auth.user._id,
              clearedAt: fields.effectiveAt,
            }
          : item,
      );
      const saved = await versionChange(
        request,
        record,
        { pauses },
        { ...fields, action: 'resume' },
      );
      await generateAssignment(saved);
      await announce(request, saved);
      response.json(externalView(saved));
    },
  );
  router.post(
    '/services/:id/end',
    permit('edit'),
    async (request, response) => {
      const record = await one(request, 'edit');
      const fields = read(reasonInput, request.body);
      const endDay = fields.effectiveAt.toISOString().slice(0, 10);
      const saved = await versionChange(
        request,
        record,
        { status: 'ended', endsOn: endDay },
        { ...fields, action: 'end' },
      );
      await cancelFutureJobs(saved._id);
      await stopFutureGenerated(
        saved._id,
        new Date(fields.effectiveAt.toISOString().slice(0, 10)),
      );
      await announce(request, saved);
      response.json(externalView(saved));
    },
  );
  router.post(
    '/services/:id/sharing',
    permit('share'),
    async (request, response) => {
      const record = await one(request, 'share');
      const { shared } = read(sharingInput, request.body);
      const saved = await update(services, record, { shared });
      await event(db, request, module, shared ? 'share' : 'unshare', saved);
      response.json(externalView(saved));
    },
  );
  router.delete(
    '/services/:id',
    permit('delete'),
    async (request, response) => {
      const record = await one(request, 'delete');
      const saved = await versionChange(
        request,
        record,
        { status: 'ended', archivedAt: new Date(), shared: false },
        {
          reason: 'Service assignment archived',
          effectiveAt: new Date(),
          action: 'archive',
        },
      );
      await cancelFutureJobs(saved._id);
      await stopFutureGenerated(saved._id);
      response.sendStatus(204);
    },
  );

  router.get(
    '/service-templates',
    permit('view'),
    async (request, response) => {
      const filter = read(templateFilterInput, {
        search: request.query.search,
        page: request.query.page,
        pageSize: request.query.pageSize,
      });
      const query = {
        ...active,
        ...(filter.search && {
          $or: [
            {
              name: {
                $regex: filter.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
                $options: 'i',
              },
            },
            {
              code: {
                $regex: filter.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
                $options: 'i',
              },
            },
          ],
        }),
      };
      if (!Object.hasOwn(request.query, 'page')) {
        const rows = await templates.find(query).sort({ name: 1 }).toArray();
        response.json(rows.map(templateView));
        return;
      }
      const [rows, total] = await Promise.all([
        templates
          .find(query)
          .sort({ name: 1, _id: 1 })
          .skip((filter.page - 1) * filter.pageSize)
          .limit(filter.pageSize)
          .toArray(),
        templates.countDocuments(query),
      ]);
      response.json({
        items: rows.map(templateView),
        page: filter.page,
        pageSize: filter.pageSize,
        total,
      });
    },
  );
  router.get(
    '/service-templates/:id',
    permit('view'),
    async (request, response) =>
      response.json(templateView(await loadTemplate(recordId(request)))),
  );
  router.post(
    '/service-templates',
    permit('create_template'),
    async (request, response) => {
      const fields = planFrom(undefined, read(planChanges, request.body));
      Object.assign(fields, stableDeliverables(fields, undefined));
      await ensureUniqueTemplate(db, fields);
      const record = await insertRecord(
        db,
        request,
        module,
        'serviceTemplates',
        fields,
      );
      response.status(201).json(templateView(record));
    },
  );
  router.put(
    '/service-templates/:id',
    permit('edit_template'),
    async (request, response) => {
      const template = await loadTemplate(recordId(request));
      const fields = stableDeliverables(
        planFrom(template, read(planChanges, request.body)),
        template,
      );
      if (
        fields.playbook &&
        JSON.stringify(fields.playbook) !== JSON.stringify(template.playbook) &&
        !grants(request.auth.role, module, 'playbook.edit')
      )
        await deny(db, request, module, 'playbook.edit', template._id);
      await ensureUniqueTemplate(db, fields, template._id);
      const saved = await update(templates, template, fields);
      await event(db, request, module, 'edit_template', saved);
      response.json(templateView(saved));
    },
  );
  router.get(
    '/service-templates/:id/assignment-preview',
    permit('edit_template'),
    permit('edit'),
    async (request, response) => {
      const template = await loadTemplate(recordId(request));
      const query = await recordQuery(db, request.auth, module, 'edit', {
        templateId: template._id,
      });
      const assigned = await services
        .find(query)
        .sort({ name: 1 })
        .limit(500)
        .toArray();
      const fields = [
        'name',
        'description',
        'category',
        'scope',
        'exclusions',
        'startsOn',
        'endsOn',
        'defaultDurationDays',
        'milestones',
        'frequency',
        'target',
        'evidenceRequired',
        'approval',
        'deliverables',
        'playbook',
      ];
      response.json(
        assigned.map((item) => ({
          id: item._id.toHexString(),
          name: item.name,
          clientId: item.clientId.toHexString(),
          projectId: item.projectId?.toHexString() ?? null,
          changes: fields.filter(
            (field) =>
              JSON.stringify(item[field] ?? null) !==
              JSON.stringify(template[field] ?? null),
          ),
        })),
      );
    },
  );
  router.post(
    '/service-templates/:id/update-assignments',
    permit('edit_template'),
    permit('edit'),
    async (request, response) => {
      const template = await loadTemplate(recordId(request));
      const { reason, effectiveAt } = read(applyTemplateInput, request.body);
      const query = await recordQuery(db, request.auth, module, 'edit', {
        templateId: template._id,
      });
      const assigned = await services.find(query).limit(500).toArray();
      if (
        assigned.some(
          (service) =>
            JSON.stringify(service.playbook) !==
            JSON.stringify(template.playbook),
        ) &&
        !grants(request.auth.role, module, 'playbook.edit')
      )
        await deny(db, request, module, 'playbook.edit', template._id);
      const changed = [];
      for (const service of assigned) {
        const fields = stableDeliverables(planFrom(template), service);
        const saved = await versionChange(request, service, fields, {
          reason,
          effectiveAt,
          action: 'template_update',
        });
        await generateAssignment(saved);
        changed.push(externalView(saved));
      }
      response.json({ updated: changed.length, assignments: changed });
    },
  );
  router.delete(
    '/service-templates/:id',
    permit('archive_template'),
    async (request, response) => {
      const saved = await update(
        templates,
        await loadTemplate(recordId(request)),
        { archivedAt: new Date() },
      );
      await event(db, request, module, 'archive_template', saved);
      response.sendStatus(204);
    },
  );
  return router;
}
