import { Router } from 'express';
import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { HttpError, objectId, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { audit } from '../../security/audit.js';
import { notify } from './notifications.js';
import { projectQuery, projectRecord } from '../projects/scope.js';
import { waitingDays } from '../projects/extensions.js';
import { recurrenceFields } from './recurrence.js';
import { servicePeriod } from '../services/scheduling.js';
import { appendWorkVersion } from './work-tracker.js';
import { auditSavedWithConflicts } from './calendar-conflicts.js';
import { defaultWorkCategories } from './settings.js';
import { definitions, requiredText, schemas } from './schemas.js';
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
  scopeFilters,
} from './scope.js';

async function serviceTaskDefinition(db, record) {
  if (!record.serviceId) return null;
  const service = await db.collection('services').findOne({
    _id: record.serviceId,
    ...sameScope(record),
    ...active,
  });
  if (!service)
    throw new HttpError(
      400,
      'Choose an active service from this scope.',
      'INVALID_SERVICE_LINK',
    );
  const deliverable =
    (service.deliverables ?? []).find(
      (item) =>
        String(item.deliverableId) === String(record.serviceDeliverableId),
    ) ??
    ((service.deliverables ?? []).length === 1
      ? service.deliverables[0]
      : null);
  if (!deliverable)
    throw new HttpError(
      400,
      'Choose a deliverable for the linked service.',
      'INVALID_SERVICE_DELIVERABLE',
    );
  record.serviceDeliverableId = deliverable.deliverableId;
  const playbook = service.playbook ?? {
    checklist: [],
    acceptedEvidenceTypes: [],
    approval: 'none',
  };
  record.servicePlaybook = {
    ...playbook,
    evidenceRequired: deliverable.evidenceRequired === true,
    approval:
      deliverable.approval === 'client'
        ? 'internal_plus_client'
        : deliverable.approval === 'internal'
          ? 'internal'
          : playbook.approval,
  };
  const priorChecklist = new Map(
    (record.checklist ?? []).map((item) => [item.text, item]),
  );
  record.checklist = (playbook.checklist ?? []).map((text) => ({
    _id: priorChecklist.get(text)?._id ?? new ObjectId(),
    text,
    done: priorChecklist.get(text)?.done === true,
    required: true,
  }));
  return record.servicePlaybook;
}

async function missingTaskDoneRequirements(db, record) {
  const definition = record.servicePlaybook ?? null;
  if (!definition) return [];
  const missing = [];
  const checklist = (record.checklist ?? []).filter(
    (item) => item.required && !item.done,
  );
  if (checklist.length)
    missing.push('checklist: ' + checklist.map(({ text }) => text).join(', '));
  const evidence = record.evidenceItems ?? [];
  if (definition.evidenceRequired && !evidence.length)
    missing.push('required evidence');
  if (definition.acceptedEvidenceTypes?.length) {
    const unexpected = evidence.filter(
      (item) => !definition.acceptedEvidenceTypes.includes(item.type),
    );
    if (unexpected.length)
      missing.push(
        'accepted evidence types: ' +
          definition.acceptedEvidenceTypes.join(', '),
      );
  }
  if (definition.approval && definition.approval !== 'none') {
    const works = record._id
      ? await db
          .collection('work')
          .find({
            taskId: record._id,
            ...sameScope(record),
            status: 'delivered',
            archivedAt: null,
          })
          .project({ _id: 1 })
          .toArray()
      : [];
    const approved =
      works.length &&
      (await db.collection('approvals').findOne({
        workId: { $in: works.map(({ _id }) => _id) },
        ...sameScope(record),
        stage: 'approved',
        archivedAt: null,
      }));
    if (!approved) missing.push('required work approval');
  }
  return missing;
}

