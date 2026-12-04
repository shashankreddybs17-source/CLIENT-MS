import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError, objectId, publicRecord, read } from '../../http.js';
import { requirePermission } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { audit } from '../../security/audit.js';
import {
  active,
  assertScope,
  event,
  recordId,
  recordQuery,
  scopedRecord,
} from './scope.js';
import { stateTargetForRange } from '../services/scheduling.js';
import { defaultWorkCategories } from './settings.js';

const DAY = 86_400_000;
const ZERO_HASH = '0'.repeat(64);
const trackedWorkFields = [
  'name',
  'description',
  'performedAt',
  'hours',
  'units',
  'status',
  'evidenceIds',
  'evidenceItems',
  'serviceId',
  'serviceDeliverableId',
  'servicePeriodKey',
  'taskId',
  'duplicateEvidenceNote',
  'metrics',
];

function canonical(value) {
  if (value instanceof Date) return value.toISOString();
  if (value instanceof ObjectId) return value.toHexString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical(value[key])]),
    );
  return value;
}
const snapshotWork = (record) =>
  canonical(
    Object.fromEntries(
      trackedWorkFields.map((key) => [key, record[key] ?? null]),
    ),
  );
function digest(payload) {
  return createHash('sha256')
    .update(
      payload.prevHash +
        JSON.stringify(
          canonical({
            workId: payload.workId,
            version: payload.version,
            actorId: payload.actorId,
            actorName: payload.actorName,
            createdAt: payload.createdAt,
            reason: payload.reason ?? '',
            before: payload.before,
            after: payload.after,
          }),
        ),
    )
    .digest('hex');
}

export async function appendWorkVersion(
  db,
  request,
  record,
  before,
  reason = '',
) {
  const collection = db.collection('workVersions');
  const previous = await collection
    .find({ workId: record._id })
    .sort({ version: -1 })
    .limit(1)
    .next();
  const payload = {
    workId: record._id,
    version: (previous?.version ?? 0) + 1,
    clientId: record.clientId,
    projectId: record.projectId ?? null,
    actorId: request.auth.user._id,
    actorName: request.auth.user.name,
    createdAt: new Date(),
    reason,
    before: before ? snapshotWork(before) : null,
    after: snapshotWork(record),
    prevHash: previous?.hash ?? ZERO_HASH,
  };
  payload.hash = digest(payload);
  await collection.insertOne(payload);
  return payload;
}

export async function verifyWorkChain(db, record) {
  const versions = await db
    .collection('workVersions')
    .find({ workId: record._id })
    .sort({ version: 1 })
    .toArray();
  let previous = ZERO_HASH;
  for (let index = 0; index < versions.length; index += 1) {
    const item = versions[index];
    if (
      item.version !== index + 1 ||
      item.prevHash !== previous ||
      digest(item) !== item.hash
    )
      return {
        intact: false,
        checked: index,
        versions: versions.length,
        reason: 'Hash chain mismatch at version ' + item.version,
      };
    previous = item.hash;
  }
  const latest = versions.at(-1);
  if (
    latest &&
    JSON.stringify(
      canonical({ ...latest.after, hours: latest.after?.hours ?? null }),
    ) !== JSON.stringify(snapshotWork(record))
  )
    return {
      intact: false,
      checked: versions.length,
      versions: versions.length,
      reason: 'Current work entry does not match the latest version.',
    };
  return {
    intact: true,
    checked: versions.length,
    versions: versions.length,
    hash: latest?.hash ?? null,
  };
}

async function deliveredUnits(db, period) {
  const rows = await db
    .collection('work')
    .aggregate([
      {
        $match: {
          serviceId: period.serviceId,
          serviceDeliverableId: period.deliverableId,
          servicePeriodKey: period.periodKey,
          status: { $in: ['delivered', null] },
          archivedAt: null,
        },
      },
      { $group: { _id: null, units: { $sum: '$units' } } },
    ])
    .toArray();
  return rows[0]?.units ?? 0;
}

