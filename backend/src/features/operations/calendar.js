import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, objectId, publicRecord, read } from '../../http.js';
import {
  deny,
  requirePermission,
  scopedQuery,
} from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { projectDeadlines } from '../projects/deadlines.js';
import { projectQuery } from '../projects/scope.js';
import { validateCalendarRecord } from './records.js';
import { instant } from './schemas.js';
import { calendarTeamRoutes } from './calendar-team.js';
import {
  auditSavedWithConflicts,
  conflictInput,
  findFreeSlots,
  findParticipantConflicts,
} from './calendar-conflicts.js';
import {
  active,
  assertScope,
  event as auditEvent,
  insertRecord,
  recordId,
  recordQuery,
  scopeFilters,
  scopedRecord,
} from './scope.js';

const day = 86400000;
const types = [
  'event',
  'work',
  'content',
  'deadline',
  'task deadline',
  'project deadline',
  'milestone',
  'deliverable',
  'meeting',
  'request deadline',
  'scheduled work',
  'delivered work',
];
const openRequestStatuses = [
  'new',
  'review',
  'accepted',
  'in_progress',
  'open',
  'in_review',
];
const sources = [
  {
    collection: 'calendar',
    module: 'calendar',
    field: 'startsAt',
    type: 'event',
    staffField: 'participantIds',
  },
  {
    collection: 'tasks',
    module: 'tasks',
    field: 'dueAt',
    type: 'task deadline',
    staffField: 'assigneeId',
    statusField: 'status',
  },
  {
    collection: 'meetings',
    module: 'meetings',
    field: 'startsAt',
    type: 'meeting',
    staffField: 'participants.userId',
    statusField: 'status',
  },
  {
    collection: 'requests',
    module: 'requests',
    field: 'dueAt',
    type: 'request deadline',
    staffField: 'ownerId',
    statusField: 'status',
  },
  {
    collection: 'serviceScheduleSlots',
    module: 'services',
    field: 'dueAt',
    type: 'scheduled work',
  },
  {
    collection: 'work',
    module: 'work',
    field: 'performedAt',
    type: 'delivered work',
    staffField: 'createdBy',
    statusField: 'status',
  },
];

const filterValues = (values) =>
  z
    .union([z.enum(values), z.array(z.enum(values)).max(20)])
    .optional()
    .transform((value) =>
      value === undefined ? [] : Array.isArray(value) ? value : [value],
    );

const filtersInput = scopeFilters.extend({
  start: instant,
  end: instant,
  q: z.string().trim().max(120).default(''),
  type: filterValues(types),
  status: z
    .union([
      z.string().trim().max(40),
      z.array(z.string().trim().max(40)).max(20),
    ])
    .optional()
    .transform((value) =>
      value === undefined ? [] : Array.isArray(value) ? value : [value],
    ),
  staffId: objectId.optional(),
  mineOnly: z.coerce.boolean().default(false),
});
const savedFilter = z.strictObject({
  name: z.string().trim().min(1).max(40),
  clientId: z.string().max(24).default(''),
  projectId: z.string().max(24).default(''),
  type: z
    .union([z.string().max(40), z.array(z.string().max(40)).max(20)])
    .default([]),
  status: z
    .union([z.string().max(40), z.array(z.string().max(40)).max(20)])
    .default([]),
  staffId: z.string().max(24).default(''),
  q: z.string().trim().max(120).default(''),
  mineOnly: z.boolean().default(false),
  hiddenTypes: z.array(z.string().max(40)).max(20).default([]),
  sideColumnCollapsed: z.boolean().optional(),
});
const preferencesInput = z.strictObject({
  view: z.enum(['month', 'week', 'day', 'agenda']),
  weekStartsOn: z.number().int().min(0).max(6),
  workStartMinutes: z.number().int().min(0).max(1439),
  workEndMinutes: z.number().int().min(1).max(1440),
  timeZone: z.string().trim().min(1).max(64),
  savedFilters: z.array(savedFilter).max(10),
  hiddenTypes: z.array(z.enum(types)).max(20).default([]),
  sideColumnCollapsed: z.boolean().default(false),
});
const duplicateInput = z.strictObject({
  operationKey: z.uuid(),
  startsAt: instant.optional(),
  endsAt: instant.nullable().optional(),
});
const rescheduleInput = z.strictObject({
  startsAt: instant,
  endsAt: instant.nullable(),
});

