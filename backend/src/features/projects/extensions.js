import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, name, objectId, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { audit } from '../../security/audit.js';
import { assertScope, scopedRecord, sameScope } from '../operations/scope.js';
import { projectEvent, saveProject } from './storage.js';
import { projectModule, projectRecord } from './scope.js';
import { isOverdue, open, summary } from './model.js';
import { calculatePace } from '../operations/work-tracker.js';

const defaultHealthRules = {
  overdueMilestones: { points: 15, cap: 30 },
  overdueTasks: { points: 3, cap: 20 },
  blockedTasks: { points: 5, cap: 15 },
  pendingApprovals: { points: 5, cap: 15, afterDays: 3 },
  timelineGap: { points: 15, gap: 25 },
  thresholds: { green: 80, amber: 50 },
};
const percent = z.number().int().min(0).max(100);
const healthRulesSchema = z
  .strictObject({
    overdueMilestones: z.strictObject({ points: percent, cap: percent }),
    overdueTasks: z.strictObject({ points: percent, cap: percent }),
    blockedTasks: z.strictObject({ points: percent, cap: percent }),
    pendingApprovals: z.strictObject({
      points: percent,
      cap: percent,
      afterDays: z.number().int().min(0).max(365),
    }),
    timelineGap: z.strictObject({ points: percent, gap: percent }),
    thresholds: z.strictObject({ green: percent, amber: percent }),
  })
  .refine((value) => value.thresholds.green > value.thresholds.amber);
const waitingSchema = z
  .strictObject({
    waiting: z.boolean(),
    whatNeeded: z.string().trim().min(1).max(2000).optional(),
    createRequest: z.boolean().default(false),
  })
  .refine((value) => !value.waiting || Boolean(value.whatNeeded));
const templateItem = z.strictObject({
  name,
  description: z.string().trim().max(4000).default(''),
  daysAfterStart: z.number().int().min(0).max(3650).nullable().default(null),
  status: z.enum(['pending', 'in_progress', 'done']).default('pending'),
  shared: z.literal(false).default(false),
});
const templateTask = z.strictObject({
  name,
  description: z.string().trim().max(4000).default(''),
  daysAfterStart: z.number().int().min(0).max(3650).nullable().default(null),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
});
const templateSchema = z.strictObject({
  name,
  description: z.string().trim().max(4000).default(''),
  milestones: z.array(templateItem).max(100).default([]),
  deliverables: z.array(templateItem).max(100).default([]),
  tasks: z.array(templateTask).max(100).default([]),
});
const templatePatch = templateSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0);
const snapKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const DAY = 86_400_000;
const active = { archivedAt: null };

export async function getProjectHealthRules(db) {
  const saved = await db
    .collection('workspaceSettings')
    .findOne({ _id: 'project-health' });
  return { ...defaultHealthRules, ...(saved?.rules ?? {}) };
}

function waitingIntervals(record) {
  const waiting = record?.waitingOnClient ?? record;
  const periods = waiting?.periods ?? [];
  const current = waiting?.active ? [...periods, waiting] : periods;
  return current
    .map(({ askedAt, clearedAt }) => [
      new Date(askedAt).getTime(),
      new Date(clearedAt ?? Date.now()).getTime(),
    ])
    .filter(([start, end]) => Number.isFinite(start) && end > start);
}

function overlapDuration(intervals, start, end) {
  const clipped = intervals
    .map(([a, b]) => [Math.max(a, start), Math.min(b, end)])
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let range = null;
  for (const item of clipped) {
    if (!range) range = item;
    else if (item[0] <= range[1]) range[1] = Math.max(range[1], item[1]);
    else {
      total += range[1] - range[0];
      range = item;
    }
  }
  if (range) total += range[1] - range[0];
  return total;
}

export function waitingDays(record, now = new Date()) {
  return overlapDuration(waitingIntervals(record), 0, now.getTime()) / DAY;
}