async function validateRecord(
  db,
  request,
  collection,
  record,
  prior,
  { overrideDoneReason } = {},
) {
  const scope = sameScope(record);
  const invalid = (message) => {
    throw new HttpError(400, message, 'INVALID_RECORD');
  };
  async function checkReference(target, id, module = target) {
    if (!id) return;
    await scopedRecord(db, request, module, target, 'view', {
      _id: id,
      ...scope,
    });
  }
  if (record.startsOn && record.endsOn && record.startsOn > record.endsOn)
    invalid('The service end date must follow its start date.');
  if (record.endsAt && record.startsAt > record.endsAt)
    invalid('The event end must follow its start.');
  if (record.assigneeId) await assignedUser(db, scope, record.assigneeId);
  if (record.ownerId) await assignedUser(db, scope, record.ownerId);
  if (collection === 'tasks') {
    if (record.startsAt && record.dueAt && record.startsAt > record.dueAt)
      invalid('The task due date cannot be before its start date.');
    for (const collaboratorId of record.collaborators ?? [])
      await assignedUser(db, scope, collaboratorId);
  }
  if (collection === 'requests' && prior && record.status !== prior.status) {
    const aliases = { open: 'new', in_review: 'review', declined: 'rejected' };
    const from = aliases[prior.status] ?? prior.status;
    const to = aliases[record.status] ?? record.status;
    const allowed = {
      new: ['review', 'accepted', 'rejected', 'closed'],
      review: ['accepted', 'rejected', 'closed'],
      accepted: ['in_progress', 'rejected', 'closed'],
      in_progress: ['resolved', 'rejected', 'closed'],
      resolved: ['review', 'closed'],
      rejected: ['review', 'closed'],
      closed: ['review'],
    };
    if (!allowed[from]?.includes(to))
      throw new HttpError(
        409,
        'That request status transition is not allowed.',
        'INVALID_REQUEST_TRANSITION',
      );
  }
  if (collection === 'tasks') {
    if (record.projectMilestoneId || record.projectDeliverableId) {
      if (!record.projectId)
        invalid('Link project milestones or deliverables to a project task.');
      const project = await scopedRecord(
        db,
        request,
        'projects',
        'projects',
        'view',
        { _id: record.projectId, ...scope },
      );
      if (
        record.projectMilestoneId &&
        !(project.milestones ?? []).some(
          (item) => String(item._id) === String(record.projectMilestoneId),
        )
      )
        invalid('Choose a milestone from the linked project.');
      if (
        record.projectDeliverableId &&
        !(project.deliverables ?? []).some(
          (item) => String(item._id) === String(record.projectDeliverableId),
        )
      )
        invalid('Choose a deliverable from the linked project.');
    }
    if (
      record.serviceId &&
      (!prior ||
        !record.servicePlaybook ||
        String(record.serviceId) !== String(prior.serviceId) ||
        String(record.serviceDeliverableId) !==
          String(prior.serviceDeliverableId))
    ) {
      const evidence = record.evidenceItems ?? [];
      await serviceTaskDefinition(db, record);
      for (const item of evidence)
        if (item.fileId) await checkReference('files', item.fileId);
    }
    const parent = record.parentId
      ? await scopedRecord(db, request, 'tasks', 'tasks', 'view', {
          _id: record.parentId,
          ...scope,
        })
      : null;
    if (parent?.parentId) invalid('Subtasks cannot have their own subtasks.');
    if (record.parentId === record._id)
      invalid('A task cannot be its own parent.');
    if (record.parentId && record.recurrence !== 'none')
      invalid('Set recurrence on a parent task.');
    if (record.recurrence === 'none' && record.recurrenceUntil)
      invalid('Set a repeat schedule before choosing an end date.');
    if (
      record.recurrenceUntil &&
      record.dueAt &&
      record.recurrenceUntil < record.dueAt
    )
      invalid('The repeat end date cannot be before the task deadline.');
    const dependencies = record.dependencies ?? [];
    if (record._id && dependencies.some((id) => id.equals(record._id)))
      invalid('A task cannot depend on itself.');
    const dependencyRecords = await Promise.all(
      dependencies.map((id) =>
        scopedRecord(db, request, 'tasks', 'tasks', 'view', {
          _id: id,
          ...scope,
        }),
      ),
    );
    if (
      record.status === 'done' &&
      dependencyRecords.some(({ status }) => status !== 'done')
    )
      throw new HttpError(
        409,
        'Complete the task dependencies before marking this task done.',
        'TASK_DEPENDENCIES_OPEN',
      );
    if (record.status === 'done' && record.servicePlaybook) {
      const missing = await missingTaskDoneRequirements(db, record);
      if (missing.length && !overrideDoneReason) {
        const code = missing.some((item) => item.startsWith('checklist:'))
          ? 'SERVICE_CHECKLIST_INCOMPLETE'
          : missing.includes('required evidence')
            ? 'SERVICE_EVIDENCE_REQUIRED'
            : 'SERVICE_APPROVAL_REQUIRED';
        throw new HttpError(
          409,
          'Cannot complete task. Missing: ' + missing.join('; ') + '.',
          code,
        );
      }
    }
    if (record._id && dependencies.length) {
      const visited = new Set();
      let frontier = dependencies;
      while (frontier.length) {
        const batch = frontier.filter((id) => !visited.has(String(id)));
        if (!batch.length) break;
        if (batch.some((id) => id.equals(record._id)))
          invalid('Task dependencies cannot form a cycle.');
        batch.forEach((id) => visited.add(String(id)));
        if (visited.size > 1000)
          invalid('The dependency chain is too large to validate.');
        const rows = await db
          .collection('tasks')
          .find({ _id: { $in: batch }, ...scope, ...active })
          .project({ dependencies: 1 })
          .toArray();
        frontier = rows.flatMap(({ dependencies: ids = [] }) => ids);
      }
    }
    Object.assign(record, recurrenceFields(record, prior));
  }
  if (collection === 'calendar') {
    try {
      new Intl.DateTimeFormat('en', { timeZone: record.timezone ?? 'UTC' });
    } catch {
      invalid('Choose a valid time zone.');
    }
    if (record.recurrenceUntil && record.recurrenceUntil < record.startsAt)
      invalid('The repeat end cannot be before the event starts.');
    if (record.recurrence === 'none' && record.recurrenceUntil)
      invalid('Choose a repeat schedule before setting its end date.');
    const people = [
      ...new Map(
        [record.organizerId, ...(record.participantIds ?? [])]
          .filter(Boolean)
          .map((userId) => [String(userId), userId]),
      ).values(),
    ];
    await Promise.all(people.map((userId) => assignedUser(db, scope, userId)));
  }
  if (collection === 'work') {
    if (record.performedAt.getTime() > Date.now())
      invalid('The performed time must describe completed work.');
    const workSettings = await db
      .collection('workspaceSettings')
      .findOne({ _id: 'workTracker' });
    const category = (workSettings?.categories ?? defaultWorkCategories).find(
      (item) => item.key === record.category,
    );
    if (!category) invalid('Choose a configured delivery category.');
    if (
      record.subCategory &&
      !category.subcategories.includes(record.subCategory)
    )
      invalid('Choose a subcategory configured for this delivery category.');
    const service = await db
      .collection('services')
      .findOne({ _id: record.serviceId, ...scope, ...active });
    if (!service) invalid('Choose a service from the same client or project.');
    const deliverable =
      (service.deliverables ?? []).find(
        (item) =>
          String(item.deliverableId) === String(record.serviceDeliverableId),
      ) ??
      ((service.deliverables ?? []).length === 1
        ? service.deliverables[0]
        : null);
    if (!deliverable) invalid('Choose a deliverable for this service.');
    record.serviceDeliverableId = deliverable.deliverableId;
    const period = servicePeriod(record.performedAt, deliverable.frequency);
    if (record.servicePeriodKey && record.servicePeriodKey !== period.periodKey)
      invalid('The service period does not match the work date.');
    record.servicePeriodKey = period.periodKey;
    const accepted = service.playbook?.acceptedEvidenceTypes ?? [];
    const evidenceItems = record.evidenceItems ?? [];
    const evidenceTypes = evidenceItems.map((item) => item.type);
    if (record.evidenceIds.length) evidenceTypes.push('file');
    if (
      accepted.length &&
      evidenceTypes.some((type) => !accepted.includes(type))
    )
      invalid('Evidence type is not accepted by this service playbook.');
    const evidencePresent =
      record.evidenceIds.length > 0 || evidenceItems.length > 0;
    if (
      record.status === 'delivered' &&
      (deliverable.evidenceRequired || service.playbook?.evidenceRequired) &&
      !evidencePresent
    )
      invalid('This service requires evidence.');
    record.servicePlaybook = {
      ...(service.playbook ?? {
        checklist: [],
        acceptedEvidenceTypes: [],
        approval: 'none',
      }),
      evidenceRequired: deliverable.evidenceRequired === true,
      approval:
        deliverable.approval === 'client'
          ? 'internal_plus_client'
          : deliverable.approval === 'internal'
            ? 'internal'
            : (service.playbook?.approval ?? 'none'),
    };
    if (record.serviceScheduleSlotId) {
      const slot = await db.collection('serviceScheduleSlots').findOne({
        _id: record.serviceScheduleSlotId,
        serviceId: service._id,
        deliverableId: deliverable.deliverableId,
        periodKey: period.periodKey,
        ...scope,
        archivedAt: null,
      });
      if (!slot || slot.status !== 'pending')
        invalid('Choose an available scheduled service slot.');
    }
    if (record.category !== 'gmb' && record.gmbReview !== 'not_applicable')
      invalid('Set GMB review to Not applicable for non-GMB work.');
    if (
      record.category === 'gmb' &&
      !['yes', 'no', 'not_applicable'].includes(record.gmbReview)
    )
      invalid('Set GMB review to Yes, No, or Not applicable.');
    for (const file of record.evidenceIds) await checkReference('files', file);
    for (const item of evidenceItems)
      if (item.fileId) await checkReference('files', item.fileId);
    if (record.taskId) {
      const linkedTask = await scopedRecord(
        db,
        request,
        'tasks',
        'tasks',
        'view',
        { _id: record.taskId, ...scope },
      );
      if (
        String(linkedTask.serviceId ?? '') !== String(record.serviceId) ||
        String(linkedTask.serviceDeliverableId ?? '') !==
          String(record.serviceDeliverableId)
      )
        invalid('Link work only to a task for the same service deliverable.');
    }
    if (
      record.status === 'delivered' &&
      (evidenceItems.length || record.evidenceIds.length)
    ) {
      const urls = evidenceItems
        .filter((item) => item.type === 'link')
        .map((item) => item.value);
      const candidateFiles = [
        ...record.evidenceIds,
        ...evidenceItems
          .filter((item) => item.fileId)
          .map((item) => item.fileId),
      ];
      const incomingVersions = candidateFiles.length
        ? await db
            .collection('fileVersions')
            .find({
              fileId: { $in: candidateFiles },
              sha256: { $exists: true },
            })
            .project({ sha256: 1 })
            .toArray()
        : [];
      const alternatives = [
        ...(urls.length
          ? [
              {
                'evidenceItems.type': 'link',
                'evidenceItems.value': { $in: urls },
              },
            ]
          : []),
        ...(candidateFiles.length
          ? [
              { 'evidenceItems.fileId': { $in: candidateFiles } },
              { evidenceIds: { $in: candidateFiles } },
            ]
          : []),
      ];
      const candidates = alternatives.length
        ? await db
            .collection('work')
            .find({
              clientId: record.clientId,
              _id: { $ne: record._id ?? new ObjectId() },
              status: { $in: ['delivered', null] },
              archivedAt: null,
              $or: alternatives,
            })
            .project({ evidenceItems: 1, evidenceIds: 1 })
            .toArray()
        : [];
      const candidateIds = candidates.flatMap((entry) => [
        ...(entry.evidenceIds ?? []),
        ...(entry.evidenceItems ?? [])
          .filter((item) => item.fileId)
          .map((item) => item.fileId),
      ]);
      const incomingHashes = [
        ...new Set(incomingVersions.map((item) => item.sha256)),
      ];
      const sameHashFiles = incomingHashes.length
        ? await db
            .collection('fileVersions')
            .distinct('fileId', { sha256: { $in: incomingHashes } })
        : [];
      const hashCandidates = sameHashFiles.length
        ? await db
            .collection('work')
            .find({
              clientId: record.clientId,
              _id: { $ne: record._id ?? new ObjectId() },
              status: { $in: ['delivered', null] },
              archivedAt: null,
              $or: [
                { evidenceIds: { $in: sameHashFiles } },
                { 'evidenceItems.fileId': { $in: sameHashFiles } },
              ],
            })
            .project({ evidenceItems: 1, evidenceIds: 1 })
            .toArray()
        : [];
      const allCandidateIds = [
        ...candidateIds,
        ...hashCandidates.flatMap((entry) => [
          ...(entry.evidenceIds ?? []),
          ...(entry.evidenceItems ?? [])
            .filter((item) => item.fileId)
            .map((item) => item.fileId),
        ]),
      ];
      const candidateVersions = allCandidateIds.length
        ? await db
            .collection('fileVersions')
            .find({
              fileId: { $in: allCandidateIds },
              sha256: { $exists: true },
            })
            .project({ sha256: 1 })
            .toArray()
        : [];
      const priorHashes = new Set(candidateVersions.map((item) => item.sha256));
      const duplicateUrl = urls.some((url) =>
        candidates.some((entry) =>
          entry.evidenceItems?.some(
            (item) => item.type === 'link' && item.value === url,
          ),
        ),
      );
      const duplicateFile = incomingHashes.some((hash) =>
        priorHashes.has(hash),
      );
      if (
        (duplicateUrl || duplicateFile) &&
        !record.duplicateEvidenceNote?.trim()
      )
        throw new HttpError(
          409,
          'This URL or file was used for this client before. Add a note to acknowledge the duplicate.',
          'DUPLICATE_EVIDENCE_ACK_REQUIRED',
        );
      record.duplicateEvidenceWarning = duplicateUrl || duplicateFile;
    }
    if (
      prior &&
      (await db
        .collection('approvals')
        .findOne({ workId: prior._id, stage: { $ne: 'changes_requested' } }))
    ) {
      throw new HttpError(
        409,
        'Work under review or approved cannot be edited. Request changes first.',
        'WORK_IN_REVIEW',
      );
    }
  }
}

