import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, name, objectId, publicRecord, read } from '../../http.js';
import {
  deny,
  requirePermission,
  scopedQuery,
} from '../../security/authorization.js';
import { audit } from '../../security/audit.js';
import { grants } from '../../security/permissions.js';
import { recordId } from '../operations/scope.js';

const frequencies = ['manual', 'daily', 'weekly', 'monthly', 'quarterly'];
const statuses = ['planned', 'active', 'paused', 'achieved', 'missed'];

function snapshotPeriod(goal, now) {
  const date = new Date(now);
  if (goal.updateFrequency === 'daily') return date.toISOString().slice(0, 10);
  if (goal.updateFrequency === 'weekly') {
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return date.toISOString().slice(0, 10);
  }
  if (goal.updateFrequency === 'quarterly')
    return `${date.getUTCFullYear()}-Q${Math.floor(date.getUTCMonth() / 3) + 1}`;
  return date.toISOString().slice(0, 7);
}
const fieldsSchema = z.strictObject({
  name,
  description: z.string().trim().max(3000).default(''),
  category: z.string().trim().max(80).default(''),
  businessObjective: z.string().trim().max(2000).default(''),
  measurementUnit: z.string().trim().min(1).max(80),
  baselineValue: z.number().finite(),
  targetValue: z.number().finite(),
  currentValue: z.number().finite().optional(),
  direction: z.enum(['increase', 'decrease', 'threshold']),
  thresholdOperator: z.enum(['at_least', 'at_most']).nullable().default(null),
  startDate: z.iso.date(),
  targetDate: z.iso.date(),
  ownerId: objectId.nullable().default(null),
  serviceId: objectId.nullable().default(null),
  projectId: objectId.nullable().default(null),
  dataSource: z.enum(['manual', 'work_tracker']).default('manual'),
  metricName: z.string().trim().max(120).default(''),
  updateFrequency: z.enum(frequencies).default('monthly'),
  status: z.enum(statuses).default('active'),
  reviewNotes: z.string().trim().max(3000).default(''),
});

function progressFor(goal, currentValue) {
  const start = goal.baselineValue;
  const target = goal.targetValue;
  if (
    goal.direction === 'increase' ||
    (goal.direction === 'threshold' && goal.thresholdOperator === 'at_least')
  ) {
    if (target === start) return currentValue >= target ? 100 : 0;
    return Math.max(
      0,
      Math.min(100, ((currentValue - start) / (target - start)) * 100),
    );
  }
  if (
    goal.direction === 'decrease' ||
    (goal.direction === 'threshold' && goal.thresholdOperator === 'at_most')
  ) {
    if (target === start) return currentValue <= target ? 100 : 0;
    return Math.max(
      0,
      Math.min(100, ((start - currentValue) / (start - target)) * 100),
    );
  }
  return 0;
}

async function metricValue(db, goal, now = new Date()) {
  if (goal.dataSource !== 'work_tracker' || !goal.serviceId)
    return goal.currentValue ?? 0;
  const rows = await db
    .collection('work')
    .aggregate([
      {
        $match: {
          clientId: goal.clientId,
          serviceId: goal.serviceId,
          archivedAt: null,
          performedAt: {
            $gte: new Date(goal.startDate + 'T00:00:00.000Z'),
            $lte: now,
          },
          ...(goal.metricName && { name: goal.metricName }),
        },
      },
      { $group: { _id: null, value: { $sum: '$units' } } },
    ])
    .toArray();
  return rows[0]?.value ?? 0;
}

async function present(db, goal, now = new Date()) {
  const currentValue = await metricValue(db, goal, now);
  const progress = progressFor(goal, currentValue);
  const overdue =
    goal.status === 'active' &&
    goal.targetDate < now.toISOString().slice(0, 10) &&
    progress < 100;
  const elapsed = Math.max(
    0,
    Math.min(
      1,
      (now.getTime() - new Date(goal.startDate + 'T00:00:00.000Z').getTime()) /
        Math.max(
          1,
          new Date(goal.targetDate + 'T23:59:59.999Z').getTime() -
            new Date(goal.startDate + 'T00:00:00.000Z').getTime(),
        ),
    ),
  );
  const attention =
    overdue || (goal.status === 'active' && elapsed - progress / 100 > 0.2);
  return {
    ...publicRecord(goal),
    currentValue,
    progress: Math.round(progress),
    progressHistory: (goal.progressHistory ?? []).map((entry) => ({
      ...entry,
      progress: Math.round(progressFor(goal, entry.currentValue)),
    })),
    overdue,
    needsAttention: attention,
    dataSourceLabel:
      goal.dataSource === 'manual'
        ? 'Manual entry'
        : 'Work Tracker delivered units',
  };
}

