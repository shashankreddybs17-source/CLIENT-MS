import { Router } from 'express';
import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { HttpError, objectId, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { audit } from '../../security/audit.js';
import {
  active,
  assertScope,
  assignedUser,
  event,
  recordId,
  recordQuery,
  sameScope,
  scopedRecord,
} from './scope.js';

const timeInput = z.strictObject({
  minutes: z.number().int().min(1).max(1440).optional(),
  note: z.string().trim().max(2000).default(''),
  startedAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
});

export function taskExtensionRoutes(db) {
  const router = Router();
  const tasks = db.collection('tasks');
  const times = db.collection('taskTimeEntries');
  const comments = db.collection('taskComments');
  const task = (request, action) =>
    scopedRecord(db, request, 'tasks', 'tasks', action, {
      _id: recordId(request),
      ...active,
    });
  const manager = (request) =>
    request.auth.user.userType === 'admin' ||
    grants(request.auth.role, 'tasks', 'time.view_all');

  router.get(
    '/tasks/workload',
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const filter = read(
        z.strictObject({
          assigneeId: objectId,
          clientId: objectId,
          projectId: objectId.nullable().optional(),
        }),
        request.query,
      );
      const scope = {
        clientId: filter.clientId,
        projectId: filter.projectId ?? null,
      };
      await assertScope(db, request, 'tasks', 'view', scope);
      const assignee = await db.collection('users').findOne(
        {
          _id: filter.assigneeId,
          status: 'active',
          userType: { $in: ['admin', 'staff'] },
        },
        { projection: { _id: 1 } },
      );
      if (
        !assignee ||
        (assignee._id.toString() !== request.auth.user._id.toString() &&
          !manager(request))
      )
        await deny(db, request, 'tasks', 'view');
      const now = new Date();
      const end = new Date(now.getTime() + 7 * 86_400_000);
      const query = await recordQuery(db, request.auth, 'tasks', 'view', {
        ...scope,
        assigneeId: filter.assigneeId,
        ...active,
      });
      const [open, overdue, dueNext7, settings] = await Promise.all([
        tasks.countDocuments({ ...query, status: { $ne: 'done' } }),
        tasks.countDocuments({
          ...query,
          status: { $ne: 'done' },
          dueAt: { $lt: now },
        }),
        tasks.countDocuments({
          ...query,
          status: { $ne: 'done' },
          dueAt: { $gte: now, $lte: end },
        }),
        db.collection('workspaceSettings').findOne({ _id: 'workTracker' }),
      ]);
      const limits = settings?.workload ?? { openLimit: 15, overdueLimit: 3 };
      response.json({
        assigneeId: filter.assigneeId,
        ...scope,
        open,
        overdue,
        dueNext7,
        limits,
        warnings: {
          open: open > limits.openLimit,
          overdue: overdue > limits.overdueLimit,
        },
      });
    },
  );

  router.get(
    '/tasks/:id/time',
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const record = await task(request, 'view');
      const own = {
        taskId: record._id,
        ...sameScope(record),
        ...(!manager(request) && { userId: request.auth.user._id }),
      };
      const entries = await times
        .find(own)
        .sort({ startedAt: -1 })
        .limit(500)
        .toArray();
      const all = manager(request)
        ? entries
        : await times
            .find({ taskId: record._id, ...sameScope(record) })
            .toArray();
      const actualMinutes = all.reduce(
        (total, entry) =>
          total +
          (entry.minutes ??
            (entry.running
              ? Math.max(0, Math.floor((Date.now() - entry.startedAt) / 60_000))
              : 0)),
        0,
      );
      response.json({
        entries: entries.map(publicRecord),
        estimateMinutes: record.estimateMinutes ?? null,
        actualMinutes,
      });
    },
  );

  router.post(
    '/tasks/:id/time',
    requirePermission(db, 'tasks', 'time.edit'),
    async (request, response) => {
      const record = await task(request, 'view');
      const fields = read(timeInput, request.body);
      if (!fields.minutes)
        throw new HttpError(
          400,
          'Manual time requires minutes.',
          'INVALID_TIME',
        );
      if (
        !record.assigneeId ||
        !record.assigneeId.equals(request.auth.user._id)
      )
        await deny(db, request, 'tasks', 'time.edit', record._id);
      const startedAt = fields.startedAt ?? new Date();
      if (startedAt > new Date())
        throw new HttpError(
          400,
          'Time cannot be logged in the future.',
          'INVALID_TIME',
        );
      const entry = {
        taskId: record._id,
        ...sameScope(record),
        userId: request.auth.user._id,
        userName: request.auth.user.name,
        startedAt,
        stoppedAt: new Date(startedAt.getTime() + fields.minutes * 60_000),
        minutes: fields.minutes,
        note: fields.note,
        running: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const { insertedId } = await times.insertOne(entry);
      const saved = { ...entry, _id: insertedId };
      await event(db, request, 'tasks', 'time_create', record);
      response.status(201).json(publicRecord(saved));
    },
  );

  router.post(
    '/tasks/:id/time/start',
    requirePermission(db, 'tasks', 'time.edit'),
    async (request, response) => {
      const record = await task(request, 'view');
      if (
        !record.assigneeId ||
        !record.assigneeId.equals(request.auth.user._id)
      )
        await deny(db, request, 'tasks', 'time.edit', record._id);
      const fields = read(
        z.strictObject({ note: z.string().trim().max(2000).default('') }),
        request.body,
      );
      const entry = {
        taskId: record._id,
        ...sameScope(record),
        userId: request.auth.user._id,
        userName: request.auth.user.name,
        startedAt: new Date(),
        stoppedAt: null,
        minutes: null,
        note: fields.note,
        running: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      try {
        const { insertedId } = await times.insertOne(entry);
        const saved = { ...entry, _id: insertedId };
        await event(db, request, 'tasks', 'time_start', record);
        return response.status(201).json(publicRecord(saved));
      } catch (error) {
        if (error.code === 11000)
          throw new HttpError(
            409,
            'A timer is already running for this task and user.',
            'TIMER_RUNNING',
          );
        throw error;
      }
    },
  );

  router.post(
    '/tasks/:id/time/:entryId/stop',
    requirePermission(db, 'tasks', 'time.edit'),
    async (request, response) => {
      const record = await task(request, 'view');
      const entryId = read(objectId, request.params.entryId);
      const entry = await times.findOne({
        _id: entryId,
        taskId: record._id,
        ...sameScope(record),
      });
      if (!entry)
        throw new HttpError(404, 'Time entry not found.', 'NOT_FOUND');
      if (
        String(entry.userId) !== String(request.auth.user._id) &&
        !manager(request)
      )
        await deny(db, request, 'tasks', 'time.edit', entryId);
      if (!entry.running)
        throw new HttpError(
          409,
          'This timer has already stopped.',
          'TIMER_STOPPED',
        );
      const stoppedAt = new Date();
      const minutes = Math.max(
        1,
        Math.ceil((stoppedAt - entry.startedAt) / 60_000),
      );
      const saved = await times.findOneAndUpdate(
        { _id: entryId, running: true },
        { $set: { stoppedAt, minutes, running: false, updatedAt: stoppedAt } },
        { returnDocument: 'after' },
      );
      if (!saved)
        throw new HttpError(
          409,
          'Timer changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'tasks', 'time_stop', record);
      response.json(publicRecord(saved));
    },
  );

  router.patch(
    '/tasks/:id/time/:entryId',
    requirePermission(db, 'tasks', 'time.edit'),
    async (request, response) => {
      const record = await task(request, 'view');
      const entryId = read(objectId, request.params.entryId);
      const entry = await times.findOne({
        _id: entryId,
        taskId: record._id,
        ...sameScope(record),
      });
      if (!entry)
        throw new HttpError(404, 'Time entry not found.', 'NOT_FOUND');
      if (
        String(entry.userId) !== String(request.auth.user._id) &&
        !manager(request)
      )
        await deny(db, request, 'tasks', 'time.edit', entryId);
      const fields = read(
        z
          .strictObject({
            minutes: z.number().int().min(1).max(1440).optional(),
            note: z.string().trim().max(2000).optional(),
          })
          .refine((value) => Object.keys(value).length > 0),
        request.body,
      );
      if (entry.running)
        throw new HttpError(
          409,
          'Stop a running timer before editing it.',
          'TIMER_RUNNING',
        );
      const saved = await times.findOneAndUpdate(
        { _id: entryId, updatedAt: entry.updatedAt },
        { $set: { ...fields, updatedAt: new Date() } },
        { returnDocument: 'after' },
      );
      if (!saved)
        throw new HttpError(
          409,
          'Time entry changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'tasks', 'time_edit', record);
      await audit(db, request, {
        module: 'tasks',
        action: 'time_edit',
        recordId: record._id,
        ...sameScope(record),
        details: { entryId, changed: Object.keys(fields) },
      });
      response.json(publicRecord(saved));
    },
  );

  router.get(
    '/task-time/summary',
    requirePermission(db, 'tasks', 'time.view_all'),
    async (request, response) => {
      const filter = read(
        z.strictObject({
          clientId: objectId,
          projectId: objectId.nullable().optional(),
        }),
        request.query,
      );
      await assertScope(db, request, 'tasks', 'time.view_all', filter);
      const visible = await recordQuery(db, request.auth, 'tasks', 'view', {
        ...filter,
        ...active,
      });
      const rows = await tasks
        .find(visible)
        .project({
          _id: 1,
          name: 1,
          estimateMinutes: 1,
          clientId: 1,
          projectId: 1,
        })
        .toArray();
      const ids = rows.map(({ _id }) => _id);
      const entries = await times.find({ taskId: { $in: ids } }).toArray();
      const actual = new Map();
      for (const entry of entries) {
        const minutes =
          entry.minutes ??
          (entry.running
            ? Math.max(
                1,
                Math.ceil((Date.now() - entry.startedAt.getTime()) / 60_000),
              )
            : 0);
        actual.set(
          String(entry.taskId),
          (actual.get(String(entry.taskId)) ?? 0) + minutes,
        );
      }
      const items = rows.map((item) => ({
        ...publicRecord(item),
        actualMinutes: actual.get(String(item._id)) ?? 0,
      }));
      response.json({
        items,
        estimateMinutes: items.reduce(
          (sum, item) => sum + (item.estimateMinutes ?? 0),
          0,
        ),
        actualMinutes: items.reduce((sum, item) => sum + item.actualMinutes, 0),
      });
    },
  );

  router.get(
    '/tasks/:id/source',
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const record = await task(request, 'view');
      if (!record.sourceType || !record.sourceId) return response.json(null);
      const collectionByType = {
        message: 'chatMessages',
        request: 'requests',
        meeting_action: 'meetings',
        approval_change: 'approvals',
      };
      const collection = collectionByType[record.sourceType];
      if (!collection)
        return response.json({
          type: record.sourceType,
          id: record.sourceId,
          label: 'Manual task',
        });
      const source = await scopedRecord(
        db,
        request,
        record.sourceType === 'message'
          ? 'messages'
          : record.sourceType === 'request'
            ? 'requests'
            : record.sourceType === 'meeting_action'
              ? 'meetings'
              : 'approvals',
        collection,
        'view',
        { _id: record.sourceId, ...sameScope(record) },
      );
      response.json({
        type: record.sourceType,
        id: record.sourceId,
        linkId:
          record.sourceType === 'message' ? source.groupId : record.sourceId,
        label: source.name ?? source.body ?? record.sourceType,
        itemKey: record.sourceItemKey ?? null,
      });
    },
  );

  router.get(
    '/tasks/:id/activity',
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const record = await task(request, 'view');
      const items = await db
        .collection('auditLogs')
        .find({ module: 'tasks', recordId: record._id })
        .sort({ _id: 1 })
        .limit(500)
        .toArray();
      const actors = await db
        .collection('users')
        .find(
          { _id: { $in: items.map(({ actorId }) => actorId).filter(Boolean) } },
          { projection: { name: 1 } },
        )
        .toArray();
      const names = new Map(
        actors.map((user) => [String(user._id), user.name]),
      );
      response.json(
        items.map((item) =>
          publicRecord({
            ...item,
            actorName: names.get(String(item.actorId)) ?? null,
          }),
        ),
      );
    },
  );

  router.get(
    '/tasks/:id/comments',
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const record = await task(request, 'view');
      const rows = await comments
        .find({ taskId: record._id, ...sameScope(record), archivedAt: null })
        .sort({ createdAt: -1, _id: -1 })
        .limit(200)
        .toArray();
      response.json(rows.map(publicRecord));
    },
  );
  router.post(
    '/tasks/:id/comments',
    requirePermission(db, 'tasks', 'comment'),
    async (request, response) => {
      const record = await task(request, 'view');
      const { body } = read(
        z.strictObject({ body: z.string().trim().min(1).max(4000) }),
        request.body,
      );
      const now = new Date();
      const comment = {
        _id: new ObjectId(),
        taskId: record._id,
        ...sameScope(record),
        body,
        authorId: request.auth.user._id,
        authorName: request.auth.user.name,
        shared: false,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
      };
      await comments.insertOne(comment);
      await event(db, request, 'tasks', 'comment', record);
      response.status(201).json(publicRecord(comment));
    },
  );
  router.post(
    '/tasks/:id/follow',
    requirePermission(db, 'tasks', 'follow'),
    async (request, response) => {
      const record = await task(request, 'view');
      await tasks.updateOne(
        { _id: record._id, ...sameScope(record), ...active },
        {
          $addToSet: { followerIds: request.auth.user._id },
          $set: { updatedAt: new Date() },
        },
      );
      await event(db, request, 'tasks', 'follow', record);
      response.json({
        followerIds: [
          ...new Set([
            ...(record.followerIds ?? []).map(String),
            String(request.auth.user._id),
          ]),
        ],
      });
    },
  );
  router.delete(
    '/tasks/:id/follow',
    requirePermission(db, 'tasks', 'follow'),
    async (request, response) => {
      const record = await task(request, 'view');
      await tasks.updateOne(
        { _id: record._id, ...sameScope(record), ...active },
        {
          $pull: { followerIds: request.auth.user._id },
          $set: { updatedAt: new Date() },
        },
      );
      await event(db, request, 'tasks', 'unfollow', record);
      response.sendStatus(204);
    },
  );

  async function messageSource(request, action) {
    const messageId = read(objectId, request.params.id);
    const message = await db
      .collection('chatMessages')
      .findOne({ _id: messageId });
    if (!message) {
      if (request.auth.user.userType !== 'admin')
        await deny(db, request, 'messages', action, messageId);
      throw new HttpError(404, 'Message not found.', 'NOT_FOUND');
    }
    const membership =
      request.auth.user.userType === 'admin'
        ? {}
        : { participantIds: request.auth.user._id };
    const group = await scopedRecord(
      db,
      request,
      'messages',
      'groupChats',
      action,
      { _id: message.groupId, ...membership, ...sameScope(message) },
    );
    return { message, group };
  }
  router.get(
    '/messages/:id/tasks',
    requirePermission(db, 'messages', 'view'),
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const groupId = read(objectId, request.params.id);
      const membership =
        request.auth.user.userType === 'admin'
          ? {}
          : { participantIds: request.auth.user._id };
      const group = await scopedRecord(
        db,
        request,
        'messages',
        'groupChats',
        'view',
        { _id: groupId, ...membership, ...active },
      );
      const messageIds = await db
        .collection('chatMessages')
        .distinct('_id', { groupId: group._id });
      const query = await recordQuery(db, request.auth, 'tasks', 'view', {
        sourceType: 'message',
        sourceId: { $in: messageIds },
        ...active,
      });
      response.json(
        (await tasks.find(query).sort({ createdAt: -1 }).toArray()).map(
          publicRecord,
        ),
      );
    },
  );
  router.get(
    '/requests/:id/tasks',
    requirePermission(db, 'requests', 'view'),
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const source = await scopedRecord(
        db,
        request,
        'requests',
        'requests',
        'view',
        { _id: recordId(request), ...active },
      );
      const query = await recordQuery(db, request.auth, 'tasks', 'view', {
        sourceType: 'request',
        sourceId: source._id,
        ...active,
      });
      response.json(
        (await tasks.find(query).sort({ createdAt: -1 }).toArray()).map(
          publicRecord,
        ),
      );
    },
  );
  router.get(
    '/meetings/:id/tasks',
    requirePermission(db, 'meetings', 'view'),
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const source = await scopedRecord(
        db,
        request,
        'meetings',
        'meetings',
        'view',
        { _id: recordId(request), ...active },
      );
      const query = await recordQuery(db, request.auth, 'tasks', 'view', {
        sourceType: 'meeting_action',
        sourceId: source._id,
        ...active,
      });
      response.json(
        (await tasks.find(query).sort({ createdAt: -1 }).toArray()).map(
          publicRecord,
        ),
      );
    },
  );
  router.post(
    '/messages/:id/tasks',
    requirePermission(db, 'messages', 'view'),
    requirePermission(db, 'tasks', 'create'),
    async (request, response) => {
      const { message, group } = await messageSource(request, 'view');
      const fields = read(
        z.strictObject({
          name: z.string().trim().min(1).max(200),
          description: z.string().trim().max(4000).default(''),
          assigneeId: objectId.nullable().default(null),
          dueAt: z.iso
            .datetime({ offset: true })
            .transform((value) => new Date(value))
            .nullable()
            .default(null),
        }),
        request.body,
      );
      await assertScope(db, request, 'tasks', 'create', sameScope(group));
      const sourceKey = `message/${message._id}`;
      const now = new Date();
      if (fields.assigneeId) await assignedUser(db, group, fields.assigneeId);
      let write;
      try {
        write = await tasks.updateOne(
          { sourceKey },
          {
            $setOnInsert: {
              ...sameScope(group),
              name: fields.name,
              description: fields.description || message.body,
              assigneeId: fields.assigneeId,
              dueAt: fields.dueAt,
              status: 'todo',
              priority: 'normal',
              parentId: null,
              recurrence: 'none',
              dependencies: [],
              checklist: [],
              extraWork: false,
              sourceType: 'message',
              sourceId: message._id,
              sourceItemKey: 'message',
              sourceKey,
              createdBy: request.auth.user._id,
              createdAt: now,
              updatedAt: now,
              archivedAt: null,
            },
          },
          { upsert: true },
        );
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
      const result = await tasks.findOne({ sourceKey });
      if (write?.upsertedCount)
        await event(db, request, 'tasks', 'create_from_message', result);
      response.status(201).json(publicRecord(result));
    },
  );

  async function approvalSource(request, action) {
    return scopedRecord(db, request, 'approvals', 'approvals', action, {
      _id: recordId(request),
      ...active,
    });
  }
  router.get(
    '/approvals/:id/tasks',
    requirePermission(db, 'approvals', 'view'),
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const approval = await approvalSource(request, 'view');
      const query = await recordQuery(db, request.auth, 'tasks', 'view', {
        sourceType: 'approval_change',
        sourceId: approval._id,
        ...active,
      });
      response.json(
        (await tasks.find(query).sort({ createdAt: -1 }).toArray()).map(
          publicRecord,
        ),
      );
    },
  );
  router.post(
    '/approvals/:id/tasks',
    requirePermission(db, 'approvals', 'view'),
    requirePermission(db, 'tasks', 'create'),
    async (request, response) => {
      const approval = await approvalSource(request, 'view');
      if (approval.stage !== 'changes_requested')
        throw new HttpError(
          409,
          'A task can be created only after changes are requested.',
          'APPROVAL_NOT_CHANGES_REQUESTED',
        );
      const fields = read(
        z.strictObject({
          name: z.string().trim().min(1).max(200).optional(),
          assigneeId: objectId.nullable().default(null),
          dueAt: z.iso
            .datetime({ offset: true })
            .transform((value) => new Date(value))
            .nullable()
            .default(null),
        }),
        request.body,
      );
      if (fields.assigneeId)
        await assignedUser(db, approval, fields.assigneeId);
      const changeIndex =
        (approval.history ?? [])
          .map((entry, index) => ({ entry, index }))
          .filter(({ entry }) =>
            ['request_changes', 'changes_requested'].includes(entry.action),
          )
          .at(-1)?.index ??
        approval.history?.length ??
        0;
      const sourceKey = `approval/${approval._id}/${changeIndex}`;
      const now = new Date();
      const linkedWork = approval.workId
        ? await db
            .collection('work')
            .findOne({ _id: approval.workId, ...sameScope(approval) })
        : null;
      try {
        const created = await tasks.findOneAndUpdate(
          { sourceKey },
          {
            $setOnInsert: {
              ...sameScope(approval),
              name: fields.name ?? `Address changes: ${approval.name}`,
              description: approval.history?.at(-1)?.note ?? '',
              assigneeId: fields.assigneeId,
              dueAt: fields.dueAt,
              status: 'todo',
              priority: 'normal',
              parentId: null,
              recurrence: 'none',
              dependencies: [],
              checklist: [],
              extraWork: false,
              ...(linkedWork?.serviceId && {
                serviceId: linkedWork.serviceId,
                serviceDeliverableId: linkedWork.serviceDeliverableId,
              }),
              sourceType: 'approval_change',
              sourceId: approval._id,
              sourceItemKey: String(changeIndex),
              sourceKey,
              createdBy: request.auth.user._id,
              createdAt: now,
              updatedAt: now,
              archivedAt: null,
            },
          },
          { upsert: true, returnDocument: 'after' },
        );
        await event(db, request, 'tasks', 'create_from_approval', created);
        response.status(201).json(publicRecord(created));
      } catch (error) {
        if (error.code !== 11000) throw error;
        response.json(publicRecord(await tasks.findOne({ sourceKey })));
      }
    },
  );

  return router;
}