export function validateCalendarRecord(db, request, record, prior) {
  return validateRecord(db, request, 'calendar', record, prior);
}

function presentRecord(collection, record, now = new Date(), auth) {
  const result = publicRecord(record);
  if (collection === 'tasks') {
    result.code =
      record.code ?? `TSK-${String(record._id).slice(-6).toUpperCase()}`;
    result.overdue = Boolean(
      record.status !== 'done' && record.dueAt && record.dueAt < now,
    );
    result.waitingOnClient = record.waitingOnClient ?? null;
    result.waitingDays = waitingDays(record);
    if (!grants(auth?.role, 'tasks', 'view_internal_notes'))
      delete result.internalNotes;
  }
  return result;
}

const notificationCollections = new Set([
  'tasks',
  'work',
  'requests',
  'calendar',
]);
const sharingInput = z.strictObject({ shared: z.boolean() });
const listInput = scopeFilters.extend({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sort: z
    .enum(['updated_desc', 'due_asc', 'due_desc', 'name_asc'])
    .default('updated_desc'),
  search: z.string().trim().max(120).default(''),
  status: z
    .enum([
      'todo',
      'in_progress',
      'blocked',
      'done',
      'draft',
      'delivered',
      'void',
    ])
    .optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assigneeId: objectId.optional(),
  overdue: z.enum(['true', 'false']).optional(),
  serviceId: objectId.optional(),
  dueFrom: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
  dueTo: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .optional(),
  tab: z
    .enum([
      'all',
      'mine',
      'created',
      'due_today',
      'upcoming',
      'overdue',
      'recurring',
      'completed',
    ])
    .optional(),
  timeZone: z.string().trim().min(1).max(64).optional(),
});