export async function projectWaitingDays(db, project, now = new Date()) {
  const tasks = await db
    .collection('tasks')
    .find({ ...active, projectId: project._id })
    .project({ waitingOnClient: 1 })
    .toArray();
  const intervals = [
    ...waitingIntervals(project),
    ...(project.milestones ?? []).flatMap(waitingIntervals),
    ...tasks.flatMap(waitingIntervals),
  ];
  return overlapDuration(intervals, 0, now.getTime()) / DAY;
}

export function overdueSplit(milestone, project, now = new Date()) {
  if (!isOverdue(milestone, now))
    return { overdueDays: 0, ourDelayDays: 0, waitingDays: 0 };
  const start = new Date(milestone.dueAt).getTime();
  const end = now.getTime();
  const intervals = [
    ...waitingIntervals(project),
    ...waitingIntervals(milestone),
  ];
  const waiting = overlapDuration(intervals, start, end) / DAY;
  const overdue = (end - start) / DAY;
  return {
    overdueDays: overdue,
    waitingDays: waiting,
    ourDelayDays: Math.max(0, overdue - waiting),
  };
}

export async function calculateProjectHealth(db, project, now = new Date()) {
  const rules = await getProjectHealthRules(db);
  const [tasks, approvals] = await Promise.all([
    db
      .collection('tasks')
      .find({ ...active, projectId: project._id })
      .toArray(),
    db
      .collection('approvals')
      .find({
        ...active,
        projectId: project._id,
        stage: { $in: ['pending_internal', 'pending_client'] },
      })
      .toArray(),
  ]);
  const overdueMilestones = (project.milestones ?? []).filter(
    (item) => open(item) && isOverdue(item, now),
  ).length;
  const overdueTasks = tasks.filter(
    (task) => task.status !== 'done' && task.dueAt && task.dueAt < now,
  ).length;
  const blockedTasks = tasks.filter((task) => task.status === 'blocked').length;
  const pendingApprovals = approvals.filter(
    (approval) =>
      now - new Date(approval.createdAt) >
      rules.pendingApprovals.afterDays * DAY,
  ).length;
  const penalties = [];
  const add = (key, count, rule, label) => {
    const pointsLost = Math.min(rule.cap, count * rule.points);
    if (pointsLost) penalties.push({ key, label, count, pointsLost });
  };
  add(
    'overdue_milestones',
    overdueMilestones,
    rules.overdueMilestones,
    'Overdue milestones',
  );
  add('overdue_tasks', overdueTasks, rules.overdueTasks, 'Overdue tasks');
  add('blocked_tasks', blockedTasks, rules.blockedTasks, 'Blocked tasks');
  add(
    'pending_approvals',
    pendingApprovals,
    rules.pendingApprovals,
    `Approvals pending longer than ${rules.pendingApprovals.afterDays} days`,
  );
  const pacePeriods = await db
    .collection('serviceSchedulePeriods')
    .find({
      projectId: project._id,
      periodStart: { $lte: now },
      periodEnd: { $gt: now },
      archivedAt: null,
    })
    .toArray();
  let deliveryPacePoints = 0;
  let deliveryPaceCount = 0;
  for (const period of pacePeriods) {
    const pace = await calculatePace(db, period, now);
    if (pace.paceStatus === 'on_track') continue;
    deliveryPaceCount += 1;
    deliveryPacePoints +=
      pace.paceStatus === 'behind'
        ? rules.overdueTasks.points
        : Math.ceil(rules.overdueTasks.points / 2);
  }
  if (deliveryPacePoints > 0)
    penalties.push({
      key: 'delivery_pace',
      label: `${deliveryPaceCount} service delivery period(s) are at risk or behind`,
      count: deliveryPaceCount,
      pointsLost: Math.min(rules.overdueTasks.cap, deliveryPacePoints),
    });
  const start = project.startsAt && new Date(project.startsAt).getTime();
  const due = project.dueAt && new Date(project.dueAt).getTime();
  const elapsedShare =
    start && due && due > start
      ? Math.max(
          0,
          Math.min(100, ((now.getTime() - start) / (due - start)) * 100),
        )
      : 0;
  const progressShare = summary(project, now).percent;
  if (elapsedShare - progressShare > rules.timelineGap.gap)
    penalties.push({
      key: 'timeline_gap',
      label: 'Elapsed time is ahead of progress',
      pointsLost: rules.timelineGap.points,
    });
  const score = Math.max(
    0,
    100 - penalties.reduce((sum, row) => sum + row.pointsLost, 0),
  );
  const status =
    score >= rules.thresholds.green
      ? 'green'
      : score >= rules.thresholds.amber
        ? 'amber'
        : 'red';
  return {
    score,
    status,
    reasons: penalties,
    counts: { overdueMilestones, overdueTasks, blockedTasks, pendingApprovals },
    rules,
  };
}

