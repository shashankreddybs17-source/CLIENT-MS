import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { HttpError, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { audit } from '../../security/audit.js';
import { projectQuery } from '../projects/scope.js';
import { auditSavedWithConflicts } from './calendar-conflicts.js';
import {
  active,
  assignedUser,
  event,
  recordQuery,
  scopedRecord,
} from './scope.js';
import { validateCalendarRecord } from './records.js';

const DAY = 86400000;
const teamQuery = z.strictObject({
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
  timeZone: z.string().trim().min(1).max(64),
  weeks: z.coerce
    .number()
    .int()
    .refine((value) => [1, 2].includes(value)),
  clientId: z
    .string()
    .regex(/^[a-f\d]{24}$/i)
    .optional(),
  projectId: z
    .string()
    .regex(/^[a-f\d]{24}$/i)
    .optional(),
  roleId: z
    .string()
    .regex(/^[a-f\d]{24}$/i)
    .optional(),
  type: z
    .union([z.string().max(40), z.array(z.string().max(40)).max(20)])
    .optional(),
});
const moveInput = z.strictObject({
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }).nullable().optional(),
  fromUserId: z
    .string()
    .regex(/^[a-f\d]{24}$/i)
    .optional(),
  toUserId: z
    .string()
    .regex(/^[a-f\d]{24}$/i)
    .optional(),
});

function zodTimeZone(value) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
  } catch {
    throw new HttpError(400, 'Choose a valid time zone.', 'INVALID_TIME_ZONE');
  }
}