export async function calculatePace(db, period, now = new Date(), limits) {
  const service = await db
    .collection('services')
    .findOne({ _id: period.serviceId });
  if (!service)
    return {
      ...publicRecord(period),
      delivered: 0,
      expectedByToday: 0,
      neededPerRemainingDay: 0,
      paceStatus: 'behind',
    };
  const deliverable = (service.deliverables ?? []).find(
    (item) => String(item.deliverableId) === String(period.deliverableId),
  );
  const versions = await db
    .collection('serviceVersions')
    .find({ serviceId: service._id })
    .sort({ version: 1 })
    .toArray();
  const elapsedEnd = new Date(
    Math.max(
      period.periodStart.getTime(),
      Math.min(now.getTime(), period.periodEnd.getTime()),
    ),
  );
  const elapsed =
    elapsedEnd > period.periodStart
      ? stateTargetForRange(service, versions, period.deliverableId, {
          start: period.periodStart,
          end: elapsedEnd,
        })
      : { target: 0, activeMilliseconds: 0 };
  const activeTotal =
    period.activeMilliseconds ?? period.periodEnd - period.periodStart;
  const makeupExpected =
    activeTotal > 0
      ? ((period.makeupTarget ?? 0) * elapsed.activeMilliseconds) / activeTotal
      : 0;
  const expectedByToday = Math.min(
    period.target ?? 0,
    Math.max(0, elapsed.target + makeupExpected),
  );
  const delivered = await deliveredUnits(db, period);
  const trendEnd = new Date(
    Math.min(now.getTime(), period.periodEnd.getTime()),
  );
  const dailyWork = await db
    .collection('work')
    .aggregate([
      {
        $match: {
          serviceId: service._id,
          serviceDeliverableId: period.deliverableId,
          servicePeriodKey: period.periodKey,
          performedAt: { $gte: period.periodStart, $lte: trendEnd },
          status: { $in: ['delivered', null] },
          archivedAt: null,
        },
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: '%Y-%m-%d',
              date: '$performedAt',
              timezone: 'UTC',
            },
          },
          units: { $sum: '$units' },
        },
      },
    ])
    .toArray();
  const unitsByDate = new Map(dailyWork.map((row) => [row._id, row.units]));
  const trend = [];
  let cumulativeDelivered = 0;
  const cursor = new Date(
    Date.UTC(
      period.periodStart.getUTCFullYear(),
      period.periodStart.getUTCMonth(),
      period.periodStart.getUTCDate(),
    ),
  );
  for (let index = 0; cursor < trendEnd && index < 370; index += 1) {
    const date = cursor.toISOString().slice(0, 10);
    cumulativeDelivered += unitsByDate.get(date) ?? 0;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dayEnd = new Date(
      Math.min(
        cursor.getTime(),
        trendEnd.getTime(),
        period.periodEnd.getTime(),
      ),
    );
    const through = stateTargetForRange(
      service,
      versions,
      period.deliverableId,
      { start: period.periodStart, end: dayEnd },
    );
    const makeup =
      activeTotal > 0
        ? ((period.makeupTarget ?? 0) * through.activeMilliseconds) /
          activeTotal
        : 0;
    trend.push({
      date,
      expected:
        Math.round(
          Math.min(period.target ?? 0, through.target + makeup) * 100,
        ) / 100,
      delivered: cumulativeDelivered,
    });
  }
  const remaining = new Date(
    Math.max(now.getTime(), period.periodStart.getTime()),
  );
  const remainingActive =
    remaining < period.periodEnd
      ? stateTargetForRange(service, versions, period.deliverableId, {
          start: remaining,
          end: period.periodEnd,
        }).activeMilliseconds
      : 0;
  const remainingDays = remainingActive / DAY;
  const neededPerRemainingDay =
    remainingDays > 0
      ? Math.max(0, ((period.target ?? 0) - delivered) / remainingDays)
      : delivered >= (period.target ?? 0)
        ? 0
        : null;
  const performance = expectedByToday > 0 ? delivered / expectedByToday : 1;
  const thresholds = limits ??
    (await db.collection('workspaceSettings').findOne({ _id: 'workTracker' }))
      ?.pace ?? { onTrack: 0.9, atRisk: 0.7 };
  const paceStatus =
    performance >= thresholds.onTrack
      ? 'on_track'
      : performance >= thresholds.atRisk
        ? 'at_risk'
        : 'behind';
  return {
    ...publicRecord(period),
    serviceName: service.name,
    deliverableName: deliverable?.name ?? period.name ?? 'Deliverable',
    target: period.target ?? 0,
    delivered,
    trend,
    expectedByToday: Math.round(expectedByToday * 100) / 100,
    neededPerRemainingDay:
      neededPerRemainingDay === null
        ? null
        : Math.round(neededPerRemainingDay * 100) / 100,
    paceStatus,
    progressPercent:
      period.target > 0
        ? Math.min(100, Math.round((delivered / period.target) * 100))
        : 100,
  };
}