function weekStart(date) {
  const value = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  value.setUTCDate(value.getUTCDate() - ((value.getUTCDay() + 6) % 7));
  return value;
}

async function createSnapshot(db, project, week, now = new Date()) {
  const tasks = await db
    .collection('tasks')
    .find({ ...active, projectId: project._id })
    .toArray();
  const approvals = await db.collection('approvals').countDocuments({
    ...active,
    projectId: project._id,
    stage: { $in: ['pending_internal', 'pending_client'] },
  });
  const weekEnd = new Date(week.getTime() + 7 * DAY);
  const work = await db
    .collection('work')
    .find({
      ...active,
      projectId: project._id,
      performedAt: { $gte: week, $lt: weekEnd },
    })
    .toArray();
  const upcoming = (project.milestones ?? []).filter(
    (item) =>
      open(item) &&
      item.status !== 'done' &&
      item.dueAt &&
      item.dueAt >= week &&
      item.dueAt < new Date(week.getTime() + 7 * DAY),
  );
  const overdueItems = [
    ...(project.milestones ?? [])
      .filter((item) => open(item) && isOverdue(item, now))
      .map((item) => ({ type: 'milestone', name: item.name })),
    ...tasks
      .filter(
        (item) => item.status !== 'done' && item.dueAt && item.dueAt < now,
      )
      .map((item) => ({ type: 'task', name: item.name })),
  ];
  const snapshot = {
    projectId: project._id,
    clientId: project.clientId,
    weekKey: week.toISOString().slice(0, 10),
    weekStart: week,
    weekEnd,
    progressPercent: summary(project, now).percent,
    milestonesCompleted: (project.milestones ?? []).filter(
      (item) => open(item) && item.status === 'done',
    ).length,
    milestonesUpcoming: upcoming.map(({ _id, name: title, dueAt, status }) => ({
      id: _id,
      name: title,
      dueAt,
      status,
    })),
    overdueItems,
    waitingDays: await projectWaitingDays(db, project, now),
    openApprovals: approvals,
    deliveryFigures: work.reduce((result, item) => {
      const key = item.category ?? 'other';
      result[key] = (result[key] ?? 0) + (item.units ?? 1);
      return result;
    }, {}),
    note: '',
    shared: false,
    publishedAt: null,
    createdAt: now,
  };
  await db
    .collection('projectSnapshots')
    .updateOne(
      { projectId: project._id, weekKey: snapshot.weekKey },
      { $setOnInsert: snapshot },
      { upsert: true },
    );
}