function dayKey(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function localDayStart(key, timeZone) {
  const [year, month, day] = key.split('-').map(Number);
  const target = Date.UTC(year, month - 1, day);
  let timestamp = target;
  for (let i = 0; i < 3; i += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(timestamp));
    const p = Object.fromEntries(
      parts.map(({ type, value }) => [type, Number(value)]),
    );
    timestamp +=
      target - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return new Date(timestamp);
}

function nextKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`;
}

function overlapsScope(first, second) {
  return (
    String(first.clientId) === String(second.clientId) &&
    (!first.projectId ||
      !second.projectId ||
      String(first.projectId) === String(second.projectId))
  );
}

async function visibleTeam(db, auth) {
  if (auth.user.userType === 'admin') {
    return db
      .collection('users')
      .find({ userType: 'staff', status: 'active' })
      .sort({ name: 1 })
      .toArray();
  }
  const ownAssignments = await db
    .collection('assignments')
    .find({ userId: auth.user._id })
    .toArray();
  const relevantAssignments = ownAssignments.filter(({ clientId }) => clientId);
  if (!relevantAssignments.length) return [];
  const allAssignments = await db.collection('assignments').find().toArray();
  const colleagueIds = new Set([String(auth.user._id)]);
  for (const assignment of allAssignments) {
    if (relevantAssignments.some((own) => overlapsScope(own, assignment)))
      colleagueIds.add(String(assignment.userId));
  }
  return db
    .collection('users')
    .find({
      _id: { $in: [...colleagueIds].map((id) => new ObjectId(id)) },
      userType: 'staff',
      status: 'active',
    })
    .sort({ name: 1 })
    .toArray();
}

function dayItem(record, module, type, date, extra = {}) {
  const startsAt = record.dueAt ?? record.startsAt ?? record.performedAt;
  return {
    id: String(record._id),
    key: `${module}:${record._id}`,
    module,
    type,
    name: record.name,
    status: record.status ?? null,
    startsAt,
    endsAt: record.endsAt ?? null,
    clientId: String(record.clientId),
    projectId: record.projectId ? String(record.projectId) : null,
    ...extra,
  };
}

export function calendarTeamRoutes(db) {
  const router = Router();
  const permit = (action) => requirePermission(db, 'calendar', action);

  router.get(
    '/calendar-team-feed',
    permit('team.view'),
    async (request, response) => {
      const filters = read(teamQuery, request.query);
      zodTimeZone(filters.timeZone);
      const start = new Date(filters.start);
      const end = new Date(filters.end);
      const expectedDays = filters.weeks * 7;
      if (end <= start || end - start > expectedDays * DAY + 3 * 60 * 60 * 1000)
        throw new HttpError(
          400,
          'Choose a valid one or two week range.',
          'INVALID_RANGE',
        );
      const scopes = [];
      if (filters.projectId) {
        const project = await db.collection('projects').findOne(
          await projectQuery(db, request.auth, 'view', {
            _id: new ObjectId(filters.projectId),
            ...(filters.clientId && {
              clientId: new ObjectId(filters.clientId),
            }),
            ...active,
          }),
          { projection: { _id: 1, clientId: 1 } },
        );
        if (!project) {
          if (request.auth.user.userType === 'staff')
            await deny(db, request, 'projects', 'view', filters.projectId);
          throw new HttpError(
            400,
            'Choose an accessible project.',
            'INVALID_FILTER',
          );
        }
        scopes.push({ clientId: project.clientId, projectId: project._id });
      } else if (filters.clientId) {
        const query = await recordQuery(db, request.auth, 'clients', 'view', {
          _id: new ObjectId(filters.clientId),
        });
        const client = await db
          .collection('clients')
          .findOne(query, { projection: { _id: 1 } });
        if (!client) {
          if (request.auth.user.userType === 'staff')
            await deny(db, request, 'clients', 'view', filters.clientId);
          throw new HttpError(
            400,
            'Choose an accessible client.',
            'INVALID_FILTER',
          );
        }
        scopes.push({ clientId: client._id, projectId: null });
      }

      const [people, settings, roleRows, assignments] = await Promise.all([
        visibleTeam(db, request.auth),
        db.collection('workspaceSettings').findOne({ _id: 'calendarTeam' }),
        db
          .collection('roles')
          .find({}, { projection: { name: 1 } })
          .toArray(),
        db.collection('assignments').find().toArray(),
      ]);
      const roleNames = new Map(
        roleRows.map((role) => [String(role._id), role.name]),
      );
      const roleOptions = [
        ...new Map(
          people
            .filter((person) => roleNames.has(String(person.roleId)))
            .map((person) => [
              String(person.roleId),
              {
                id: String(person.roleId),
                name: roleNames.get(String(person.roleId)),
              },
            ]),
        ).values(),
      ];
      const peopleByRole = filters.roleId
        ? people.filter((person) => String(person.roleId) === filters.roleId)
        : people;
      const queryTypes = filters.type
        ? Array.isArray(filters.type)
          ? filters.type
          : [filters.type]
        : [];
      const cappedSources = new Set();
      const dayKeys = [];
      let cursorKey = dayKey(start, filters.timeZone);
      for (let i = 0; i < expectedDays; i += 1) {
        dayKeys.push(cursorKey);
        cursorKey = nextKey(cursorKey);
      }
      const thresholds = {
        busyItems: settings?.busyItems ?? 4,
        busyMeetingHours: settings?.busyMeetingHours ?? 4,
        overloadedItems: settings?.overloadedItems ?? 7,
        overloadedMeetingHours: settings?.overloadedMeetingHours ?? 6,
      };

      const rows = [];
      for (const person of peopleByRole) {
        const personId = person._id;
        const personAssignments = assignments.filter(
          (assignment) => String(assignment.userId) === String(personId),
        );
        const targetScopes = scopes.length ? scopes : personAssignments;
        const scopeFilter = (record) =>
          (request.auth.user.userType === 'admin' && !scopes.length) ||
          targetScopes.some((scope) => overlapsScope(scope, record));
        const sourceSpecs = [
          {
            collection: 'tasks',
            module: 'tasks',
            type: 'task deadline',
            field: 'dueAt',
            query: {
              assigneeId: personId,
              status: { $ne: 'done' },
              dueAt: { $gte: start, $lt: end },
            },
          },
          {
            collection: 'meetings',
            module: 'meetings',
            type: 'meeting',
            field: 'startsAt',
            query: {
              $or: [
                { 'participants.userId': personId },
                { organizerId: personId },
              ],
              status: 'scheduled',
              startsAt: { $lt: end },
              $and: [
                {
                  $or: [
                    { endsAt: { $gt: start } },
                    { endsAt: null, startsAt: { $gte: start } },
                  ],
                },
              ],
            },
          },
          {
            collection: 'calendar',
            module: 'calendar',
            type: 'event',
            field: 'startsAt',
            query: {
              $or: [{ participantIds: personId }, { organizerId: personId }],
              startsAt: { $lt: end },
              $and: [
                {
                  $or: [
                    { endsAt: { $gt: start } },
                    { endsAt: null, startsAt: { $gte: start } },
                  ],
                },
              ],
            },
          },
          {
            collection: 'requests',
            module: 'requests',
            type: 'request deadline',
            field: 'dueAt',
            query: {
              ownerId: personId,
              status: { $nin: ['resolved', 'rejected', 'closed'] },
              dueAt: { $gte: start, $lt: end },
            },
          },
          {
            collection: 'work',
            module: 'work',
            type: 'delivered work',
            field: 'performedAt',
            query: {
              createdBy: personId,
              status: { $in: ['delivered', null] },
              performedAt: { $gte: start, $lt: end },
            },
          },
        ];
        const items = [];
        const personCapped = new Set();
        for (const spec of sourceSpecs) {
          if (!grants(request.auth.role, spec.module, 'view')) continue;
          const query = {
            archivedAt: null,
            ...spec.query,
            ...(filters.clientId && {
              clientId: new ObjectId(filters.clientId),
            }),
            ...(filters.projectId && {
              projectId: new ObjectId(filters.projectId),
            }),
          };
          const rowsFound = await db
            .collection(spec.collection)
            .find(
              await recordQuery(db, request.auth, spec.module, 'view', query),
            )
            .sort({ [spec.field]: 1 })
            .limit(501)
            .toArray();
          if (rowsFound.length > 500) {
            personCapped.add(spec.type);
            cappedSources.add(spec.type);
          }
          for (const record of rowsFound.slice(0, 500)) {
            if (!scopeFilter(record)) continue;
            const actualType =
              spec.module === 'calendar' ? (record.kind ?? 'event') : spec.type;
            if (queryTypes.length && !queryTypes.includes(actualType)) continue;
            items.push(
              dayItem(record, spec.module, actualType, record[spec.field], {
                ...(spec.collection === 'calendar' && {
                  participantIds: (record.participantIds ?? []).map(String),
                }),
                ...(spec.collection === 'meetings' && {
                  participants: (record.participants ?? []).map(
                    ({ userId, name, joinedAt }) => ({
                      userId: String(userId),
                      name,
                      joinedAt: joinedAt ?? null,
                    }),
                  ),
                }),
              }),
            );
          }
        }
        const taskIds = items
          .filter((item) => item.module === 'tasks')
          .map((item) => new ObjectId(item.id));
        if (
          taskIds.length &&
          grants(request.auth.role, 'services', 'schedule.view')
        ) {
          const serviceTasks = await db
            .collection('tasks')
            .find({
              _id: { $in: taskIds },
              serviceScheduleSlotId: { $ne: null },
              archivedAt: null,
            })
            .toArray();
          const slotIds = serviceTasks.map(
            (task) => task.serviceScheduleSlotId,
          );
          const slots = slotIds.length
            ? await db
                .collection('serviceScheduleSlots')
                .find({
                  _id: { $in: slotIds },
                  dueAt: { $gte: start, $lt: end },
                  status: 'pending',
                  archivedAt: null,
                })
                .toArray()
            : [];
          for (const slot of slots) {
            if (
              !scopeFilter(slot) ||
              (queryTypes.length && !queryTypes.includes('scheduled work'))
            )
              continue;
            items.push(dayItem(slot, 'services', 'scheduled work', slot.dueAt));
          }
        }
        const clientIds = [...new Set(items.map((item) => item.clientId))].map(
          (id) => new ObjectId(id),
        );
        const projectIds = [
          ...new Set(items.map((item) => item.projectId).filter(Boolean)),
        ].map((id) => new ObjectId(id));
        const [clients, projects] = await Promise.all([
          clientIds.length
            ? db
                .collection('clients')
                .find({ _id: { $in: clientIds } }, { projection: { name: 1 } })
                .toArray()
            : [],
          projectIds.length
            ? db
                .collection('projects')
                .find({ _id: { $in: projectIds } }, { projection: { name: 1 } })
                .toArray()
            : [],
        ]);
        const clientNames = new Map(
          clients.map((value) => [String(value._id), value.name]),
        );
        const projectNames = new Map(
          projects.map((value) => [String(value._id), value.name]),
        );
        const days = dayKeys.map((key) => {
          const dayStart = localDayStart(key, filters.timeZone);
          const nextStart = localDayStart(nextKey(key), filters.timeZone);
          const dayItems = items
            .filter((item) => {
              if (
                ['calendar', 'meetings'].includes(item.module) &&
                item.endsAt
              ) {
                return (
                  new Date(item.startsAt) < nextStart &&
                  new Date(item.endsAt) > dayStart
                );
              }
              return dayKey(item.startsAt, filters.timeZone) === key;
            })
            .map((item) => ({
              ...item,
              clientName: clientNames.get(item.clientId) ?? '',
              projectName: item.projectId
                ? (projectNames.get(item.projectId) ?? '')
                : '',
            }))
            .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
          const meetings = dayItems.filter((item) => item.type === 'meeting');
          const meetingMinutes = meetings.reduce((sum, item) => {
            const startMs = Math.max(
              dayStart.getTime(),
              new Date(item.startsAt).getTime(),
            );
            const endMs = Math.min(
              nextStart.getTime(),
              new Date(
                item.endsAt ?? new Date(item.startsAt).getTime() + 3600000,
              ).getTime(),
            );
            return sum + Math.max(0, endMs - startMs) / 60000;
          }, 0);
          const openTaskCount = dayItems.filter(
            (item) => item.module === 'tasks' && item.status !== 'done',
          ).length;
          const hours = meetingMinutes / 60;
          const count = dayItems.length;
          const load =
            count >= thresholds.overloadedItems ||
            hours >= thresholds.overloadedMeetingHours
              ? 'overloaded'
              : count >= thresholds.busyItems ||
                  hours >= thresholds.busyMeetingHours
                ? 'busy'
                : count
                  ? 'normal'
                  : 'free';
          return {
            date: key,
            items: dayItems,
            cappedSources: [...personCapped],
            workload: {
              itemCount: count,
              meetingHours: Math.round(hours * 100) / 100,
              openTasksDue: openTaskCount,
              load,
              percent: Math.min(
                100,
                Math.round(
                  Math.max(
                    count / thresholds.overloadedItems,
                    hours / thresholds.overloadedMeetingHours,
                  ) * 100,
                ),
              ),
            },
          };
        });
        const allItems = days.flatMap((item) => item.items);
        const uniqueItems = new Set(allItems.map((item) => item.key));
        rows.push({
          id: String(personId),
          name: person.name,
          role: roleNames.get(String(person.roleId)) ?? 'Staff',
          avatar: person.name?.slice(0, 1).toUpperCase() ?? '?',
          days,
          totals: {
            itemCount: uniqueItems.size,
            meetingHours:
              Math.round(
                days.reduce(
                  (sum, item) => sum + item.workload.meetingHours,
                  0,
                ) * 100,
              ) / 100,
            openTasksDue: days.reduce(
              (sum, item) => sum + item.workload.openTasksDue,
              0,
            ),
          },
        });
      }
      response.json({
        start,
        end,
        weeks: filters.weeks,
        days: dayKeys,
        thresholds,
        roles: roleOptions,
        cappedSources: [...cappedSources],
        staff: rows,
      });
    },
  );

  router.patch(
    '/calendar-team-items/:collection/:id/reschedule',
    permit('team.view'),
    async (request, response) => {
      const collection = request.params.collection;
      if (!['tasks', 'calendar'].includes(collection))
        throw new HttpError(404, 'Calendar item not found.', 'NOT_FOUND');
      const module = collection;
      const id = read(z.string().regex(/^[a-f\d]{24}$/i), request.params.id);
      const current = await scopedRecord(
        db,
        request,
        module,
        collection,
        'edit',
        { _id: new ObjectId(id), ...active },
      );
      if (collection === 'calendar' && current.kind !== 'event')
        throw new HttpError(
          400,
          'Only standalone events can be moved in the team schedule.',
          'INVALID_TEAM_MOVE',
        );
      const values = read(moveInput, request.body);
      const date = new Date(values.startsAt);
      const changes = {};
      if (collection === 'tasks') changes.dueAt = date;
      else {
        const duration = current.endsAt
          ? new Date(current.endsAt).getTime() -
            new Date(current.startsAt).getTime()
          : null;
        changes.startsAt = date;
        changes.endsAt = values.endsAt
          ? new Date(values.endsAt)
          : duration === null
            ? null
            : new Date(date.getTime() + duration);
      }
      if (values.toUserId && values.toUserId !== values.fromUserId) {
        if (!grants(request.auth.role, 'team', 'edit')) {
          await audit(db, request, {
            module: 'team',
            action: 'edit_assignment',
            outcome: 'denied',
            recordId: current._id,
            clientId: current.clientId,
            projectId: current.projectId ?? null,
          });
          throw new HttpError(
            403,
            'You do not have permission to reassign this item to another person.',
            'ACCESS_DENIED',
          );
        }
        const newAssignee = new ObjectId(values.toUserId);
        await assignedUser(db, current, newAssignee);
        if (collection === 'tasks') changes.assigneeId = newAssignee;
        else {
          const source = values.fromUserId
            ? new ObjectId(values.fromUserId)
            : null;
          if (source && current.organizerId?.equals(source))
            changes.organizerId = newAssignee;
          else if (
            source &&
            (current.participantIds ?? []).some((id) => id.equals(source))
          )
            changes.participantIds = [
              ...(current.participantIds ?? []).filter(
                (id) => !id.equals(source),
              ),
              newAssignee,
            ];
          else
            throw new HttpError(
              400,
              'Choose an event participant or organizer to reassign.',
              'INVALID_ASSIGNEE',
            );
        }
      }
      if (collection === 'calendar')
        await validateCalendarRecord(
          db,
          request,
          { ...current, ...changes },
          current,
        );
      else if (changes.assigneeId)
        await assignedUser(db, current, changes.assigneeId);
      const updated = await db.collection(collection).findOneAndUpdate(
        { _id: current._id, updatedAt: current.updatedAt, ...active },
        {
          $set: {
            ...changes,
            ...(collection === 'calendar' && {
              scheduleVersion: (current.scheduleVersion ?? 1) + 1,
            }),
            updatedAt: new Date(),
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated)
        throw new HttpError(
          409,
          'Calendar item changed. Refresh and retry.',
          'RECORD_CHANGED',
        );
      await event(db, request, module, 'team_reschedule', updated);
      if (collection === 'calendar')
        await auditSavedWithConflicts(db, request, module, updated);
      response.json(publicRecord(updated));
    },
  );

  return router;
}