export function clientSuccessRoutes(db) {
  const router = Router();
  const goals = db.collection('clientGoals');
  const permit = (action) => requirePermission(db, 'clients', action);

  async function scopedClient(req, action) {
    const clientId = recordId(req);
    const query = await scopedQuery(
      db,
      req.auth,
      'clients',
      action,
      '_id',
      undefined,
      {
        _id: clientId,
        archivedAt: null,
      },
    );
    const client = await db.collection('clients').findOne(query);
    if (client) return client;
    if (req.auth.user.userType !== 'admin')
      await deny(db, req, 'clients', action, clientId);
    throw new HttpError(404, 'Client not found.', 'NOT_FOUND');
  }

  async function validateLinks(req, client, value) {
    if (value.ownerId) {
      const [assignment, owner] = await Promise.all([
        db.collection('assignments').findOne({
          clientId: client._id,
          projectId: null,
          userId: value.ownerId,
        }),
        db
          .collection('users')
          .findOne({ _id: value.ownerId, status: 'active', userType: 'staff' }),
      ]);
      if (!assignment || !owner)
        throw new HttpError(
          400,
          'Choose active staff assigned to this client.',
          'INVALID_OWNER',
        );
    }
    if (value.serviceId) {
      if (!grants(req.auth.role, 'services', 'view'))
        await deny(db, req, 'services', 'view', value.serviceId);
      const service = await db.collection('services').findOne({
        _id: value.serviceId,
        clientId: client._id,
        archivedAt: null,
      });
      if (!service)
        throw new HttpError(
          400,
          'Choose an active service assigned to this client.',
          'INVALID_SERVICE',
        );
    }
    if (value.projectId) {
      if (!grants(req.auth.role, 'projects', 'view'))
        await deny(db, req, 'projects', 'view', value.projectId);
      const projectQuery = await scopedQuery(
        db,
        req.auth,
        'projects',
        'view',
        'clientId',
        '_id',
        {
          _id: value.projectId,
          clientId: client._id,
          archivedAt: null,
        },
      );
      if (!(await db.collection('projects').findOne(projectQuery))) {
        if (req.auth.user.userType !== 'admin')
          await deny(db, req, 'projects', 'view', value.projectId);
        throw new HttpError(
          400,
          'Choose an active project for this client.',
          'INVALID_PROJECT',
        );
      }
    }
    if (
      value.dataSource === 'work_tracker' &&
      (!value.serviceId || !value.metricName)
    )
      throw new HttpError(
        400,
        'Work Tracker goals need a linked service and deliverable name.',
        'WORK_TRACKER_SOURCE_REQUIRED',
      );
    if (
      value.dataSource === 'work_tracker' &&
      !grants(req.auth.role, 'workTracker', 'view') &&
      !grants(req.auth.role, 'work', 'view')
    )
      await deny(db, req, 'workTracker', 'view', value.serviceId);
    if (value.direction === 'threshold' && !value.thresholdOperator)
      throw new HttpError(
        400,
        'Choose whether the threshold must be met or stayed below.',
        'THRESHOLD_OPERATOR_REQUIRED',
      );
    if (value.startDate > value.targetDate)
      throw new HttpError(
        400,
        'Target date cannot be before the start date.',
        'INVALID_GOAL_DATES',
      );
  }

  router.get('/clients/:id/goals', permit('goals.view'), async (req, res) => {
    const client = await scopedClient(req, 'goals.view');
    const rows = await goals
      .find({ clientId: client._id, archivedAt: null })
      .sort({ targetDate: 1, createdAt: -1 })
      .toArray();
    res.json(await Promise.all(rows.map((goal) => present(db, goal))));
  });

  router.post('/clients/:id/goals', permit('goals.edit'), async (req, res) => {
    const client = await scopedClient(req, 'goals.edit');
    const fields = read(fieldsSchema, req.body);
    await validateLinks(req, client, fields);
    const now = new Date();
    const record = {
      ...fields,
      currentValue:
        fields.dataSource === 'manual'
          ? (fields.currentValue ?? fields.baselineValue)
          : 0,
      _id: new ObjectId(),
      clientId: client._id,
      shared: false,
      archivedAt: null,
      createdBy: req.auth.user._id,
      createdAt: now,
      updatedAt: now,
      progressHistory: [
        {
          currentValue:
            fields.dataSource === 'manual'
              ? (fields.currentValue ?? fields.baselineValue)
              : 0,
          note: fields.reviewNotes,
          source: fields.dataSource,
          periodKey: snapshotPeriod(fields, now),
          actorId: req.auth.user._id,
          at: now,
        },
      ],
      revision: 1,
    };
    if (record.dataSource === 'work_tracker')
      record.currentValue = await metricValue(db, record, now);
    record.progressHistory[0].currentValue = record.currentValue;
    record.progressHistory[0].progress = Math.round(
      progressFor(record, record.currentValue),
    );
    await goals.insertOne(record);
    await audit(db, req, {
      module: 'clients',
      action: 'goal_create',
      recordId: record._id,
      clientId: client._id,
      details: { name: record.name, dataSource: record.dataSource },
    });
    res.status(201).json(await present(db, record, now));
  });

  router.patch(
    '/clients/:id/goals/:goalId',
    permit('goals.edit'),
    async (req, res) => {
      const client = await scopedClient(req, 'goals.edit');
      const goalId = read(objectId, req.params.goalId);
      const changes = read(fieldsSchema.partial(), req.body);
      const current = await goals.findOne({
        _id: goalId,
        clientId: client._id,
        archivedAt: null,
      });
      if (!current) throw new HttpError(404, 'Goal not found.', 'NOT_FOUND');
      const next = { ...current, ...changes };
      await validateLinks(req, client, next);
      const now = new Date();
      if (next.dataSource === 'work_tracker')
        next.currentValue = await metricValue(db, next, now);
      const valueChanged =
        changes.currentValue !== undefined ||
        changes.dataSource !== undefined ||
        changes.metricName !== undefined ||
        changes.serviceId !== undefined;
      const progressHistory = valueChanged
        ? [
            ...(current.progressHistory ?? []),
            {
              currentValue: next.currentValue,
              progress: Math.round(progressFor(next, next.currentValue)),
              ...(next.dataSource === 'work_tracker' && {
                periodKey: snapshotPeriod(next, now),
              }),
              note: changes.reviewNotes ?? current.reviewNotes,
              source: next.dataSource,
              actorId: req.auth.user._id,
              at: now,
            },
          ]
        : current.progressHistory;
      const updated = await goals.findOneAndUpdate(
        {
          _id: goalId,
          clientId: client._id,
          archivedAt: null,
          revision: current.revision,
        },
        {
          $set: {
            ...changes,
            currentValue: next.currentValue,
            progressHistory,
            updatedAt: now,
            revision: current.revision + 1,
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated)
        throw new HttpError(
          409,
          'Goal changed; refresh and try again.',
          'GOAL_CHANGED',
        );
      await audit(db, req, {
        module: 'clients',
        action: valueChanged ? 'goal_progress_update' : 'goal_edit',
        recordId: goalId,
        clientId: client._id,
        details: { changedFields: Object.keys(changes) },
      });
      res.json(await present(db, updated, now));
    },
  );

  router.delete(
    '/clients/:id/goals/:goalId',
    permit('goals.edit'),
    async (req, res) => {
      const client = await scopedClient(req, 'goals.edit');
      const goalId = read(objectId, req.params.goalId);
      const now = new Date();
      const result = await goals.updateOne(
        { _id: goalId, clientId: client._id, archivedAt: null },
        { $set: { archivedAt: now, shared: false, updatedAt: now } },
      );
      if (!result.modifiedCount)
        throw new HttpError(404, 'Goal not found.', 'NOT_FOUND');
      await audit(db, req, {
        module: 'clients',
        action: 'goal_archive',
        recordId: goalId,
        clientId: client._id,
        details: {},
      });
      res.sendStatus(204);
    },
  );

  return router;
}

export async function enqueueClientGoalSnapshots(db, now = new Date()) {
  const activeGoals = await db
    .collection('clientGoals')
    .find({
      archivedAt: null,
      status: 'active',
      dataSource: 'work_tracker',
      updateFrequency: { $in: ['daily', 'weekly', 'monthly', 'quarterly'] },
      targetDate: { $gte: now.toISOString().slice(0, 10) },
    })
    .limit(1000)
    .toArray();
  const jobs = db.collection('scheduledJobs');
  let queued = 0;
  for (const goal of activeGoals) {
    const periodKey = snapshotPeriod(goal, now);
    if (goal.progressHistory?.some((entry) => entry.periodKey === periodKey))
      continue;
    const key = `client-goal-progress/${goal._id}/${periodKey}`;
    const result = await jobs.updateOne(
      { _id: key },
      {
        $setOnInsert: {
          type: 'client-goal-progress',
          payload: { goalId: String(goal._id), periodKey },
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
    queued += result.upsertedCount;
  }
  return queued;
}

export async function deliverClientGoalSnapshot(db, payload, now = new Date()) {
  const goal = await db.collection('clientGoals').findOne({
    _id: new ObjectId(payload.goalId),
    archivedAt: null,
    status: 'active',
    dataSource: 'work_tracker',
  });
  if (
    !goal ||
    goal.progressHistory?.some((entry) => entry.periodKey === payload.periodKey)
  )
    return;
  const currentValue = await metricValue(db, goal, now);
  const snapshot = {
    currentValue,
    progress: Math.round(progressFor(goal, currentValue)),
    note: goal.reviewNotes,
    source: 'work_tracker',
    periodKey: payload.periodKey,
    actorId: null,
    at: now,
  };
  const result = await db.collection('clientGoals').updateOne(
    {
      _id: goal._id,
      archivedAt: null,
      status: 'active',
      'progressHistory.periodKey': { $ne: payload.periodKey },
    },
    {
      $set: { currentValue, updatedAt: now },
      $push: { progressHistory: snapshot },
    },
  );
  return result.modifiedCount === 1;
}