function zonedDayStart(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = Object.fromEntries(
    formatter
      .formatToParts(date)
      .filter(({ type }) => type !== 'literal')
      .map(({ type, value }) => [type, Number(value)]),
  );
  const target = Date.UTC(parts.year, parts.month - 1, parts.day);
  let guess = target;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const local = Object.fromEntries(
      formatter
        .formatToParts(new Date(guess))
        .filter(({ type }) => type !== 'literal')
        .map(({ type, value }) => [type, Number(value)]),
    );
    guess += target - Date.UTC(local.year, local.month - 1, local.day);
  }
  return new Date(guess);
}

function addLocalDays(date, amount, timeZone) {
  const local = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const parts = Object.fromEntries(
    local
      .filter(({ type }) => type !== 'literal')
      .map(({ type, value }) => [type, Number(value)]),
  );
  const target = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day + amount),
  );
  return zonedDayStart(target, timeZone);
}

function taskTabQuery(query, tab, userId, now, timeZone) {
  if (!tab || tab === 'all') return query;
  const result = { ...query };
  const conditions = [...(result.$and ?? [])];
  delete result.$and;
  const finish = (...items) => ({ ...result, $and: [...conditions, ...items] });
  if (tab === 'mine') return finish({ assigneeId: userId });
  if (tab === 'created') return finish({ createdBy: userId });
  if (tab === 'completed') return finish({ status: 'done' });
  if (tab === 'recurring')
    return finish({ recurrence: { $nin: [null, 'none'] } });
  if (tab === 'overdue')
    return finish({ status: { $ne: 'done' } }, { dueAt: { $lt: now } });
  const zone = timeZone || 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
  } catch {
    throw new HttpError(400, 'Choose a valid time zone.', 'INVALID_TIME_ZONE');
  }
  const start = zonedDayStart(now, zone);
  const dayEnd = addLocalDays(start, 1, zone);
  const weekEnd = addLocalDays(start, 7, zone);
  if (tab === 'upcoming')
    return finish({ status: { $ne: 'done' } }, { dueAt: { $gte: dayEnd } });
  return finish(
    { status: { $ne: 'done' } },
    { dueAt: { $gte: start, $lt: tab === 'due_today' ? dayEnd : weekEnd } },
  );
}

function escapedRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pagedQuery(query, filters, collection) {
  const now = new Date();
  const conditions = [...(query.$and ?? [])];
  if (filters.search)
    conditions.push({
      $or: [
        { name: { $regex: escapedRegex(filters.search), $options: 'i' } },
        {
          description: {
            $regex: escapedRegex(filters.search),
            $options: 'i',
          },
        },
      ],
    });
  if (collection === 'tasks') {
    if (filters.status) query.status = filters.status;
    if (filters.priority) query.priority = filters.priority;
    if (filters.assigneeId) query.assigneeId = filters.assigneeId;
    if (filters.dueFrom || filters.dueTo) {
      conditions.push({
        dueAt: {
          ...(filters.dueFrom && { $gte: filters.dueFrom }),
          ...(filters.dueTo && { $lt: filters.dueTo }),
        },
      });
    }
    if (filters.overdue === 'true') {
      conditions.push({ status: { $ne: 'done' } }, { dueAt: { $lt: now } });
    }
  }
  if (conditions.length) query.$and = conditions;
  if (['tasks', 'work'].includes(collection) && filters.serviceId)
    query.serviceId = filters.serviceId;
  return query;
}

async function announce(db, request, collection, module, record, action) {
  if (!notificationCollections.has(collection)) return;
  const recipient = record.assigneeId || record.ownerId;
  await notify(db, {
    module,
    collection,
    record,
    recipients: recipient ? [recipient] : undefined,
    title:
      (action === 'create' ? 'New record: ' : 'Record updated: ') + record.name,
    key: collection + '/' + record._id + '/' + record.updatedAt.toISOString(),
    actorId: request.auth.user._id,
  });
}

const optionsInput = scopeFilters.extend({
  module: z.enum([
    'services',
    'projects',
    'tasks',
    'work',
    'calendar',
    'requests',
    'approvals',
    'files',
    'documents',
    'messages',
    'meetings',
    'reports',
  ]),
});

