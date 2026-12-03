import { Router } from 'express';
import { z } from 'zod';
import { HttpError, name, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { notify } from './notifications.js';
import { description, nullableId, requiredText } from './schemas.js';
import {
  active,
  assertScope,
  cleanRecords,
  event,
  insertRecord,
  recordId,
  recordQuery,
  sameScope,
  scopedRecord,
  scopeFields,
  scopeFilters,
} from './scope.js';

const reviewSchema = z.strictObject({
  ...scopeFields,
  name,
  description,
  fileId: nullableId,
  clientRequired: z.boolean().default(false),
});
const decisions = z.strictObject({
  decision: z.enum([
    'approve_internal',
    'request_changes',
    'resubmit',
    'client_approved',
    'client_changes',
  ]),
  note: z.string().trim().max(4000).default(''),
});

const transitions = {
  approve_internal: {
    from: 'pending_internal',
    action: 'approve',
    stage: (record) => (record.clientRequired ? 'pending_client' : 'approved'),
  },
  request_changes: {
    from: 'pending_internal',
    action: 'approve',
    stage: () => 'changes_requested',
    note: true,
  },
  resubmit: {
    from: 'changes_requested',
    action: 'edit',
    stage: () => 'pending_internal',
  },
  client_approved: {
    from: 'pending_client',
    action: 'approve',
    stage: () => 'approved',
    note: true,
  },
  client_changes: {
    from: 'pending_client',
    action: 'approve',
    stage: () => 'changes_requested',
    note: true,
  },
};
const changeLog = (request, action, note = '') => ({
  actorId: request.auth.user._id,
  actorName: request.auth.user.name,
  action,
  note,
  at: new Date(),
});

async function snapshotEvidence(db, request, scope, ids) {
  return Promise.all(
    ids.map(async (fileId) => {
      const file = await scopedRecord(db, request, 'files', 'files', 'view', {
        _id: fileId,
        ...sameScope(scope),
      });
      const version = await db
        .collection('fileVersions')
        .findOne(
          { fileId, module: 'files' },
          { projection: { fileName: 1 }, sort: { number: -1 } },
        );
      if (!version)
        throw new HttpError(
          409,
          'An evidence file has no available version.',
          'EVIDENCE_UNAVAILABLE',
        );
      return {
        fileId,
        versionId: version._id,
        name: file.name,
        fileName: version.fileName,
      };
    }),
  );
}

async function announce(db, request, record, action, message) {
  await notify(db, {
    module: 'approvals',
    record,
    key: 'approval/' + record._id + '/' + action + '/' + record.history.length,
    title: message + ': ' + record.name,
    actorId: request.auth.user._id,
  });
}

export function workflowRoutes(db) {
  const router = Router();
  const approvals = db.collection('approvals');
  const permitApproval = (action) => requirePermission(db, 'approvals', action);
  const approvalRecord = (request, action) =>
    scopedRecord(db, request, 'approvals', 'approvals', action, {
      _id: recordId(request),
    });
  const requestRecord = (request, action) =>
    scopedRecord(db, request, 'requests', 'requests', action, {
      _id: recordId(request),
    });

  router.get(
    '/approvals',
    permitApproval('view'),
    async (request, response) => {
      const filters = read(scopeFilters, request.query);
      const records = await approvals
        .find(await recordQuery(db, request.auth, 'approvals', 'view', filters))
        .sort({ updatedAt: -1 })
        .limit(250)
        .toArray();
      response.json(cleanRecords(records));
    },
  );
  router.get(
    '/approvals/:id',
    permitApproval('view'),
    async (request, response) =>
      response.json(publicRecord(await approvalRecord(request, 'view'))),
  );
  router.post(
    '/approvals',
    permitApproval('create'),
    async (request, response) => {
      const fields = read(reviewSchema, request.body);
      await assertScope(db, request, 'approvals', 'create', fields);
      const evidence = fields.fileId
        ? await snapshotEvidence(db, request, fields, [fields.fileId])
        : [];
      const record = await insertRecord(db, request, 'approvals', 'approvals', {
        ...fields,
        stage: 'pending_internal',
        evidence,
        history: [{ ...changeLog(request, 'submitted'), evidence }],
      });
      await announce(
        db,
        request,
        record,
        'submitted',
        'Internal review requested',
      );
      response.status(201).json(publicRecord(record));
    },
  );

  router.post(
    '/work/:id/submit',
    requirePermission(db, 'work', 'edit'),
    async (request, response) => {
      const work = await scopedRecord(db, request, 'work', 'work', 'edit', {
        _id: recordId(request),
      });
      const service = await db
        .collection('services')
        .findOne({ _id: work.serviceId, ...sameScope(work), ...active });
      const approvalRule = work.servicePlaybook?.approval ?? service?.approval;
      const evidenceRequired =
        work.servicePlaybook?.evidenceRequired ?? service?.evidenceRequired;
      if (!service || approvalRule === 'none')
        throw new HttpError(
          409,
          'This service does not require approval.',
          'APPROVAL_NOT_REQUIRED',
        );
      const evidenceIds = [
        ...(work.evidenceIds ?? []),
        ...(work.evidenceItems ?? [])
          .filter((item) => item.fileId)
          .map((item) => item.fileId),
      ];
      if (
        evidenceRequired &&
        !evidenceIds.length &&
        !(work.evidenceItems ?? []).some(
          (item) => item.type === 'link' || item.type === 'text',
        )
      )
        throw new HttpError(
          400,
          'Add evidence before submitting.',
          'EVIDENCE_REQUIRED',
        );
      const current = await approvals.findOne({ workId: work._id });
      if (current && current.stage !== 'changes_requested') {
        return response.json({ id: current._id, stage: current.stage });
      }
      const fileEvidence = await snapshotEvidence(db, request, work, [
        ...new Map(evidenceIds.map((id) => [String(id), id])).values(),
      ]);
      const evidence = [
        ...fileEvidence,
        ...(work.evidenceItems ?? []).filter(
          (item) => item.type === 'link' || item.type === 'text',
        ),
      ];
      const date = new Date();
      const record = await approvals.findOneAndUpdate(
        {
          workId: work._id,
          ...(current ? { stage: 'changes_requested' } : {}),
        },
        {
          $setOnInsert: {
            ...sameScope(work),
            createdAt: date,
            createdBy: request.auth.user._id,
          },
          $set: {
            name: work.name,
            description: work.description,
            clientRequired:
              approvalRule === 'client' ||
              approvalRule === 'internal_plus_client',
            stage: 'pending_internal',
            updatedAt: date,
            evidence,
          },
          $push: {
            history: {
              ...changeLog(request, current ? 'resubmitted' : 'submitted'),
              evidence,
            },
          },
        },
        { upsert: !current, returnDocument: 'after' },
      );
      if (!record)
        throw new HttpError(
          409,
          'Review already changed. Refresh and try again.',
          'REVIEW_CHANGED',
        );
      await event(
        db,
        request,
        'approvals',
        current ? 'resubmit' : 'create',
        record,
      );
      await announce(
        db,
        request,
        record,
        'submitted',
        'Service work is ready for review',
      );
      return response
        .status(current ? 200 : 201)
        .json({ id: record._id, stage: record.stage });
    },
  );

  router.post('/approvals/:id/decisions', async (request, response) => {
    const { decision, note } = read(decisions, request.body);
    const transition = transitions[decision];
    if (!request.auth.role.permissions.approvals?.includes(transition.action)) {
      await deny(
        db,
        request,
        'approvals',
        transition.action,
        recordId(request),
      );
    }
    const record = await approvalRecord(request, transition.action);
    if (record.stage !== transition.from)
      throw new HttpError(
        409,
        'This decision is unavailable at the current review stage.',
        'INVALID_STAGE',
      );
    if (transition.note && !note)
      throw new HttpError(
        400,
        'Add a decision note. For client decisions, cite the external response.',
        'NOTE_REQUIRED',
      );
    if (record.workId && decision === 'resubmit')
      throw new HttpError(
        409,
        'Resubmit this item from the Work Tracker.',
        'USE_WORK_TRACKER',
      );
    const saved = await approvals.findOneAndUpdate(
      { _id: record._id, stage: record.stage },
      {
        $set: { stage: transition.stage(record), updatedAt: new Date() },
        $push: { history: changeLog(request, decision, note) },
      },
      { returnDocument: 'after' },
    );
    if (!saved)
      throw new HttpError(
        409,
        'Review already changed. Refresh and try again.',
        'REVIEW_CHANGED',
      );
    await event(db, request, 'approvals', decision, saved);
    await announce(
      db,
      request,
      saved,
      decision,
      'Approval moved to ' + saved.stage.replaceAll('_', ' '),
    );
    response.json(publicRecord(saved));
  });

  router.get(
    '/requests/:id/replies',
    requirePermission(db, 'requests', 'view'),
    async (request, response) => {
      const record = await requestRecord(request, 'view');
      const rows = await db
        .collection('requestReplies')
        .find({ requestId: record._id })
        .sort({ createdAt: 1 })
        .limit(250)
        .toArray();
      response.json(cleanRecords(rows));
    },
  );
  router.post(
    '/requests/:id/replies',
    requirePermission(db, 'requests', 'edit'),
    async (request, response) => {
      const record = await requestRecord(request, 'edit');
      const { body } = read(
        z.strictObject({ body: requiredText }),
        request.body,
      );
      const reply = await insertRecord(
        db,
        request,
        'requests',
        'requestReplies',
        {
          requestId: record._id,
          ...sameScope(record),
          body,
          author: request.auth.user.name,
        },
      );
      await notify(db, {
        module: 'requests',
        record,
        key: 'request-reply/' + reply._id,
        title: 'New response on ' + record.name,
        actorId: request.auth.user._id,
      });
      response.status(201).json(publicRecord(reply));
    },
  );
  router.post(
    '/requests/:id/convert',
    requirePermission(db, 'requests', 'edit'),
    requirePermission(db, 'tasks', 'create'),
    async (request, response) => {
      const record = await requestRecord(request, 'edit');
      if (!['accepted', 'resolved'].includes(record.status))
        throw new HttpError(
          409,
          'Accept the request before converting it to work.',
          'REQUEST_NOT_ACCEPTED',
        );
      const now = new Date();
      const task = await db.collection('tasks').findOneAndUpdate(
        {
          $or: [
            { sourceRequestId: record._id },
            { sourceKey: 'request/' + record._id },
          ],
        },
        {
          $setOnInsert: {
            ...sameScope(record),
            name: record.name,
            description: record.description,
            status: 'todo',
            priority: 'normal',
            dueAt: null,
            sourceType: 'request',
            sourceId: record._id,
            sourceItemKey: 'request',
            sourceKey: 'request/' + record._id,
            sourceRequestId: record._id,
            parentId: null,
            assigneeId: null,
            recurrence: 'none',
            extraWork: false,
            createdBy: request.auth.user._id,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true, returnDocument: 'after' },
      );
      await db
        .collection('requests')
        .updateOne({ _id: record._id }, { $set: { taskId: task._id } });
      await event(db, request, 'requests', 'convert_to_task', record);
      response.json({ id: task._id });
    },
  );
  return router;
}