function escaped(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateRange({ start, end }) {
  if (end <= start || end - start > 100 * day)
    throw new HttpError(
      400,
      'Choose a calendar range of up to 100 days.',
      'INVALID_RANGE',
    );
}

async function authorizedFilters(db, request) {
  const filters = read(filtersInput, request.query);
  validateRange(filters);
  if (filters.clientId) {
    const query = await scopedQuery(
      db,
      request.auth,
      'clients',
      'view',
      '_id',
      undefined,
      { _id: filters.clientId, ...active },
    );
    if (!(await db.collection('clients').findOne(query))) {
      if (request.auth.user.userType !== 'admin')
        await deny(db, request, 'clients', 'view', filters.clientId);
      throw new HttpError(400, 'Choose an active client.', 'INVALID_FILTER');
    }
  }
  if (filters.projectId) {
    const project = await db.collection('projects').findOne(
      await projectQuery(db, request.auth, 'view', {
        _id: filters.projectId,
        ...(filters.clientId && { clientId: filters.clientId }),
        ...active,
      }),
      { projection: { _id: 1, clientId: 1 } },
    );
    if (!project) {
      if (request.auth.user.userType !== 'admin')
        await deny(db, request, 'projects', 'view', filters.projectId);
      throw new HttpError(
        400,
        'Choose an accessible project.',
        'INVALID_FILTER',
      );
    }
    filters.clientId = project.clientId;
  }
  if (filters.mineOnly) {
    if (request.auth.user.userType !== 'admin')
      await deny(db, request, 'calendar', 'view');
    filters.staffId = request.auth.user._id;
  }
  if (filters.staffId) {
    const selfOnly =
      filters.staffId.equals(request.auth.user._id) &&
      (request.auth.user.userType === 'staff' || filters.mineOnly);
    if (!grants(request.auth.role, 'team', 'view') && !selfOnly)
      await deny(db, request, 'team', 'view', filters.staffId);
    if (
      request.auth.user.userType === 'staff' &&
      !filters.staffId.equals(request.auth.user._id)
    )
      await deny(db, request, 'team', 'view', filters.staffId);
    const person = await db.collection('users').findOne({
      _id: filters.staffId,
      status: 'active',
      userType: { $in: ['admin', 'staff'] },
    });
    if (!person)
      throw new HttpError(
        400,
        'Choose an active team member.',
        'INVALID_FILTER',
      );
  }
  return filters;
}

function inInterval(field, start, end, includeSpanning = false) {
  if (!includeSpanning) return { [field]: { $gte: start, $lt: end } };
  return {
    [field]: { $lt: end },
    $and: [
      {
        $or: [
          { endsAt: { $gt: start } },
          { endsAt: null, [field]: { $gte: start } },
        ],
      },
    ],
  };
}

function eventEntry(record, source, now) {
  const startsAt = record[source.field];
  const overdue =
    source.type !== 'delivered work' &&
    Boolean(
      startsAt &&
      startsAt < now &&
      (record.status
        ? !['done', 'completed', 'resolved', 'closed', 'cancelled'].includes(
            record.status,
          )
        : false),
    );
  return {
    id: String(record._id),
    eventKey: source.module + ':' + source.type + ':' + record._id,
    name: record.name,
    type:
      source.module === 'calendar' ? (record.kind ?? source.type) : source.type,
    module: source.module,
    status: record.status ?? null,
    startsAt,
    endsAt: record.endsAt ?? null,
    allDay: Boolean(record.allDay),
    timezone: record.timezone ?? null,
    description: record.description ?? '',
    location: record.location ?? '',
    meetingLink: record.meetingLink ?? record.link ?? null,
    clientId: record.clientId,
    projectId: record.projectId,
    overdue,
    ...(source.module === 'meetings' && {
      organizerId: record.organizerId ? String(record.organizerId) : null,
      organizerName: record.organizerName ?? null,
      participants: (record.participants ?? []).map((participant) => ({
        userId: String(participant.userId),
        name: participant.name,
        joinedAt: participant.joinedAt ?? null,
      })),
      purpose: record.purpose ?? '',
    }),
    ...(source.module === 'services' && {
      serviceId: String(record.serviceId),
      serviceDeliverableId: String(record.deliverableId),
      servicePeriodKey: record.periodKey,
      targetUnits: record.targetUnits,
    }),
    ...(source.module === 'work' && {
      serviceId: record.serviceId ? String(record.serviceId) : null,
      serviceDeliverableId: record.serviceDeliverableId
        ? String(record.serviceDeliverableId)
        : null,
      servicePeriodKey: record.servicePeriodKey ?? null,
      taskId: record.taskId ? String(record.taskId) : null,
      units: record.units,
      category: record.category,
    }),
    ...(source.module === 'tasks' && {
      assigneeId: record.assigneeId ? String(record.assigneeId) : null,
      projectMilestoneId: record.projectMilestoneId
        ? String(record.projectMilestoneId)
        : null,
      projectDeliverableId: record.projectDeliverableId
        ? String(record.projectDeliverableId)
        : null,
    }),
    ...(source.module === 'requests' && {
      ownerId: record.ownerId ? String(record.ownerId) : null,
    }),
    ...(source.module === 'work' && {
      createdBy: record.createdBy ? String(record.createdBy) : null,
    }),
    ...(source.module === 'calendar' && {
      organizerId: record.organizerId ? String(record.organizerId) : null,
      participantIds: (record.participantIds ?? []).map(String),
      recurrenceSourceId: record.recurrenceSourceId
        ? String(record.recurrenceSourceId)
        : null,
    }),
  };
}

async function feed(db, request, filters, now = new Date()) {
  const search = filters.q ? new RegExp(escaped(filters.q), 'i') : null;
  const filterScope = {
    ...(filters.clientId && { clientId: filters.clientId }),
    ...(filters.projectId && { projectId: filters.projectId }),
  };
  const groups = [];
  const cappedSources = [];
  if (grants(request.auth.role, 'projects', 'view')) {
    let projectFilter = {
      ...active,
      ...(filters.clientId && { clientId: filters.clientId }),
      ...(filters.projectId && { _id: filters.projectId }),
    };
    if (filters.staffId) {
      const assignments = await db
        .collection('assignments')
        .find({ userId: filters.staffId })
        .toArray();
      const scopes = assignments.map((assignment) =>
        assignment.projectId
          ? { _id: assignment.projectId }
          : { clientId: assignment.clientId },
      );
      projectFilter = {
        $and: [projectFilter, scopes.length ? { $or: scopes } : { _id: null }],
      };
    }
    let projectRows = await projectDeadlines(db, request.auth, {
      ...filterScope,
      ...(filters.projectId && { projectId: filters.projectId }),
      start: filters.start,
      end: filters.end,
    });
    if (projectRows.cappedSources.length)
      cappedSources.push(...projectRows.cappedSources);
    projectRows = projectRows.items;
    if (filters.staffId) {
      const projects = await db
        .collection('projects')
        .find(await projectQuery(db, request.auth, 'view', projectFilter))
        .project({ _id: 1 })
        .toArray();
      const allowedProjects = new Set(projects.map(({ _id }) => String(_id)));
      projectRows = projectRows.filter((row) =>
        allowedProjects.has(String(row.projectId)),
      );
    }
    if (search)
      projectRows = projectRows.filter((row) => search.test(row.name));
    if (filters.type.length)
      projectRows = projectRows.filter((row) =>
        filters.type.includes(row.type),
      );
    if (filters.status.length)
      projectRows = projectRows.filter((row) =>
        filters.status.includes(row.status),
      );
    groups.push(
      projectRows.map((row) => ({
        ...row,
        eventKey: `projects:${row.type}:${row.id}`,
        overdue: Boolean(
          row.startsAt < new Date() &&
          row.status &&
          !['done', 'completed'].includes(row.status),
        ),
      })),
    );
  }

  const reads = sources
    .filter(({ module, type }) =>
      grants(
        request.auth.role,
        module,
        type === 'scheduled work' ? 'schedule.view' : 'view',
      ),
    )
    .filter(({ type }) => !(filters.staffId && type === 'scheduled work'))
    .map(async (source) => {
      const { projectId, ...scope } = filterScope;
      const interval = inInterval(
        source.field,
        filters.start,
        filters.end,
        ['calendar', 'meetings'].includes(source.collection),
      );
      const query = {
        ...scope,
        ...interval,
        ...active,
        ...(search && { name: search }),
        ...(source.statusField &&
          filters.status.length && {
            [source.statusField]: { $in: filters.status },
          }),
        ...(source.module === 'requests' && {
          status: { $in: openRequestStatuses },
        }),
        ...(source.type === 'scheduled work' && { status: 'pending' }),
        ...(source.type === 'delivered work' && { status: 'delivered' }),
        ...(filters.staffId &&
          source.staffField === 'participants.userId' && {
            participants: { $elemMatch: { userId: filters.staffId } },
          }),
        ...(filters.staffId &&
          source.staffField !== 'participants.userId' &&
          source.staffField !== 'participantIds' && {
            [source.staffField]: filters.staffId,
          }),
        ...(filters.staffId &&
          source.staffField === 'participantIds' && {
            $or: [
              { participantIds: filters.staffId },
              { organizerId: filters.staffId },
            ],
          }),
      };
      const records = await db
        .collection(source.collection)
        .find(
          await recordQuery(db, request.auth, source.module, 'view', {
            ...query,
            ...(projectId && { projectId }),
          }),
        )
        .sort({ [source.field]: 1 })
        .limit(501)
        .toArray();
      if (records.length > 500) cappedSources.push(source.type);
      const meetingOrganizerNames =
        source.module === 'meetings'
          ? new Map(
              (
                await db
                  .collection('users')
                  .find({
                    _id: {
                      $in: records
                        .map(({ organizerId }) => organizerId)
                        .filter(Boolean),
                    },
                  })
                  .project({ name: 1 })
                  .toArray()
              ).map((person) => [String(person._id), person.name]),
            )
          : null;
      return records.slice(0, 500).map((record) => ({
        ...eventEntry(record, source, now),
        ...(source.module === 'meetings' && {
          organizerName:
            meetingOrganizerNames.get(String(record.organizerId)) ?? '',
        }),
      }));
    });
  groups.push(...(await Promise.all(reads)));
  const items = groups
    .flat()
    .filter((item) => !filters.type.length || filters.type.includes(item.type))
    .filter(
      (item) => !filters.status.length || filters.status.includes(item.status),
    )
    .sort((first, second) => first.startsAt - second.startsAt);
  const clientIds = [...new Set(items.map(({ clientId }) => String(clientId)))];
  const projectIds = [
    ...new Set(
      items
        .map(({ projectId }) => projectId)
        .filter(Boolean)
        .map(String),
    ),
  ];
  const peopleIds = [
    ...new Set(
      items
        .flatMap((item) => [
          item.assigneeId,
          item.ownerId,
          item.createdBy,
          item.organizerId,
          ...(item.participants ?? []).map(({ userId }) => userId),
        ])
        .filter(Boolean)
        .map(String),
    ),
  ];
  const [clients, projects, people] = await Promise.all([
    clientIds.length
      ? db
          .collection('clients')
          .find({
            _id: { $in: clientIds.map((id) => new ObjectId(id)) },
            ...active,
          })
          .project({ name: 1 })
          .toArray()
      : [],
    projectIds.length
      ? db
          .collection('projects')
          .find({
            _id: { $in: projectIds.map((id) => new ObjectId(id)) },
            ...active,
          })
          .project({ name: 1 })
          .toArray()
      : [],
    peopleIds.length
      ? db
          .collection('users')
          .find({ _id: { $in: peopleIds.map((id) => new ObjectId(id)) } })
          .project({ name: 1 })
          .toArray()
      : [],
  ]);
  const clientNames = new Map(
    clients.map((row) => [String(row._id), row.name]),
  );
  const projectNames = new Map(
    projects.map((row) => [String(row._id), row.name]),
  );
  const personNames = new Map(people.map((row) => [String(row._id), row.name]));
  const decorated = items.map((item) => {
    const assigneeId =
      item.assigneeId ?? item.ownerId ?? item.createdBy ?? null;
    return {
      ...item,
      clientName: clientNames.get(String(item.clientId)) ?? '',
      projectName: projectNames.get(String(item.projectId)) ?? '',
      assigneeId: assigneeId ? String(assigneeId) : null,
      assigneeName: assigneeId
        ? (personNames.get(String(assigneeId)) ?? '')
        : '',
      organizerName:
        item.organizerName || personNames.get(String(item.organizerId)) || '',
      participants: (item.participants ?? []).map((participant) => ({
        ...participant,
        name:
          participant.name || personNames.get(String(participant.userId)) || '',
      })),
      projectMilestoneId: item.projectMilestoneId
        ? String(item.projectMilestoneId)
        : null,
      projectDeliverableId: item.projectDeliverableId
        ? String(item.projectDeliverableId)
        : null,
    };
  });
  return { items: decorated, cappedSources: [...new Set(cappedSources)] };
}

function icsEscape(value) {
  return String(value ?? '')
    .replaceAll('\\', '\\\\')
    .replaceAll(';', '\\;')
    .replaceAll(',', '\\,')
    .replaceAll('\n', '\\n');
}

function icsDate(value, timeZone, dateOnly = false) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(!dateOnly && {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }),
  }).formatToParts(value);
  const field = (name) => parts.find((part) => part.type === name)?.value;
  const localDate = field('year') + field('month') + field('day');
  if (dateOnly) return `;VALUE=DATE:${localDate}`;
  return `;TZID=${timeZone}:${localDate}T${field('hour')}${field('minute')}${field('second')}`;
}

