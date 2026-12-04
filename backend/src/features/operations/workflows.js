import { Router } from 'express';
import { z } from 'zod';
import { HttpError, name, objectId, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { notify } from './notifications.js';
import { description, instant, nullableId, requiredText } from './schemas.js';
import {
  active,
  assertScope,
  assignedUser,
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

const reviewSchema = z
  .strictObject({
    ...scopeFields,
    name,
    description,
    fileId: nullableId,
    clientRequired: z.boolean().default(false),
    draft: z.boolean().default(false),
    approvalType: z
      .enum(['design', 'content', 'document', 'work', 'other'])
      .default('other'),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
    dueAt: instant.nullable().default(null),
    reviewMode: z.enum(['single', 'sequential', 'parallel']).default('single'),
    reviewerIds: z
      .array(objectId)
      .max(50)
      .refine((ids) => new Set(ids.map(String)).size === ids.length)
      .default([]),
    instructions: z.string().trim().max(4000).default(''),
    internalNotes: z.string().trim().max(4000).default(''),
    attachmentIds: z.array(objectId).max(50).default([]),
    checklist: z
      .array(
        z.strictObject({
          label: z.string().trim().min(1).max(240),
          complete: z.boolean().default(false),
        }),
      )
      .max(50)
      .default([]),
  })
  .superRefine((fields, context) => {
    if (fields.reviewMode === 'single' && fields.reviewerIds.length > 1)
      context.addIssue({
        code: 'custom',
        path: ['reviewerIds'],
        message: 'Single review mode accepts exactly one reviewer.',
      });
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
const checklistChange = z
  .strictObject({
    items: z
      .array(
        z.strictObject({
          index: z.number().int().min(0).max(49),
          complete: z.boolean(),
        }),
      )
      .min(1)
      .max(50),
  })
  .refine(
    (value) =>
      new Set(value.items.map(({ index }) => index)).size ===
      value.items.length,
  );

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
      const filters = read(
        scopeFilters.extend({
          page: z.coerce.number().int().min(1).default(1),
          pageSize: z.coerce.number().int().min(1).max(100).default(25),
          search: z.string().trim().max(120).default(''),
          archived: z.enum(['true', 'false']).default('false'),
          view: z
            .enum([
              'all',
              'assigned_me',
              'submitted_by_me',
              'pending',
              'completed',
              'archived',
            ])
            .default('all'),
          stage: z
            .enum([
              'pending_internal',
              'draft',
              'pending_client',
              'changes_requested',
              'approved',
              'rejected',
            ])
            .optional(),
          priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
          reviewerId: objectId.optional(),
          sort: z
            .enum(['updated_desc', 'due_asc', 'name_asc'])
            .default('updated_desc'),
        }),
        request.query,
      );
      const {
        page,
        pageSize,
        search,
        stage,
        priority,
        reviewerId,
        sort,
        archived,
        view,
      } = filters;
      const query = await recordQuery(db, request.auth, 'approvals', 'view', {
        ...(filters.clientId && { clientId: filters.clientId }),
        ...(filters.projectId && { projectId: filters.projectId }),
        ...(stage && { stage }),
        archivedAt:
          archived === 'true' || view === 'archived' ? { $type: 'date' } : null,
        ...(view === 'assigned_me' && { reviewerIds: request.auth.user._id }),
        ...(view === 'submitted_by_me' && { createdBy: request.auth.user._id }),
        ...(view === 'pending' && {
          stage: { $in: ['pending_internal', 'pending_client'] },
        }),
        ...(view === 'completed' && {
          stage: { $in: ['approved', 'rejected'] },
        }),
        ...(priority && { priority }),
        ...(reviewerId && { reviewerIds: reviewerId }),
        ...(search && {
          name: {
            $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
            $options: 'i',
          },
        }),
      });
      const ordering =
        sort === 'due_asc'
          ? { dueAt: 1, updatedAt: -1 }
          : sort === 'name_asc'
            ? { name: 1 }
            : { updatedAt: -1 };
      const [items, total] = await Promise.all([
        approvals
          .find(query)
          .sort(ordering)
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .toArray(),
        approvals.countDocuments(query),
      ]);
      response.json({
        items: cleanRecords(items),
        total,
        page,
        pageSize,
      });
    },
  );
  router.get(
    '/approvals/overview',
    permitApproval('view'),
    async (request, response) => {
      const filters = read(scopeFilters, request.query);
      const query = await recordQuery(
        db,
        request.auth,
        'approvals',
        'view',
        filters,
      );
      const [total, pending, approved, changesRequested, rejected, overdue] =
        await Promise.all([
          approvals.countDocuments(query),
          approvals.countDocuments({
            ...query,
            stage: { $in: ['pending_internal', 'pending_client'] },
          }),
          approvals.countDocuments({ ...query, stage: 'approved' }),
          approvals.countDocuments({ ...query, stage: 'changes_requested' }),
          approvals.countDocuments({ ...query, stage: 'rejected' }),
          approvals.countDocuments({
            ...query,
            stage: { $in: ['pending_internal', 'pending_client'] },
            dueAt: { $lt: new Date() },
          }),
        ]);
      response.json({
        total,
        pending,
        approved,
        changesRequested,
        rejected,
        overdue,
      });
    },
  );
  router.patch(
    '/approvals/:id',
    permitApproval('edit'),
    async (request, response) => {
      const current = await approvalRecord(request, 'edit');
      if (current.stage !== 'draft')
        throw new HttpError(409, 'Only drafts can be edited.', 'INVALID_STAGE');
      const fields = read(reviewSchema, request.body);
      if (!fields.draft)
        throw new HttpError(
          400,
          'A draft update must remain a draft.',
          'INVALID_STAGE',
        );
      await assertScope(db, request, 'approvals', 'edit', fields);
      if (
        String(fields.clientId) !== String(current.clientId) ||
        String(fields.projectId ?? '') !== String(current.projectId ?? '')
      )
        throw new HttpError(
          400,
          'Draft scope cannot be changed.',
          'INVALID_SCOPE',
        );
      for (const reviewerId of fields.reviewerIds)
        await assignedUser(db, fields, reviewerId);
      const fileIds = [
        ...new Map(
          [fields.fileId, ...fields.attachmentIds]
            .filter(Boolean)
            .map((id) => [String(id), id]),
        ).values(),
      ];
      const evidence = fileIds.length
        ? await snapshotEvidence(db, request, fields, fileIds)
        : [];
      const updated = await approvals.findOneAndUpdate(
        { _id: current._id, stage: 'draft', updatedAt: current.updatedAt },
        {
          $set: { ...fields, evidence, updatedAt: new Date() },
          $push: {
            history: { ...changeLog(request, 'draft_edited'), evidence },
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated)
        throw new HttpError(
          409,
          'Draft changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'approvals', 'edit_draft', updated);
      response.json(publicRecord(updated));
    },
  );
  router.delete(
    '/approvals/:id',
    permitApproval('delete'),
    async (request, response) => {
      const current = await approvalRecord(request, 'delete');
      const stamp = new Date();
      const archived = await approvals.findOneAndUpdate(
        { _id: current._id, updatedAt: current.updatedAt, archivedAt: null },
        {
          $set: { archivedAt: stamp, updatedAt: stamp },
          $push: { history: changeLog(request, 'archived') },
        },
        { returnDocument: 'after' },
      );
      if (!archived)
        throw new HttpError(
          409,
          'Approval changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'approvals', 'archive', archived);
      response.sendStatus(204);
    },
  );
  router.post(
    '/approvals/:id/restore',
    permitApproval('delete'),
    async (request, response) => {
      const current = await scopedRecord(
        db,
        request,
        'approvals',
        'approvals',
        'delete',
        { _id: recordId(request), archivedAt: { $type: 'date' } },
      );
      const stamp = new Date();
      const restored = await approvals.findOneAndUpdate(
        {
          _id: current._id,
          archivedAt: { $type: 'date' },
          updatedAt: current.updatedAt,
        },
        {
          $set: { archivedAt: null, updatedAt: stamp },
          $push: { history: changeLog(request, 'restored') },
        },
        { returnDocument: 'after' },
      );
      if (!restored)
        throw new HttpError(
          409,
          'Approval changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'approvals', 'restore', restored);
      response.json(publicRecord(restored));
    },
  );
  router.get(
    '/approvals/:id',
    permitApproval('view'),
    async (request, response) =>
      response.json(publicRecord(await approvalRecord(request, 'view'))),
  );
  router.patch(
    '/approvals/:id/checklist',
    permitApproval('approve'),
    async (request, response) => {
      const current = await approvalRecord(request, 'approve');
      if (current.stage !== 'pending_internal')
        throw new HttpError(
          409,
          'The review checklist is no longer editable.',
          'INVALID_STAGE',
        );
      if (
        current.reviewerIds?.length &&
        !current.reviewerIds.some(
          (id) => String(id) === String(request.auth.user._id),
        )
      )
        await deny(db, request, 'approvals', 'approve', current._id);
      const { items } = read(checklistChange, request.body);
      const checklist = [...(current.checklist ?? [])];
      for (const item of items) {
        if (!checklist[item.index])
          throw new HttpError(
            400,
            'A checklist item does not exist.',
            'INVALID_CHECKLIST_ITEM',
          );
        checklist[item.index] = {
          ...checklist[item.index],
          complete: item.complete,
        };
      }
      const updated = await approvals.findOneAndUpdate(
        {
          _id: current._id,
          stage: current.stage,
          updatedAt: current.updatedAt,
          checklist: current.checklist ?? [],
        },
        {
          $set: { checklist, updatedAt: new Date() },
          $push: { history: changeLog(request, 'checklist_updated') },
        },
        { returnDocument: 'after' },
      );
      if (!updated)
        throw new HttpError(
          409,
          'Approval changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'approvals', 'checklist_updated', updated);
      response.json(publicRecord(updated));
    },
  );
  router.post(
    '/approvals',
    permitApproval('create'),
    async (request, response) => {
      const fields = read(reviewSchema, request.body);
      if (!fields.draft && !fields.reviewerIds.length)
        throw new HttpError(
          400,
          'Choose at least one reviewer.',
          'REVIEWER_REQUIRED',
        );
      await assertScope(db, request, 'approvals', 'create', fields);
      for (const reviewerId of fields.reviewerIds)
        await assignedUser(db, fields, reviewerId);
      const fileIds = [
        ...new Map(
          [fields.fileId, ...fields.attachmentIds]
            .filter(Boolean)
            .map((id) => [String(id), id]),
        ).values(),
      ];
      const evidence = fileIds.length
        ? await snapshotEvidence(db, request, fields, fileIds)
        : [];
      const record = await insertRecord(db, request, 'approvals', 'approvals', {
        ...fields,
        stage: fields.draft ? 'draft' : 'pending_internal',
        evidence,
        reviewerDecisions: [],
        history: [
          {
            ...changeLog(request, fields.draft ? 'draft_saved' : 'submitted'),
            evidence,
          },
        ],
      });
      if (!fields.draft)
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
    '/approvals/:id/submit',
    permitApproval('edit'),
    async (request, response) => {
      const current = await approvalRecord(request, 'edit');
      if (current.stage !== 'draft')
        throw new HttpError(
          409,
          'Only a draft can be submitted.',
          'INVALID_STAGE',
        );
      if (!current.reviewerIds?.length)
        throw new HttpError(
          400,
          'Choose at least one reviewer before submitting.',
          'REVIEWER_REQUIRED',
        );
      for (const reviewerId of current.reviewerIds)
        await assignedUser(db, current, reviewerId);
      const updated = await approvals.findOneAndUpdate(
        { _id: current._id, stage: 'draft', updatedAt: current.updatedAt },
        {
          $set: { stage: 'pending_internal', updatedAt: new Date() },
          $push: { history: changeLog(request, 'submitted') },
        },
        { returnDocument: 'after' },
      );
      if (!updated)
        throw new HttpError(
          409,
          'Draft changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'approvals', 'submit', updated);
      await announce(
        db,
        request,
        updated,
        'submitted',
        'Internal review requested',
      );
      response.json(publicRecord(updated));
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
    let nextStage = transition.stage(record);
    const isInternalApproval =
      decision === 'approve_internal' && record.reviewerIds?.length;
    if (
      decision === 'approve_internal' &&
      record.checklist?.some((item) => !item.complete)
    )
      throw new HttpError(
        409,
        'Complete the review checklist before approval.',
        'CHECKLIST_INCOMPLETE',
      );
    let reviewerDecisions = record.reviewerDecisions ?? [];
    if (isInternalApproval) {
      const actorId = String(request.auth.user._id);
      const reviewerIndex = record.reviewerIds.findIndex(
        (id) => String(id) === actorId,
      );
      if (reviewerIndex < 0)
        await deny(db, request, 'approvals', 'approve', record._id);
      if (reviewerDecisions.some((item) => String(item.reviewerId) === actorId))
        throw new HttpError(
          409,
          'You have already reviewed this approval.',
          'REVIEW_ALREADY_RECORDED',
        );
      if (
        record.reviewMode === 'sequential' &&
        reviewerIndex !== reviewerDecisions.length
      )
        throw new HttpError(
          409,
          'This approval is waiting for the previous reviewer.',
          'REVIEW_ORDER',
        );
      reviewerDecisions = [
        ...reviewerDecisions,
        {
          reviewerId: request.auth.user._id,
          ...changeLog(request, decision, note),
        },
      ];
      if (
        ['parallel', 'sequential'].includes(record.reviewMode) &&
        reviewerDecisions.length < record.reviewerIds.length
      )
        nextStage = 'pending_internal';
    }
    const saved = await approvals.findOneAndUpdate(
      {
        _id: record._id,
        stage: record.stage,
        ...(isInternalApproval && {
          reviewerDecisions: record.reviewerDecisions ?? [],
        }),
      },
      {
        $set: {
          stage: nextStage,
          ...(isInternalApproval && { reviewerDecisions }),
          updatedAt: new Date(),
        },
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