export function recordRoutes(db) {
  const router = Router();
  const tasks = db.collection('tasks');
  const checklistInput = z.strictObject({ text: requiredText.max(300) });
  const checklistState = z.strictObject({ done: z.boolean() });
  router.get(
    '/tasks/overview',
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const filters = read(
        z.strictObject({
          timeZone: z.string().trim().min(1).max(64).default('UTC'),
        }),
        request.query,
      );
      try {
        new Intl.DateTimeFormat('en', { timeZone: filters.timeZone });
      } catch {
        throw new HttpError(
          400,
          'Choose a valid time zone.',
          'INVALID_TIME_ZONE',
        );
      }
      const now = new Date();
      const dayStart = zonedDayStart(now, filters.timeZone);
      const dayEnd = addLocalDays(dayStart, 1, filters.timeZone);
      const weekEnd = addLocalDays(dayStart, 7, filters.timeZone);
      const base = await recordQuery(db, request.auth, 'tasks', 'view');
      const open = { ...base, status: { $ne: 'done' } };
      const [
        totalOpen,
        assignedToMe,
        dueToday,
        dueThisWeek,
        overdue,
        blocked,
        completed,
      ] = await Promise.all([
        tasks.countDocuments(open),
        tasks.countDocuments({ ...base, assigneeId: request.auth.user._id }),
        tasks.countDocuments({
          ...open,
          dueAt: { $gte: dayStart, $lt: dayEnd },
        }),
        tasks.countDocuments({
          ...open,
          dueAt: { $gte: now, $lt: weekEnd },
        }),
        tasks.countDocuments({ ...open, dueAt: { $lt: now } }),
        tasks.countDocuments({ ...base, status: 'blocked' }),
        tasks.countDocuments({ ...base, status: 'done' }),
      ]);

      let awaitingReview = null;
      if (
        grants(request.auth.role, 'approvals', 'view') &&
        grants(request.auth.role, 'work', 'view')
      ) {
        const workScope = await recordQuery(db, request.auth, 'work', 'view');
        const reviewRows = await db
          .collection('work')
          .aggregate([
            {
              $match: {
                ...workScope,
                taskId: { $ne: null },
                status: 'delivered',
                archivedAt: null,
              },
            },
            {
              $lookup: {
                from: 'approvals',
                localField: '_id',
                foreignField: 'workId',
                as: 'reviews',
              },
            },
            {
              $match: {
                reviews: {
                  $elemMatch: {
                    stage: { $in: ['pending_internal', 'pending_client'] },
                    archivedAt: null,
                  },
                },
              },
            },
            { $group: { _id: '$taskId' } },
            { $count: 'total' },
          ])
          .toArray();
        awaitingReview = reviewRows[0]?.total ?? 0;
      }

      const tabs = {};
      for (const tab of [
        'all',
        'mine',
        'created',
        'due_today',
        'upcoming',
        'overdue',
        'recurring',
        'completed',
      ]) {
        const tabQuery = taskTabQuery(
          base,
          tab,
          request.auth.user._id,
          now,
          filters.timeZone,
        );
        tabs[tab] = await tasks.countDocuments(tabQuery);
      }
      response.json({
        counts: {
          totalOpen,
          assignedToMe,
          dueToday,
          dueThisWeek,
          overdue,
          blocked,
          awaitingReview,
          completed,
        },
        tabs,
        timeZone: filters.timeZone,
        asOf: now,
      });
    },
  );
  router.get(
    '/work/schedule-slots',
    requirePermission(db, 'work', 'view'),
    async (request, response) => {
      const paginated = Object.hasOwn(request.query, 'page');
      const filters = read(listInput, request.query);
      if (filters.projectId) {
        const project = await db.collection('projects').findOne(
          {
            _id: filters.projectId,
            ...active,
          },
          { projection: { clientId: 1 } },
        );
        if (!project)
          await deny(db, request, 'work', 'view', filters.projectId);
        await assertScope(db, request, 'work', 'view', {
          clientId: project.clientId,
          projectId: filters.projectId,
        });
      } else if (filters.clientId) {
        await assertScope(db, request, 'work', 'view', filters);
      }
      const query = await recordQuery(db, request.auth, 'work', 'view', {
        ...(filters.clientId && { clientId: filters.clientId }),
        ...(filters.projectId && { projectId: filters.projectId }),
        status: 'pending',
      });
      const slots = db.collection('serviceScheduleSlots');
      if (paginated) {
        const total = await slots.countDocuments(query);
        const records = await slots
          .find(query)
          .sort({ dueAt: 1, _id: 1 })
          .skip((filters.page - 1) * filters.pageSize)
          .limit(filters.pageSize)
          .toArray();
        response.json({
          items: cleanRecords(records),
          page: filters.page,
          pageSize: filters.pageSize,
          total,
        });
        return;
      }
      response.json(
        cleanRecords(
          await slots.find(query).sort({ dueAt: 1, _id: 1 }).toArray(),
        ),
      );
    },
  );
  router.post(
    '/tasks/:id/checklist',
    requirePermission(db, 'tasks', 'edit'),
    async (request, response) => {
      const task = await scopedRecord(db, request, 'tasks', 'tasks', 'edit', {
        _id: recordId(request),
      });
      const { text } = read(checklistInput, request.body);
      const item = { _id: new ObjectId(), text, done: false };
      const saved = await tasks.findOneAndUpdate(
        { _id: task._id, updatedAt: task.updatedAt, ...active },
        { $push: { checklist: item }, $set: { updatedAt: new Date() } },
        { returnDocument: 'after' },
      );
      if (!saved)
        throw new HttpError(
          409,
          'Task changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'tasks', 'checklist_add', saved);
      response.status(201).json(publicRecord(item));
    },
  );
  router.patch(
    '/tasks/:id/checklist/:itemId',
    requirePermission(db, 'tasks', 'edit'),
    async (request, response) => {
      const task = await scopedRecord(db, request, 'tasks', 'tasks', 'edit', {
        _id: recordId(request),
      });
      const itemId = read(objectId, request.params.itemId);
      const { done } = read(checklistState, request.body);
      if (
        !done &&
        task.status === 'done' &&
        task.checklist?.some((item) => item._id.equals(itemId) && item.required)
      )
        throw new HttpError(
          409,
          'A completed task cannot reopen a required checklist item.',
          'TASK_DEFINITION_OF_DONE',
        );
      const saved = await tasks.findOneAndUpdate(
        {
          _id: task._id,
          updatedAt: task.updatedAt,
          checklist: { $elemMatch: { _id: itemId } },
          ...active,
        },
        { $set: { 'checklist.$.done': done, updatedAt: new Date() } },
        { returnDocument: 'after' },
      );
      if (!saved)
        throw new HttpError(404, 'Checklist item not found.', 'NOT_FOUND');
      await event(db, request, 'tasks', 'checklist_update', saved);
      response.json(
        publicRecord(saved.checklist.find(({ _id }) => _id.equals(itemId))),
      );
    },
  );
  router.post(
    '/work/:id/sharing',
    requirePermission(db, 'work', 'share'),
    async (request, response) => {
      const record = await scopedRecord(db, request, 'work', 'work', 'share', {
        _id: recordId(request),
      });
      const { shared } = read(sharingInput, request.body);
      const saved = await db
        .collection('work')
        .findOneAndUpdate(
          { _id: record._id, updatedAt: record.updatedAt, ...active },
          { $set: { shared, updatedAt: new Date() } },
          { returnDocument: 'after' },
        );
      if (!saved)
        throw new HttpError(
          409,
          'Work entry changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, 'work', shared ? 'share' : 'unshare', saved);
      response.json(publicRecord(saved));
    },
  );
  router.get('/scope-options', async (request, response) => {
    const { module, clientId, projectId } = read(optionsInput, request.query);
    const { user, role } = request.auth;
    const allowed = ['view', 'create', 'edit'].find((action) =>
      grants(role, module, action),
    );
    if (!allowed) await deny(db, request, module, 'view');
    if (module === 'projects' && projectId) {
      await projectRecord(
        db,
        request,
        allowed,
        { _id: projectId, ...(clientId && { clientId }) },
        projectId,
      );
    }
    const scopes = [];
    const assignments =
      user.userType === 'admin'
        ? []
        : await db
            .collection('assignments')
            .find({ userId: user._id })
            .toArray();
    const filter = (field, match) =>
      user.userType === 'admin'
        ? {}
        : {
            _id: {
              $in: assignments
                .filter(match)
                .map((assignment) => assignment[field]),
            },
          };
    const [clients, projects] = await Promise.all([
      db
        .collection('clients')
        .find({ ...active, ...filter('clientId', (entry) => !entry.projectId) })
        .sort({ name: 1 })
        .toArray(),
      db
        .collection('projects')
        .find(
          module === 'projects'
            ? await projectQuery(db, request.auth, allowed)
            : { ...active, ...filter('projectId', (entry) => entry.projectId) },
        )
        .sort({ name: 1 })
        .toArray(),
    ]);
    const names = new Map(
      clients.map((client) => [String(client._id), client.name]),
    );
    const missingParentIds = [
      ...new Map(
        projects
          .filter((project) => !names.has(String(project.clientId)))
          .map((project) => [String(project.clientId), project.clientId]),
      ).values(),
    ];
    if (missingParentIds.length) {
      const parents = await db
        .collection('clients')
        .find({ _id: { $in: missingParentIds }, ...active })
        .project({ name: 1 })
        .toArray();
      parents.forEach((client) => names.set(String(client._id), client.name));
    }
    for (const client of clients)
      scopes.push({
        clientId: client._id,
        projectId: null,
        label: 'Client · ' + client.name,
      });
    for (const project of projects) {
      const parent = names.get(String(project.clientId));
      scopes.push({
        clientId: project.clientId,
        projectId: project._id,
        label: 'Project · ' + (parent ? parent + ' / ' : '') + project.name,
      });
    }
    let people = [];
    let services = [];
    let serviceSlots = [];
    if (clientId) {
      await assertScope(db, request, module, allowed, { clientId, projectId });
      const staff = await db
        .collection('assignments')
        .distinct('userId', { clientId, projectId: projectId ?? null });
      people = await db
        .collection('users')
        .find(
          {
            status: 'active',
            $or: [
              { userType: 'admin' },
              { userType: 'staff', _id: { $in: staff } },
            ],
          },
          { projection: { name: 1 } },
        )
        .sort({ name: 1 })
        .toArray();
      if (
        ['work', 'tasks'].includes(module) &&
        grants(role, 'services', 'view')
      )
        services = await db
          .collection('services')
          .find(
            {
              ...active,
              clientId,
              projectId: projectId ?? null,
            },
            {
              projection: {
                name: 1,
                evidenceRequired: 1,
                approval: 1,
                deliverables: 1,
                playbook: 1,
              },
            },
          )
          .sort({ name: 1 })
          .toArray();
      if (module === 'work')
        serviceSlots = await db
          .collection('serviceScheduleSlots')
          .find({
            ...active,
            clientId,
            projectId: projectId ?? null,
            status: 'pending',
          })
          .sort({ dueAt: 1 })
          .limit(250)
          .toArray();
    }
    response.json({
      scopes,
      people: cleanRecords(people),
      services: cleanRecords(services),
      serviceSlots: cleanRecords(serviceSlots),
    });
  });

  for (const [collection, definition] of Object.entries(definitions)) {
    const module = definition.module ?? collection;
    const { create, update } = schemas(definition);
    const records = db.collection(collection);
    const permit = (action) => requirePermission(db, module, action);
    const one = (request, action) =>
      scopedRecord(db, request, module, collection, action, {
        _id: recordId(request),
      });
    const path = '/' + collection;
    router.get(path, permit('view'), async (request, response) => {
      const paginated =
        ['tasks', 'work'].includes(collection) &&
        Object.hasOwn(request.query, 'page');
      const filters = read(paginated ? listInput : scopeFilters, request.query);
      if (collection === 'tasks' && filters.serviceId) {
        if (!grants(request.auth.role, 'services', 'view'))
          await deny(db, request, 'services', 'view', filters.serviceId);
        const service = await db.collection('services').findOne(
          await recordQuery(db, request.auth, 'services', 'view', {
            _id: filters.serviceId,
          }),
          { projection: { _id: 1 } },
        );
        if (!service)
          await deny(db, request, 'services', 'view', filters.serviceId);
      }
      const baseQuery = await recordQuery(db, request.auth, module, 'view', {
        ...(filters.clientId && { clientId: filters.clientId }),
        ...(filters.projectId && { projectId: filters.projectId }),
      });
      let query = { ...baseQuery };
      if (paginated) {
        query = pagedQuery(query, filters, collection);
        if (collection === 'tasks')
          query = taskTabQuery(
            query,
            filters.tab,
            request.auth.user._id,
            new Date(),
            filters.timeZone,
          );
      }
      if (paginated) {
        const total = await records.countDocuments(query);
        let summaryQuery = pagedQuery(
          { ...baseQuery },
          { ...filters, status: undefined, overdue: undefined },
          collection,
        );
        if (collection === 'tasks')
          summaryQuery = taskTabQuery(
            summaryQuery,
            filters.tab,
            request.auth.user._id,
            new Date(),
            filters.timeZone,
          );
        const summaryRows = await records
          .aggregate([
            { $match: summaryQuery },
            {
              $group: {
                _id: '$status',
                count: { $sum: 1 },
              },
            },
          ])
          .toArray();
        const summaryByStatus = Object.fromEntries(
          summaryRows.map(({ _id, count }) => [_id ?? 'unknown', count]),
        );
        const summary =
          collection === 'tasks'
            ? {
                total: summaryRows.reduce((sum, row) => sum + row.count, 0),
                open:
                  (summaryByStatus.todo ?? 0) +
                  (summaryByStatus.in_progress ?? 0) +
                  (summaryByStatus.blocked ?? 0),
                todo: summaryByStatus.todo ?? 0,
                inProgress: summaryByStatus.in_progress ?? 0,
                blocked: summaryByStatus.blocked ?? 0,
                done: summaryByStatus.done ?? 0,
                overdue: await records.countDocuments({
                  ...summaryQuery,
                  status: { $ne: 'done' },
                  dueAt: { $lt: new Date() },
                }),
              }
            : {
                total: summaryRows.reduce((sum, row) => sum + row.count, 0),
                draft: summaryByStatus.draft ?? 0,
                delivered: summaryByStatus.delivered ?? 0,
                void: summaryByStatus.void ?? 0,
              };
        const taskSort = {
          updated_desc: { updatedAt: -1, _id: -1 },
          due_asc: { dueAt: 1, _id: 1 },
          due_desc: { dueAt: -1, _id: -1 },
          name_asc: { name: 1, _id: 1 },
        };
        const items = await records
          .find(query)
          .sort(
            collection === 'tasks'
              ? taskSort[filters.sort]
              : { updatedAt: -1, _id: -1 },
          )
          .skip((filters.page - 1) * filters.pageSize)
          .limit(filters.pageSize)
          .toArray();
        const filterOptions = {};
        if (collection === 'tasks') {
          const assigneeIds = await records.distinct('assigneeId', baseQuery);
          filterOptions.assignees = await db
            .collection('users')
            .find(
              { _id: { $in: assigneeIds.filter(Boolean) } },
              { projection: { name: 1 } },
            )
            .sort({ name: 1 })
            .map((person) => ({ id: String(person._id), name: person.name }))
            .toArray();
        }
        if (collection === 'work') {
          const serviceIds = await records.distinct('serviceId', baseQuery);
          filterOptions.services = await db
            .collection('services')
            .find(
              { _id: { $in: serviceIds.filter(Boolean) }, ...active },
              { projection: { name: 1 } },
            )
            .sort({ name: 1 })
            .map((service) => ({ id: String(service._id), name: service.name }))
            .toArray();
        }
        response.json({
          items: items.map((record) =>
            presentRecord(collection, record, new Date(), request.auth),
          ),
          page: filters.page,
          pageSize: filters.pageSize,
          total,
          summary,
          ...filterOptions,
        });
        return;
      }
      const cursor = records.find(query).sort({ updatedAt: -1, _id: -1 });
      const rows = ['tasks', 'work'].includes(collection)
        ? await cursor.toArray()
        : await cursor.limit(250).toArray();
      response.json(
        rows.map((record) =>
          presentRecord(collection, record, new Date(), request.auth),
        ),
      );
    });
    router.get(path + '/:id', permit('view'), async (request, response) => {
      const record = await one(request, 'view');
      if (collection === 'work') {
        const review = await db
          .collection('approvals')
          .findOne(
            { workId: record._id, ...sameScope(record), ...active },
            { projection: { stage: 1 } },
          );
        if (review) record.review = publicRecord(review);
      }
      response.json(
        presentRecord(collection, record, new Date(), request.auth),
      );
    });
    if (collection === 'tasks')
      router.get(
        path + '/:id/subtasks',
        permit('view'),
        async (request, response) => {
          const parent = await one(request, 'view');
          const children = await records
            .find(
              await recordQuery(db, request.auth, module, 'view', {
                ...sameScope(parent),
                parentId: parent._id,
              }),
            )
            .sort({ createdAt: 1 })
            .toArray();
          response.json(
            children.map((child) =>
              presentRecord(collection, child, new Date(), request.auth),
            ),
          );
        },
      );
    router.post(path, permit('create'), async (request, response) => {
      const fields = read(create, request.body);
      if (
        collection === 'tasks' &&
        Object.hasOwn(request.body, 'internalNotes') &&
        !grants(request.auth.role, 'tasks', 'view_internal_notes')
      )
        await deny(db, request, 'tasks', 'view_internal_notes');
      if (collection === 'tasks' && fields.overrideDoneReason)
        throw new HttpError(
          400,
          'Completion overrides are only accepted when changing an existing task to Done.',
          'INVALID_OVERRIDE',
        );
      if (collection === 'calendar' && !fields.organizerId)
        fields.organizerId = request.auth.user._id;
      if (definition.projectOnly && !fields.projectId)
        throw new HttpError(400, 'Choose a project.', 'INVALID_SCOPE');
      await assertScope(db, request, module, 'create', fields);
      await validateRecord(db, request, collection, fields);
      const record = await insertRecord(
        db,
        request,
        module,
        collection,
        collection === 'work'
          ? { ...fields, shared: false }
          : collection === 'calendar'
            ? {
                ...fields,
                organizerId: fields.organizerId ?? request.auth.user._id,
                scheduleVersion: 1,
                shared: false,
              }
            : collection === 'tasks'
              ? {
                  ...fields,
                  sourceType: 'manual',
                  ...(fields.status === 'done' && { completedAt: new Date() }),
                }
              : collection === 'requests'
                ? {
                    ...fields,
                    statusHistory: [
                      {
                        from: null,
                        to: fields.status,
                        actorId: request.auth.user._id,
                        actorName: request.auth.user.name,
                        at: new Date(),
                      },
                    ],
                  }
                : fields,
      );
      if (collection === 'calendar')
        await auditSavedWithConflicts(db, request, 'calendar', record);
      if (collection === 'work')
        await appendWorkVersion(db, request, record, null, 'created');
      if (collection === 'work' && record.serviceScheduleSlotId) {
        await db.collection('serviceScheduleSlots').updateOne(
          {
            _id: record.serviceScheduleSlotId,
            status: 'pending',
            serviceId: record.serviceId,
            deliverableId: record.serviceDeliverableId,
            periodKey: record.servicePeriodKey,
            ...sameScope(record),
          },
          {
            $set: {
              status: 'completed',
              workId: record._id,
              completedAt: record.performedAt,
              updatedAt: new Date(),
            },
          },
        );
      }
      await announce(db, request, collection, module, record, 'create');
      response
        .status(201)
        .json(presentRecord(collection, record, new Date(), request.auth));
    });
    router.patch(path + '/:id', permit('edit'), async (request, response) => {
      const record = await one(request, 'edit');
      const parsed = read(update, request.body);
      if (
        collection === 'tasks' &&
        Object.hasOwn(request.body, 'internalNotes') &&
        !grants(request.auth.role, 'tasks', 'view_internal_notes')
      )
        await deny(
          db,
          request,
          'tasks',
          'view_internal_notes',
          request.params.id,
        );
      const fields = Object.fromEntries(
        Object.keys(request.body).map((key) => [key, parsed[key]]),
      );
      const overrideDoneReason =
        collection === 'tasks' ? fields.overrideDoneReason : undefined;
      if (collection === 'tasks') delete fields.overrideDoneReason;
      const workChangeReason =
        collection === 'work' ? fields.changeReason : undefined;
      if (collection === 'work') delete fields.changeReason;
      if (collection === 'work' && fields.status === 'void')
        throw new HttpError(
          400,
          'Use the void action with a reason for work entries.',
          'WORK_VOID_REQUIRED',
        );
      if (
        collection === 'work' &&
        record.status === 'delivered' &&
        ['units', 'performedAt', 'status', 'evidenceIds', 'evidenceItems'].some(
          (field) => field in fields,
        ) &&
        !workChangeReason
      )
        throw new HttpError(
          400,
          'Add a reason when changing a delivered work entry.',
          'WORK_CHANGE_REASON_REQUIRED',
        );
      if (overrideDoneReason && fields.status !== 'done')
        throw new HttpError(
          400,
          'A completion override reason only applies when setting status to Done.',
          'INVALID_OVERRIDE',
        );
      if (overrideDoneReason) {
        if (
          request.auth.user.userType !== 'admin' ||
          !grants(request.auth.role, 'tasks', 'override_done')
        )
          await deny(db, request, 'tasks', 'override_done', recordId(request));
      }
      if (!Object.keys(fields).length)
        throw new HttpError(400, 'Provide a change.', 'INVALID_INPUT');
      const candidate = { ...record, ...fields };
      await validateRecord(db, request, collection, candidate, record, {
        overrideDoneReason,
      });
      const { _id } = candidate;
      const recurrence =
        collection === 'tasks' ? recurrenceFields(candidate, record) : {};
      const calendarVersion =
        collection === 'calendar'
          ? { scheduleVersion: (record.scheduleVersion ?? 1) + 1 }
          : {};
      const completion =
        collection === 'tasks' &&
        fields.status === 'done' &&
        record.status !== 'done'
          ? { completedAt: new Date() }
          : collection === 'tasks' &&
              fields.status &&
              fields.status !== 'done' &&
              record.status === 'done'
            ? { completedAt: null }
            : {};
      const saved = await records.findOneAndUpdate(
        { _id, updatedAt: record.updatedAt, ...active },
        {
          $set: {
            ...fields,
            ...recurrence,
            ...calendarVersion,
            ...completion,
            updatedAt: new Date(),
          },
          ...(collection === 'requests' &&
            fields.status &&
            fields.status !== record.status && {
              $push: {
                statusHistory: {
                  from: record.status,
                  to: fields.status,
                  actorId: request.auth.user._id,
                  actorName: request.auth.user.name,
                  at: new Date(),
                },
              },
            }),
        },
        { returnDocument: 'after' },
      );
      if (!saved)
        throw new HttpError(
          409,
          'Record changed. Refresh and try again.',
          'RECORD_CHANGED',
        );
      await event(db, request, module, 'edit', saved);
      if (collection === 'calendar')
        await auditSavedWithConflicts(db, request, 'calendar', saved);
      if (collection === 'work') {
        await appendWorkVersion(
          db,
          request,
          saved,
          record,
          workChangeReason ?? 'edited',
        );
      }
      if (overrideDoneReason)
        await audit(db, request, {
          module: 'tasks',
          action: 'override_done',
          recordId: saved._id,
          ...sameScope(saved),
          details: { reason: overrideDoneReason },
        });
      if (collection === 'calendar')
        await records.deleteMany({
          recurrenceSourceId: record._id,
          occurrenceAt: { $gte: new Date() },
        });
      await announce(db, request, collection, module, saved, 'edit');
      response.json(presentRecord(collection, saved, new Date(), request.auth));
    });
    if (module !== 'requests')
      router.delete(
        path + '/:id',
        permit('delete'),
        async (request, response) => {
          const record = await one(request, 'delete');
          if (collection === 'work')
            throw new HttpError(
              405,
              'Use the void action with a reason for work entries.',
              'WORK_VOID_REQUIRED',
            );
          if (
            collection === 'tasks' &&
            (await records.findOne({ parentId: record._id, ...active }))
          ) {
            throw new HttpError(
              409,
              'Archive the active subtasks first.',
              'TASK_HAS_SUBTASKS',
            );
          }
          if (
            collection === 'work' &&
            (await db.collection('approvals').findOne({
              workId: record._id,
              stage: { $ne: 'changes_requested' },
            }))
          ) {
            throw new HttpError(
              409,
              'Work under review or approved cannot be archived.',
              'WORK_IN_REVIEW',
            );
          }
          await records.updateOne(
            { _id: record._id },
            {
              $set: {
                archivedAt: new Date(),
                ...(collection === 'work' && { shared: false }),
              },
            },
          );
          if (collection === 'calendar')
            await records.updateMany(
              { recurrenceSourceId: record._id, archivedAt: null },
              {
                $set: {
                  archivedAt: new Date(),
                  updatedAt: new Date(),
                  shared: false,
                },
              },
            );
          await event(db, request, module, 'archive', record);
          response.sendStatus(204);
        },
      );
  }
  return router;
}