export function calendarRoutes(db) {
  const router = Router();
  const view = requirePermission(db, 'calendar', 'view');
  const edit = requirePermission(db, 'calendar', 'edit');
  const conflictSchema = conflictInput(z);
  router.post('/calendar-conflicts/check', async (request, response) => {
    const input = read(conflictSchema, request.body);
    const action = input.recordId ? 'edit' : 'create';
    if (!grants(request.auth.role, input.module, action))
      await deny(db, request, input.module, action);
    const scope = {
      clientId: new ObjectId(input.clientId),
      projectId: input.projectId ? new ObjectId(input.projectId) : null,
    };
    await assertScope(db, request, input.module, action, scope);
    const user = await db
      .collection('users')
      .findOne(
        { _id: request.auth.user._id },
        { projection: { 'calendarPreferences.timeZone': 1 } },
      );
    const timeZone = user?.calendarPreferences?.timeZone ?? input.timeZone;
    const participants = await findParticipantConflicts(db, request.auth, {
      ...input,
      clientId: scope.clientId,
      projectId: scope.projectId,
      participantIds: input.participantIds.map((id) => new ObjectId(id)),
      timeZone,
    });
    let freeSlots = [];
    if (input.findTime && input.durationMinutes) {
      freeSlots = await findFreeSlots(db, request.auth, {
        scope,
        participantIds: input.participantIds.map((id) => new ObjectId(id)),
        durationMinutes: input.durationMinutes,
        timeZone,
      });
    }
    response.json({ timeZone, participants, freeSlots });
  });
  router.post(
    '/calendar/:id/duplicate',
    requirePermission(db, 'calendar', 'create'),
    async (request, response) => {
      const source = await scopedRecord(
        db,
        request,
        'calendar',
        'calendar',
        'view',
        { _id: recordId(request) },
      );
      const input = read(duplicateInput, request.body);
      const query = await recordQuery(db, request.auth, 'calendar', 'view', {
        duplicateKey: input.operationKey,
        scheduleVersion: 1,
      });
      const prior = await db.collection('calendar').findOne(query);
      if (prior) return response.json(publicRecord(prior));
      const fields = {
        name: source.name,
        description: source.description,
        startsAt: input.startsAt ?? source.startsAt,
        endsAt: input.endsAt === undefined ? source.endsAt : input.endsAt,
        allDay: source.allDay,
        kind: source.kind,
        location: source.location,
        meetingLink: source.meetingLink,
        organizerId: request.auth.user._id,
        participantIds: source.participantIds ?? [],
        timezone: source.timezone ?? 'UTC',
        recurrence: 'none',
        recurrenceInterval: 1,
        recurrenceUntil: null,
        recurrencePaused: false,
        reminders: source.reminders ?? [],
        duplicateKey: input.operationKey,
        shared: false,
        clientId: source.clientId,
        projectId: source.projectId ?? null,
      };
      await assertScope(db, request, 'calendar', 'create', fields);
      await validateCalendarRecord(db, request, { ...fields, _id: source._id });
      try {
        const record = await insertRecord(
          db,
          request,
          'calendar',
          'calendar',
          fields,
        );
        await auditSavedWithConflicts(db, request, 'calendar', record);
        return response.status(201).json(publicRecord(record));
      } catch (error) {
        if (error.code !== 11000) throw error;
        const saved = await db.collection('calendar').findOne(query);
        if (saved) return response.json(publicRecord(saved));
        throw new HttpError(
          409,
          'This duplicate request key was used.',
          'DUPLICATE_REQUEST',
        );
      }
    },
  );
  router.patch('/calendar/:id/reschedule', edit, async (request, response) => {
    const existing = await scopedRecord(
      db,
      request,
      'calendar',
      'calendar',
      'edit',
      { _id: recordId(request) },
    );
    const values = read(rescheduleInput, request.body);
    if (
      existing.startsAt.getTime() === values.startsAt.getTime() &&
      (existing.endsAt?.getTime() ?? null) ===
        (values.endsAt?.getTime() ?? null)
    )
      return response.json(existing);
    const candidate = { ...existing, ...values };
    await validateCalendarRecord(db, request, candidate, existing);
    const saved = await db.collection('calendar').findOneAndUpdate(
      { _id: existing._id, updatedAt: existing.updatedAt, ...active },
      {
        $set: {
          ...values,
          scheduleVersion: (existing.scheduleVersion ?? 1) + 1,
          updatedAt: new Date(),
        },
      },
      { returnDocument: 'after' },
    );
    if (!saved)
      throw new HttpError(
        409,
        'Event changed. Refresh and retry.',
        'RECORD_CHANGED',
      );
    await auditEvent(db, request, 'calendar', 'reschedule', saved);
    await auditSavedWithConflicts(db, request, 'calendar', saved);
    await db.collection('calendar').deleteMany({
      recurrenceSourceId: existing._id,
      occurrenceAt: { $gte: new Date() },
    });
    return response.json(publicRecord(saved));
  });
  router.get('/calendar-feed', view, async (request, response) => {
    const filters = await authorizedFilters(db, request);
    const result = await feed(db, request, filters);
    response.json(request.query.includeMeta === 'true' ? result : result.items);
  });
  router.use(calendarTeamRoutes(db));
  router.get('/calendar-preferences', view, async (request, response) => {
    const stored = await db
      .collection('users')
      .findOne(
        { _id: request.auth.user._id },
        { projection: { calendarPreferences: 1 } },
      );
    response.json({
      view: 'month',
      weekStartsOn: 1,
      workStartMinutes: 540,
      workEndMinutes: 1020,
      timeZone: 'UTC',
      savedFilters: [],
      ...stored?.calendarPreferences,
      viewSaved: Boolean(stored?.calendarPreferences?.view),
    });
  });
  router.put('/calendar-preferences', edit, async (request, response) => {
    const preferences = read(preferencesInput, request.body);
    if (preferences.workEndMinutes <= preferences.workStartMinutes)
      throw new HttpError(
        400,
        'Working hours must end after they start.',
        'INVALID_PREFERENCES',
      );
    try {
      new Intl.DateTimeFormat('en', { timeZone: preferences.timeZone });
    } catch {
      throw new HttpError(
        400,
        'Choose a valid time zone.',
        'INVALID_PREFERENCES',
      );
    }
    await db
      .collection('users')
      .updateOne(
        { _id: request.auth.user._id },
        { $set: { calendarPreferences: preferences } },
      );
    response.json(preferences);
  });
  router.get('/calendar-export.ics', view, async (request, response) => {
    const filters = await authorizedFilters(db, request);
    const { items: entries } = await feed(db, request, filters);
    const user = await db
      .collection('users')
      .findOne(
        { _id: request.auth.user._id },
        { projection: { calendarPreferences: 1 } },
      );
    const timeZone = user?.calendarPreferences?.timeZone ?? 'UTC';
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Client Management Portal//Calendar//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-TIMEZONE:' + icsEscape(timeZone),
    ];
    for (const item of entries) {
      lines.push(
        'BEGIN:VEVENT',
        'UID:' + item.eventKey + '@client-management',
        'SUMMARY:' + icsEscape(item.name),
        ...(item.location ? ['LOCATION:' + icsEscape(item.location)] : []),
        ...(item.description
          ? ['DESCRIPTION:' + icsEscape(item.description)]
          : []),
        'DTSTART' + icsDate(item.startsAt, timeZone, item.allDay),
        ...(item.endsAt
          ? ['DTEND' + icsDate(item.endsAt, timeZone, item.allDay)]
          : []),
        'END:VEVENT',
      );
    }
    lines.push('END:VCALENDAR');
    response
      .set('Content-Type', 'text/calendar; charset=utf-8')
      .set('Content-Disposition', 'attachment; filename="calendar.ics"')
      .send(lines.join('\r\n') + '\r\n');
  });
  return router;
}