function monthBounds(monthKey) {
  const start = new Date(`${monthKey}-01T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}$/.test(monthKey) || !Number.isFinite(start.getTime()))
    throw new HttpError(
      400,
      'Choose a month in YYYY-MM format.',
      'INVALID_PERIOD',
    );
  const end = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1),
  );
  return { start, end };
}

export async function buildScorecard(db, clientId, monthKey, now = new Date()) {
  const { start, end } = monthBounds(monthKey);
  const client = await db
    .collection('clients')
    .findOne({ _id: clientId, archivedAt: null });
  if (!client) throw new HttpError(404, 'Client not found.', 'NOT_FOUND');
  const services = await db
    .collection('services')
    .find({ clientId, archivedAt: null, status: { $ne: 'ended' } })
    .toArray();
  const work = await db
    .collection('work')
    .find({
      clientId,
      archivedAt: null,
      status: { $in: ['delivered', null] },
      performedAt: { $gte: start, $lt: end },
    })
    .toArray();
  const rows = [];
  for (const service of services) {
    for (const item of service.deliverables ?? []) {
      const periods = await db
        .collection('serviceSchedulePeriods')
        .find({
          serviceId: service._id,
          deliverableId: item.deliverableId,
          periodStart: { $lt: end },
          periodEnd: { $gt: start },
          archivedAt: null,
        })
        .toArray();
      const proratedTarget = periods.reduce((total, period) => {
        const overlap = Math.max(
          0,
          Math.min(end.getTime(), period.periodEnd.getTime()) -
            Math.max(start.getTime(), period.periodStart.getTime()),
        );
        return (
          total +
          (period.periodEnd > period.periodStart
            ? ((period.target ?? 0) * overlap) /
              (period.periodEnd - period.periodStart)
            : 0)
        );
      }, 0);
      const entries = work.filter(
        (entry) =>
          String(entry.serviceId) === String(service._id) &&
          String(entry.serviceDeliverableId) === String(item.deliverableId),
      );
      const delivered = entries.reduce(
        (total, entry) => total + (entry.units ?? 0),
        0,
      );
      const percent =
        proratedTarget > 0
          ? Math.round((delivered / proratedTarget) * 100)
          : delivered
            ? 100
            : 0;
      rows.push({
        serviceId: service._id,
        deliverableId: item.deliverableId,
        service: service.name,
        deliverable: item.name,
        frequency: item.frequency,
        target: periods.reduce(
          (sum, period) => sum + (period.baseTarget ?? period.target ?? 0),
          0,
        ),
        proratedTarget: Math.round(proratedTarget * 100) / 100,
        delivered,
        percent,
        status:
          percent >= 90 ? 'on_track' : percent >= 70 ? 'at_risk' : 'behind',
        evidence: entries.flatMap((entry) =>
          (entry.evidenceItems ?? []).map((evidence) => ({
            ...evidence,
            workId: entry._id,
          })),
        ),
      });
    }
  }
  const pauses = services.flatMap((service) =>
    (service.pauses ?? [])
      .filter(
        (pause) =>
          pause.from < end.toISOString().slice(0, 10) &&
          (!pause.through || pause.through >= start.toISOString().slice(0, 10)),
      )
      .map((pause) => ({ service: service.name, ...pause })),
  );
  const changes = await db
    .collection('serviceVersions')
    .find({ clientId, effectiveAt: { $gte: start, $lt: end } })
    .project({ serviceId: 1, version: 1, reason: 1, effectiveAt: 1 })
    .toArray();
  const totals = rows.reduce(
    (sum, row) => ({
      target: sum.target + row.target,
      proratedTarget: sum.proratedTarget + row.proratedTarget,
      delivered: sum.delivered + row.delivered,
    }),
    { target: 0, proratedTarget: 0, delivered: 0 },
  );
  return {
    clientId,
    clientName: client.name,
    monthKey,
    from: start,
    through: new Date(end.getTime() - 1),
    rows,
    totals: {
      ...totals,
      percentage: totals.proratedTarget
        ? Math.round((totals.delivered / totals.proratedTarget) * 100)
        : 0,
    },
    pauseNotes: pauses,
    planChanges: changes,
    note: '',
    published: false,
    shared: false,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function generateScorecard(
  db,
  { clientId, monthKey },
  now = new Date(),
) {
  const id = new ObjectId(clientId);
  const found = await db
    .collection('workScorecards')
    .findOne({ clientId: id, monthKey });
  if (found?.published) return found;
  const scorecard = await buildScorecard(db, id, monthKey, now);
  if (found) {
    return db.collection('workScorecards').findOneAndUpdate(
      { _id: found._id, published: { $ne: true } },
      {
        $set: {
          rows: scorecard.rows,
          totals: scorecard.totals,
          pauseNotes: scorecard.pauseNotes,
          planChanges: scorecard.planChanges,
          updatedAt: now,
        },
      },
      { returnDocument: 'after' },
    );
  }
  try {
    const { insertedId } = await db
      .collection('workScorecards')
      .insertOne(scorecard);
    return { ...scorecard, _id: insertedId };
  } catch (error) {
    if (error.code !== 11000) throw error;
    return db.collection('workScorecards').findOne({ clientId: id, monthKey });
  }
}

export async function enqueueScorecardJobs(db, now = new Date()) {
  const previous = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  );
  const monthKey = previous.toISOString().slice(0, 7);
  const clients = await db
    .collection('clients')
    .find({ archivedAt: null })
    .project({ _id: 1 })
    .toArray();
  const jobs = db.collection('scheduledJobs');
  for (const client of clients) {
    const key = `work-scorecard/${client._id}/${monthKey}`;
    await jobs.updateOne(
      { _id: key },
      {
        $setOnInsert: {
          type: 'work-monthly-scorecard',
          payload: { clientId: String(client._id), monthKey },
          runAt: now,
          status: 'pending',
          attempts: 0,
          maxAttempts: 3,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  }
}

export function workTrackerRoutes(db) {
  const router = Router();
  router.get(
    '/work-tracker/overview',
    requirePermission(db, 'work', 'view'),
    async (request, response) => {
      const filter = read(
        z.strictObject({
          clientId: objectId.optional(),
          projectId: objectId.optional(),
        }),
        request.query,
      );
      let clientId = filter.clientId;
      if (filter.projectId) {
        const project = await db
          .collection('projects')
          .findOne(
            { _id: filter.projectId, archivedAt: null },
            { projection: { clientId: 1 } },
          );
        if (!project)
          throw new HttpError(403, 'Scope is not available.', 'FORBIDDEN');
        clientId ??= project.clientId;
      }
      if (clientId || filter.projectId)
        await assertScope(db, request, 'work', 'view', {
          clientId,
          projectId: filter.projectId ?? null,
        });
      const scopeFilter = {
        ...(clientId && { clientId }),
        ...(filter.projectId && { projectId: filter.projectId }),
      };
      const now = new Date();
      const periodScope = await recordQuery(db, request.auth, 'work', 'view', {
        ...scopeFilter,
        periodStart: { $lte: now },
        periodEnd: { $gt: now },
      });
      const currentPeriods = await db
        .collection('serviceSchedulePeriods')
        .find(periodScope)
        .sort({ periodStart: 1, _id: 1 })
        .limit(1001)
        .toArray();
      const visibleCurrentPeriods = currentPeriods.slice(0, 1000);
      const periodPairs = visibleCurrentPeriods.map((period) => ({
        serviceId: period.serviceId,
        deliverableId: period.deliverableId,
        periodKey: period.periodKey,
      }));
      let scheduled = 0;
      let completed = 0;
      let pending = 0;
      let overdue = 0;
      if (periodPairs.length) {
        const slotScope = await recordQuery(db, request.auth, 'work', 'view', {
          status: { $in: ['pending', 'completed'] },
        });
        slotScope.$and = [...(slotScope.$and ?? []), { $or: periodPairs }];
        const slots = db.collection('serviceScheduleSlots');
        [scheduled, completed, pending, overdue] = await Promise.all([
          slots.countDocuments(slotScope),
          slots.countDocuments({ ...slotScope, status: 'completed' }),
          slots.countDocuments({ ...slotScope, status: 'pending' }),
          slots.countDocuments({
            ...slotScope,
            status: 'pending',
            dueAt: { $lt: now },
          }),
        ]);
      }

      const workScope = await recordQuery(
        db,
        request.auth,
        'work',
        'view',
        scopeFilter,
      );
      const work = db.collection('work');
      const [workEntries, extraWork] = await Promise.all([
        work.countDocuments(workScope),
        work.countDocuments({ ...workScope, extraWork: true }),
      ]);
      let awaitingReview = null;
      if (
        grants(request.auth.role, 'approvals', 'view') &&
        grants(request.auth.role, 'work', 'view')
      ) {
        const approvalScope = await recordQuery(
          db,
          request.auth,
          'approvals',
          'view',
          {
            ...scopeFilter,
            workId: { $ne: null },
            stage: { $in: ['pending_internal', 'pending_client'] },
          },
        );
        awaitingReview = await db
          .collection('approvals')
          .countDocuments(approvalScope);
      }

      const monthStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1),
      );
      const nextMonth = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
      );
      const seriesScope = await recordQuery(db, request.auth, 'work', 'view', {
        ...scopeFilter,
        periodStart: { $gte: monthStart, $lt: nextMonth },
      });
      const periodRows = await db
        .collection('serviceSchedulePeriods')
        .find(seriesScope)
        .sort({ periodStart: 1, _id: 1 })
        .limit(1001)
        .toArray();
      const visibleSeriesPeriods = periodRows.slice(0, 1000);
      const periodKeys = [
        ...new Set(visibleSeriesPeriods.map(({ periodKey }) => periodKey)),
      ];
      const seriesPairs = visibleSeriesPeriods.map((period) => ({
        serviceId: period.serviceId,
        serviceDeliverableId: period.deliverableId,
        servicePeriodKey: period.periodKey,
      }));
      const deliveredByPeriod = new Map();
      if (seriesPairs.length) {
        const seriesWorkScope = await recordQuery(
          db,
          request.auth,
          'work',
          'view',
          { status: { $in: ['delivered', null] } },
        );
        seriesWorkScope.$and = [
          ...(seriesWorkScope.$and ?? []),
          { servicePeriodKey: { $in: periodKeys } },
          { $or: seriesPairs },
        ];
        const deliveries = await work
          .aggregate([
            { $match: seriesWorkScope },
            {
              $group: {
                _id: {
                  serviceId: '$serviceId',
                  deliverableId: '$serviceDeliverableId',
                  periodKey: '$servicePeriodKey',
                },
                units: { $sum: '$units' },
              },
            },
          ])
          .toArray();
        for (const item of deliveries) {
          const key = `${item._id.serviceId}:${item._id.deliverableId}:${item._id.periodKey}`;
          deliveredByPeriod.set(key, item.units);
        }
      }
      const monthMap = new Map();
      for (let offset = 0; offset < 6; offset += 1) {
        const date = new Date(
          Date.UTC(
            monthStart.getUTCFullYear(),
            monthStart.getUTCMonth() + offset,
            1,
          ),
        );
        const key = date.toISOString().slice(0, 7);
        monthMap.set(key, { month: key, planned: 0, completed: 0 });
      }
      for (const period of visibleSeriesPeriods) {
        const month = period.periodStart.toISOString().slice(0, 7);
        const item = monthMap.get(month);
        if (!item) continue;
        item.planned += period.target ?? 0;
        const key = `${period.serviceId}:${period.deliverableId}:${period.periodKey}`;
        item.completed += deliveredByPeriod.get(key) ?? 0;
      }
      response.json({
        counts: {
          scheduled,
          completed,
          pending,
          overdue,
          completionPercent:
            scheduled > 0 ? Math.round((completed / scheduled) * 100) : null,
          awaitingReview,
          workEntries,
          extraWork,
        },
        deliveryPerformance: [...monthMap.values()],
        capped: currentPeriods.length > 1000 || periodRows.length > 1000,
        asOf: now,
      });
    },
  );
  router.get(
    '/work-tracker/categories',
    requirePermission(db, 'work', 'view'),
    async (_request, response) => {
      const settings = await db
        .collection('workspaceSettings')
        .findOne({ _id: 'workTracker' });
      response.json(settings?.categories ?? defaultWorkCategories);
    },
  );
  const scorecards = db.collection('workScorecards');
  const paceInput = z.strictObject({
    periodKey: z.iso.date().optional(),
    frequency: z.enum(['daily', 'weekly', 'monthly']).optional(),
    clientId: objectId.optional(),
    projectId: objectId.optional(),
    serviceId: objectId.optional(),
  });
  const scorecardFilter = z.strictObject({
    clientId: objectId.optional(),
    monthKey: z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .optional(),
  });
  router.get(
    '/work-tracker/pace',
    requirePermission(db, 'work', 'view'),
    async (request, response) => {
      const filter = read(paceInput, request.query);
      const serviceScope = await recordQuery(db, request.auth, 'work', 'view', {
        ...(filter.clientId && { clientId: filter.clientId }),
        ...(filter.projectId && { projectId: filter.projectId }),
        ...(filter.serviceId && { serviceId: filter.serviceId }),
      });
      if (filter.clientId || filter.projectId) {
        const lookup = filter.projectId
          ? await db
              .collection('projects')
              .findOne(
                { _id: filter.projectId, archivedAt: null },
                { projection: { clientId: 1 } },
              )
          : null;
        const scopedClientId = filter.clientId ?? lookup?.clientId;
        if (!scopedClientId)
          throw new HttpError(403, 'Scope is not available.', 'FORBIDDEN');
        await assertScope(db, request, 'work', 'view', {
          clientId: scopedClientId,
          projectId: filter.projectId ?? null,
        });
      }
      const now = new Date();
      const periodQuery = {
        ...serviceScope,
        ...(filter.serviceId && { serviceId: filter.serviceId }),
        archivedAt: null,
        ...(filter.periodKey
          ? { periodKey: filter.periodKey }
          : { periodStart: { $lte: now }, periodEnd: { $gt: now } }),
        ...(filter.frequency && { frequency: filter.frequency }),
      };
      const periods = await db
        .collection('serviceSchedulePeriods')
        .find(periodQuery)
        .sort({ periodStart: 1, clientId: 1 })
        .limit(1000)
        .toArray();
      const items = await Promise.all(
        periods.map((period) => calculatePace(db, period)),
      );
      response.json(items);
    },
  );
  router.get(
    '/work-tracker/scorecards',
    requirePermission(db, 'workTracker', 'scorecard.view'),
    async (request, response) => {
      const filter = read(scorecardFilter, request.query);
      response.json(
        (
          await scorecards
            .find(
              await recordQuery(
                db,
                request.auth,
                'workTracker',
                'scorecard.view',
                { ...filter, archivedAt: null },
              ),
            )
            .sort({ monthKey: -1 })
            .limit(120)
            .toArray()
        ).map(publicRecord),
      );
    },
  );
  router.post(
    '/work-tracker/scorecards/generate',
    requirePermission(db, 'workTracker', 'scorecard.view'),
    async (request, response) => {
      const { clientId, monthKey } = read(
        z.strictObject({
          clientId: objectId,
          monthKey: z.string().regex(/^\d{4}-\d{2}$/),
        }),
        request.body,
      );
      await assertScope(db, request, 'workTracker', 'scorecard.view', {
        clientId,
        projectId: null,
      });
      if (
        !(await db
          .collection('clients')
          .findOne(
            { _id: clientId, archivedAt: null },
            { projection: { _id: 1 } },
          ))
      )
        throw new HttpError(404, 'Client not found.', 'NOT_FOUND');
      const result = await generateScorecard(db, {
        clientId: String(clientId),
        monthKey,
      });
      response.status(result.published ? 200 : 201).json(publicRecord(result));
    },
  );
  const one = (request, action) =>
    scopedRecord(db, request, 'workTracker', 'workScorecards', action, {
      _id: recordId(request),
      archivedAt: null,
    });
  router.get(
    '/work/:id/history',
    requirePermission(db, 'work', 'view'),
    async (request, response) => {
      const record = await scopedRecord(db, request, 'work', 'work', 'view', {
        _id: recordId(request),
        archivedAt: null,
      });
      const versions = await db
        .collection('workVersions')
        .find({ workId: record._id })
        .sort({ version: 1 })
        .toArray();
      response.json(versions.map(publicRecord));
    },
  );
  router.post(
    '/work/:id/verify-history',
    requirePermission(db, 'work', 'view'),
    async (request, response) => {
      const record = await scopedRecord(db, request, 'work', 'work', 'view', {
        _id: recordId(request),
        archivedAt: null,
      });
      response.json(await verifyWorkChain(db, record));
    },
  );
  router.post(
    '/work/:id/void',
    requirePermission(db, 'work', 'edit'),
    async (request, response) => {
      const record = await scopedRecord(db, request, 'work', 'work', 'edit', {
        _id: recordId(request),
        archivedAt: null,
      });
      const { reason } = read(
        z.strictObject({ reason: z.string().trim().min(1).max(2000) }),
        request.body,
      );
      if (record.status === 'void')
        throw new HttpError(
          409,
          'This work entry is already void.',
          'WORK_ALREADY_VOID',
        );
      const review = await db.collection('approvals').findOne({
        workId: record._id,
        stage: { $ne: 'changes_requested' },
        archivedAt: null,
      });
      if (review)
        throw new HttpError(
          409,
          'Work under review or approved cannot be voided.',
          'WORK_IN_REVIEW',
        );
      const now = new Date();
      const saved = await db.collection('work').findOneAndUpdate(
        { _id: record._id, updatedAt: record.updatedAt, ...active },
        {
          $set: {
            status: 'void',
            shared: false,
            voidReason: reason,
            updatedAt: now,
          },
        },
        { returnDocument: 'after' },
      );
      if (!saved)
        throw new HttpError(
          409,
          'Work entry changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await appendWorkVersion(db, request, saved, record, reason);
      await event(db, request, 'work', 'void', saved);
      await audit(db, request, {
        module: 'work',
        action: 'void',
        recordId: saved._id,
        clientId: saved.clientId,
        projectId: saved.projectId ?? null,
        details: { reason },
      });
      response.json(publicRecord(saved));
    },
  );
  router.get(
    '/work-tracker/scorecards/:id',
    requirePermission(db, 'workTracker', 'scorecard.view'),
    async (request, response) =>
      response.json(publicRecord(await one(request, 'scorecard.view'))),
  );
  router.put(
    '/work-tracker/scorecards/:id/note',
    requirePermission(db, 'workTracker', 'scorecard.view'),
    async (request, response) => {
      const current = await one(request, 'scorecard.view');
      if (current.published)
        throw new HttpError(
          409,
          'Published scorecards are immutable.',
          'SCORECARD_IMMUTABLE',
        );
      const { note } = read(
        z.strictObject({ note: z.string().trim().max(4000) }),
        request.body,
      );
      const saved = await scorecards.findOneAndUpdate(
        { _id: current._id, published: { $ne: true } },
        { $set: { note, updatedAt: new Date() } },
        { returnDocument: 'after' },
      );
      await event(db, request, 'workTracker', 'edit_scorecard_note', saved);
      response.json(publicRecord(saved));
    },
  );
  router.post(
    '/work-tracker/scorecards/:id/publish',
    requirePermission(db, 'workTracker', 'scorecard.publish'),
    async (request, response) => {
      const current = await one(request, 'scorecard.publish');
      if (current.published)
        throw new HttpError(
          409,
          'Published scorecards are immutable.',
          'SCORECARD_IMMUTABLE',
        );
      const now = new Date();
      const saved = await scorecards.findOneAndUpdate(
        { _id: current._id, published: { $ne: true } },
        {
          $set: {
            published: true,
            shared: true,
            publishedAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: 'after' },
      );
      if (!saved)
        throw new HttpError(
          409,
          'Scorecard changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'workTracker', 'publish_scorecard', saved);
      response.json(publicRecord(saved));
    },
  );
  router.get(
    '/work-tracker/scorecards/:id/csv',
    requirePermission(db, 'workTracker', 'scorecard.view'),
    async (request, response) => {
      const record = await one(request, 'scorecard.view');
      const cell = (value) =>
        '"' + String(value ?? '').replaceAll('"', '""') + '"';
      const rows = [
        [
          'service',
          'deliverable',
          'frequency',
          'target',
          'prorated target',
          'delivered',
          'percent',
          'status',
        ],
        ...record.rows.map((row) => [
          row.service,
          row.deliverable,
          row.frequency,
          row.target,
          row.proratedTarget,
          row.delivered,
          row.percent,
          row.status,
        ]),
      ];
      response
        .type('text/csv')
        .attachment(`delivery-scorecard-${record.monthKey}.csv`)
        .send(rows.map((row) => row.map(cell).join(',')).join('\r\n'));
    },
  );
  return router;
}