export async function enqueueProjectSnapshots(db, now = new Date()) {
  const week = weekStart(now);
  const weekKey = week.toISOString().slice(0, 10);
  const projects = await db
    .collection('projects')
    .find({ ...active, status: 'active' })
    .project({ _id: 1 })
    .toArray();
  const jobs = db.collection('scheduledJobs');
  for (const project of projects) {
    const key = `project-snapshot/${project._id}/${weekKey}`;
    await jobs.updateOne(
      { _id: key },
      {
        $setOnInsert: {
          type: 'project-weekly-snapshot',
          payload: { projectId: String(project._id), weekKey },
          runAt: week,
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
  return projects.length;
}

export async function deliverProjectSnapshot(db, payload, now = new Date()) {
  const projectId = new ObjectId(payload.projectId);
  const project = await db
    .collection('projects')
    .findOne({ _id: projectId, ...active, status: 'active' });
  if (project)
    await createSnapshot(
      db,
      project,
      new Date(payload.weekKey + 'T00:00:00.000Z'),
      now,
    );
}

function appendWaiting(prior, actor, whatNeeded, now) {
  const periods = prior?.periods ?? [];
  if (prior?.active) return prior;
  return {
    active: true,
    whatNeeded,
    askedById: actor._id,
    askedByName: actor.name,
    askedAt: now,
    periods,
  };
}
function clearWaiting(prior, actor, now) {
  if (!prior?.active) return prior ?? { active: false, periods: [] };
  const periods = [
    ...(prior.periods ?? []),
    {
      whatNeeded: prior.whatNeeded,
      askedById: prior.askedById,
      askedByName: prior.askedByName,
      askedAt: prior.askedAt,
      clearedById: actor._id,
      clearedByName: actor.name,
      clearedAt: now,
    },
  ];
  return {
    ...prior,
    active: false,
    clearedById: actor._id,
    clearedByName: actor.name,
    clearedAt: now,
    periods,
  };
}

async function maybeCreateWaitingRequest(
  db,
  request,
  project,
  waiting,
  scopeKey,
  enabled,
) {
  if (!enabled || waiting.requestId) return waiting;
  if (!grants(request.auth.role, 'requests', 'create'))
    await deny(db, request, 'requests', 'create', project._id);
  const sourceWaitingKey = `waiting/${scopeKey}/${new Date(waiting.askedAt).toISOString()}`;
  const client = await db
    .collection('clients')
    .findOne(
      { _id: project.clientId },
      { projection: { contacts: 1, contactName: 1, contactEmail: 1 } },
    );
  const contact = client?.contacts?.[0];
  const record = {
    _id: new ObjectId(),
    clientId: project.clientId,
    projectId: project._id,
    name: `Client input: ${waiting.whatNeeded.slice(0, 150)}`,
    description: waiting.whatNeeded,
    category: 'Waiting on client',
    priority: 'normal',
    dueAt: null,
    ownerId: null,
    requestedBy: [
      contact?.name ?? client?.contactName,
      contact?.email ?? client?.contactEmail,
    ]
      .filter(Boolean)
      .join(' · '),
    resolution: '',
    status: 'new',
    sourceWaitingKey,
    shared: false,
    archivedAt: null,
    createdBy: request.auth.user._id,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  await assertScope(db, request, 'requests', 'create', record);
  const insertion = await db
    .collection('requests')
    .updateOne(
      { sourceWaitingKey },
      { $setOnInsert: record },
      { upsert: true },
    );
  const linked = await db
    .collection('requests')
    .findOne({ sourceWaitingKey }, { projection: { _id: 1 } });
  if (insertion.upsertedCount)
    await audit(db, request, {
      module: 'requests',
      action: 'create',
      recordId: linked._id,
      clientId: project.clientId,
      projectId: project._id,
    });
  return { ...waiting, requestId: linked._id };
}

export function projectExtensionRoutes(db) {
  const router = Router();
  const permit = (action) => requirePermission(db, projectModule, action);
  const getProject = (request, action) =>
    projectRecord(
      db,
      request,
      action,
      { _id: read(objectId, request.params.id) },
      request.params.id,
    );
  const settingsPermit = (action) =>
    requirePermission(db, 'settings', action, { adminOnly: true });

  router.get(
    '/workspace-settings/project-health',
    settingsPermit('view'),
    async (_req, res) => res.json(await getProjectHealthRules(db)),
  );
  router.put(
    '/workspace-settings/project-health',
    settingsPermit('edit'),
    async (req, res) => {
      const rules = read(healthRulesSchema, req.body);
      await db
        .collection('workspaceSettings')
        .updateOne(
          { _id: 'project-health' },
          { $set: { rules, updatedAt: new Date() } },
          { upsert: true },
        );
      await audit(db, req, {
        module: 'settings',
        action: 'edit_project_health',
        recordId: null,
      });
      res.json(rules);
    },
  );

  router.get(
    '/projects/:id/health',
    permit('health.view'),
    async (req, res) => {
      const project = await getProject(req, 'health.view');
      res.json(await calculateProjectHealth(db, project));
    },
  );

  router.get(
    '/projects/templates',
    permit('templates.view'),
    async (_req, res) => {
      const rows = await db
        .collection('projectTemplates')
        .find({ archivedAt: null })
        .sort({ name: 1 })
        .toArray();
      res.json(rows.map(publicRecord));
    },
  );
  router.post(
    '/projects/templates',
    permit('templates.edit'),
    async (req, res) => {
      const fields = read(templateSchema, req.body);
      const now = new Date();
      const record = {
        ...fields,
        archivedAt: null,
        shared: false,
        createdAt: now,
        updatedAt: now,
        createdBy: req.auth.user._id,
      };
      const result = await db.collection('projectTemplates').insertOne(record);
      await audit(db, req, {
        module: projectModule,
        action: 'template_create',
        recordId: result.insertedId,
      });
      res.status(201).json(publicRecord({ ...record, _id: result.insertedId }));
    },
  );
  router.patch(
    '/projects/templates/:templateId',
    permit('templates.edit'),
    async (req, res) => {
      const templateId = read(objectId, req.params.templateId);
      const fields = read(templatePatch, req.body);
      const updated = await db
        .collection('projectTemplates')
        .findOneAndUpdate(
          { _id: templateId, archivedAt: null },
          { $set: { ...fields, updatedAt: new Date() } },
          { returnDocument: 'after' },
        );
      const record = updated?.value ?? updated;
      if (!record)
        throw new HttpError(404, 'Project template not found.', 'NOT_FOUND');
      await audit(db, req, {
        module: projectModule,
        action: 'template_edit',
        recordId: templateId,
      });
      res.json(publicRecord(record));
    },
  );
  router.delete(
    '/projects/templates/:templateId',
    permit('templates.edit'),
    async (req, res) => {
      const templateId = read(objectId, req.params.templateId);
      const result = await db.collection('projectTemplates').updateOne(
        { _id: templateId, archivedAt: null },
        {
          $set: {
            archivedAt: new Date(),
            archivedBy: req.auth.user._id,
            shared: false,
          },
        },
      );
      if (!result.modifiedCount)
        throw new HttpError(404, 'Project template not found.', 'NOT_FOUND');
      await audit(db, req, {
        module: projectModule,
        action: 'template_archive',
        recordId: templateId,
      });
      res.sendStatus(204);
    },
  );
  router.post(
    '/projects/:id/templates/:templateId/apply',
    permit('edit'),
    permit('templates.view'),
    async (req, res) => {
      const project = await getProject(req, 'edit');
      const templateId = read(objectId, req.params.templateId);
      const template = await db
        .collection('projectTemplates')
        .findOne({ _id: templateId, archivedAt: null });
      if (!template)
        throw new HttpError(404, 'Project template not found.', 'NOT_FOUND');
      if (
        !project.startsAt &&
        [
          ...template.milestones,
          ...template.deliverables,
          ...template.tasks,
        ].some((item) => item.daysAfterStart !== null)
      )
        throw new HttpError(
          400,
          'Set a project start date before applying relative template dates.',
          'TEMPLATE_START_REQUIRED',
        );
      const applications = project.templateApplications ?? [];
      const alreadyApplied = applications.some(
        (item) => String(item.templateId) === String(templateId),
      );
      let saved = project;
      if (!alreadyApplied) {
        const date = (days) =>
          days === null
            ? null
            : new Date(new Date(project.startsAt).getTime() + days * DAY);
        const milestones = template.milestones.map((item) => ({
          ...item,
          _id: new ObjectId(),
          dueAt: date(item.daysAfterStart),
          shared: false,
        }));
        const deliverables = template.deliverables.map((item) => ({
          ...item,
          _id: new ObjectId(),
          dueAt: date(item.daysAfterStart),
          shared: false,
        }));
        saved = await saveProject(db, req, project, {
          milestones: [...(project.milestones ?? []), ...milestones],
          deliverables: [...(project.deliverables ?? []), ...deliverables],
          templateApplications: [
            ...applications,
            { templateId, appliedAt: new Date(), appliedBy: req.auth.user._id },
          ],
        });
        await projectEvent(db, req, saved, 'template_applied', templateId, {
          templateName: template.name,
        });
      }
      const taskCollection = db.collection('tasks');
      for (const [index, task] of template.tasks.entries()) {
        const sourceKey = `${project._id}/${templateId}/${index}`;
        await taskCollection.updateOne(
          { sourceProjectTemplateTaskKey: sourceKey },
          {
            $setOnInsert: {
              ...sameScope(project),
              name: task.name,
              description: task.description,
              dueAt:
                task.daysAfterStart === null
                  ? null
                  : new Date(
                      new Date(project.startsAt).getTime() +
                        task.daysAfterStart * DAY,
                    ),
              priority: task.priority,
              status: 'todo',
              parentId: null,
              assigneeId: null,
              recurrence: 'none',
              recurrencePaused: false,
              dependencies: [],
              extraWork: false,
              archivedAt: null,
              shared: false,
              sourceProjectTemplateTaskKey: sourceKey,
              createdAt: new Date(),
              updatedAt: new Date(),
              createdBy: req.auth.user._id,
            },
          },
          { upsert: true },
        );
      }
      res.json({
        projectId: String(saved._id),
        templateId: String(templateId),
        applied: !alreadyApplied,
      });
    },
  );

  router.post(
    '/projects/:id/waiting',
    permit('waiting.edit'),
    async (req, res) => {
      const project = await getProject(req, 'waiting.edit');
      const input = read(waitingSchema, req.body);
      const now = new Date();
      const next = input.waiting
        ? appendWaiting(
            project.waitingOnClient,
            req.auth.user,
            input.whatNeeded,
            now,
          )
        : clearWaiting(project.waitingOnClient, req.auth.user, now);
      const waiting = input.waiting
        ? await maybeCreateWaitingRequest(
            db,
            req,
            project,
            next,
            `project/${project._id}`,
            input.createRequest,
          )
        : next;
      const saved = await saveProject(db, req, project, {
        waitingOnClient: waiting,
      });
      await projectEvent(
        db,
        req,
        saved,
        input.waiting
          ? 'waiting_on_client_started'
          : 'waiting_on_client_cleared',
        saved._id,
        { whatNeeded: waiting.whatNeeded },
      );
      res.json({
        active: waiting.active,
        waitingOnClient: waiting,
        waitingDays: await projectWaitingDays(db, saved),
      });
    },
  );

  router.post(
    '/projects/:id/milestones/:itemId/waiting',
    permit('waiting.edit'),
    async (req, res) => {
      const project = await getProject(req, 'waiting.edit');
      const itemId = read(objectId, req.params.itemId);
      const input = read(waitingSchema, req.body);
      const item = (project.milestones ?? []).find(
        (row) => row._id.equals(itemId) && open(row),
      );
      if (!item) {
        if (req.auth.user.userType !== 'admin')
          await deny(db, req, 'projects', 'waiting.edit', itemId);
        throw new HttpError(404, 'Project item not found.', 'NOT_FOUND');
      }
      let next = input.waiting
        ? appendWaiting(
            item.waitingOnClient,
            req.auth.user,
            input.whatNeeded,
            new Date(),
          )
        : clearWaiting(item.waitingOnClient, req.auth.user, new Date());
      next = input.waiting
        ? await maybeCreateWaitingRequest(
            db,
            req,
            project,
            next,
            `milestone/${itemId}`,
            input.createRequest,
          )
        : next;
      const saved = await saveProject(db, req, project, {
        milestones: project.milestones.map((row) =>
          row._id.equals(itemId) ? { ...row, waitingOnClient: next } : row,
        ),
      });
      await projectEvent(
        db,
        req,
        saved,
        input.waiting
          ? 'milestone_waiting_started'
          : 'milestone_waiting_cleared',
        itemId,
        { whatNeeded: next.whatNeeded },
      );
      res.json({
        waitingOnClient: next,
        waitingDays: waitingDays(next),
        overdue: overdueSplit({ ...item, waitingOnClient: next }, saved),
      });
    },
  );

  router.post(
    '/tasks/:id/waiting',
    requirePermission(db, 'tasks', 'edit'),
    permit('waiting.edit'),
    async (req, res) => {
      const taskId = read(objectId, req.params.id);
      const task = await scopedRecord(db, req, 'tasks', 'tasks', 'edit', {
        _id: taskId,
      });
      if (!task.projectId)
        throw new HttpError(
          400,
          'Waiting state is available for project tasks.',
          'PROJECT_TASK_REQUIRED',
        );
      const project = await projectRecord(
        db,
        req,
        'waiting.edit',
        { _id: task.projectId, clientId: task.clientId },
        task.projectId,
      );
      const input = read(waitingSchema, req.body);
      let next = input.waiting
        ? appendWaiting(
            task.waitingOnClient,
            req.auth.user,
            input.whatNeeded,
            new Date(),
          )
        : clearWaiting(task.waitingOnClient, req.auth.user, new Date());
      next = input.waiting
        ? await maybeCreateWaitingRequest(
            db,
            req,
            project,
            next,
            `task/${taskId}`,
            input.createRequest,
          )
        : next;
      const updated = await db.collection('tasks').findOneAndUpdate(
        {
          _id: taskId,
          ...active,
          clientId: task.clientId,
          projectId: project._id,
        },
        { $set: { waitingOnClient: next, updatedAt: new Date() } },
        { returnDocument: 'after' },
      );
      const savedTask = updated?.value ?? updated;
      await projectEvent(
        db,
        req,
        project,
        input.waiting ? 'task_waiting_started' : 'task_waiting_cleared',
        taskId,
        { taskName: task.name, whatNeeded: next.whatNeeded },
      );
      res.json({ ...publicRecord(savedTask), waitingDays: waitingDays(next) });
    },
  );

  router.get(
    '/projects/:id/snapshots',
    permit('snapshots.view'),
    async (req, res) => {
      const project = await getProject(req, 'snapshots.view');
      const rows = await db
        .collection('projectSnapshots')
        .find({ projectId: project._id })
        .sort({ weekStart: -1 })
        .limit(100)
        .toArray();
      res.json(
        rows.map((row) => ({
          ...publicRecord(row),
          id: String(row._id),
          shared: row.shared === true,
        })),
      );
    },
  );
  router.patch(
    '/projects/:id/snapshots/:weekKey',
    permit('snapshots.publish'),
    async (req, res) => {
      const project = await getProject(req, 'snapshots.publish');
      const weekKey = read(snapKey, req.params.weekKey);
      const body = read(
        z.strictObject({ note: z.string().trim().max(4000) }),
        req.body,
      );
      const result = await db
        .collection('projectSnapshots')
        .updateOne(
          { projectId: project._id, weekKey, publishedAt: null },
          { $set: { note: body.note, updatedAt: new Date() } },
        );
      if (!result.matchedCount)
        throw new HttpError(
          409,
          'Snapshot is missing or already published.',
          'SNAPSHOT_IMMUTABLE',
        );
      const snapshot = await db
        .collection('projectSnapshots')
        .findOne({ projectId: project._id, weekKey });
      await projectEvent(
        db,
        req,
        project,
        'snapshot_note_changed',
        snapshot._id,
        { weekKey },
      );
      res.json(publicRecord(snapshot));
    },
  );
  router.post(
    '/projects/:id/snapshots/:weekKey/publish',
    permit('snapshots.publish'),
    async (req, res) => {
      const project = await getProject(req, 'snapshots.publish');
      const weekKey = read(snapKey, req.params.weekKey);
      const now = new Date();
      const result = await db.collection('projectSnapshots').findOneAndUpdate(
        { projectId: project._id, weekKey, publishedAt: null },
        {
          $set: {
            publishedAt: now,
            publishedBy: req.auth.user._id,
            shared: true,
          },
        },
        { returnDocument: 'after' },
      );
      const snapshot = result?.value ?? result;
      if (!snapshot)
        throw new HttpError(
          409,
          'Snapshot is missing or already published.',
          'SNAPSHOT_IMMUTABLE',
        );
      await projectEvent(db, req, project, 'snapshot_published', snapshot._id, {
        weekKey,
      });
      res.json(publicRecord(snapshot));
    },
  );
  return router;
}

export const projectHealthDefaults = defaultHealthRules;
