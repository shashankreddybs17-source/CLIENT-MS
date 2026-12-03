import { Router } from 'express';
import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { HttpError, name, objectId, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { notify } from './notifications.js';
import { firstSlot, reminderAt } from './reminders.js';
import { description, httpLink, instant } from './schemas.js';
import { auditSavedWithConflicts } from './calendar-conflicts.js';
import {
  active,
  assertScope,
  assignedUser,
  cleanRecords,
  event,
  insertRecord,
  recordId,
  recordQuery,
  scopedRecord,
  scopeFields,
  scopeFilters,
} from './scope.js';

const fields = {
  name,
  description,
  purpose: z.string().trim().max(300).default(''),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .default('UTC')
    .refine((value) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }, 'Choose a valid time zone.'),
  agenda: z.string().trim().max(4000).default(''),
  prepNotes: z.string().trim().max(4000).default(''),
  minutes: z.string().trim().max(4000).default(''),
  startsAt: instant,
  endsAt: instant,
  link: httpLink,
  participantIds: z
    .array(objectId)
    .min(1)
    .max(50)
    .refine(
      (ids) => new Set(ids.map(String)).size === ids.length,
      'Choose different participants.',
    ),
};
const schema = z.strictObject({ ...scopeFields, ...fields });
const updateSchema = z.strictObject(fields);
const actionItemSchema = z.strictObject({
  key: z.uuid(),
  name,
  description: z.string().trim().max(4000).default(''),
  assigneeId: z
    .string()
    .regex(/^[a-f0-9]{24}$/i)
    .nullable()
    .default(null),
  dueAt: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value))
    .nullable()
    .default(null),
});

async function prepare(db, scope, values) {
  const now = new Date();
  if (values.startsAt <= now || values.endsAt <= values.startsAt) {
    throw new HttpError(
      400,
      'Choose a future meeting start and a later end.',
      'INVALID_MEETING_TIME',
    );
  }
  const { participantIds, ...details } = values;
  const users = await Promise.all(
    participantIds.map((id) => assignedUser(db, scope, id)),
  );
  const participants = users.map(({ _id, name }) => ({
    userId: _id,
    name,
    joinedAt: null,
  }));
  const reminderIndex = firstSlot(details.startsAt, now);
  return {
    ...details,
    participants,
    reminderIndex,
    nextReminderAt: reminderAt(details.startsAt, reminderIndex),
  };
}

export function meetingRoutes(db) {
  const router = Router();
  const meetings = db.collection('meetings');
  const permit = (action) => requirePermission(db, 'meetings', action);
  const one = (request, action) =>
    scopedRecord(db, request, 'meetings', 'meetings', action, {
      _id: recordId(request),
    });

  router.get(
    '/:id/action-items',
    permit('view'),
    requirePermission(db, 'tasks', 'view'),
    async (request, response) => {
      const meeting = await one(request, 'view');
      const rows = await db
        .collection('tasks')
        .find({ sourceMeetingId: meeting._id, ...active })
        .sort({ createdAt: 1 })
        .toArray();
      response.json(cleanRecords(rows));
    },
  );

  router.post(
    '/:id/action-items',
    permit('edit'),
    requirePermission(db, 'tasks', 'create'),
    async (request, response) => {
      const meeting = await one(request, 'edit');
      await organizer(request, meeting, 'edit');
      if (meeting.status !== 'scheduled')
        throw new HttpError(
          409,
          'Completed meetings cannot add work.',
          'MEETING_CHANGED',
        );
      const fields = read(actionItemSchema, request.body);
      const scope = {
        clientId: meeting.clientId,
        projectId: meeting.projectId,
      };
      if (fields.assigneeId)
        await assignedUser(db, scope, new ObjectId(fields.assigneeId));
      const now = new Date();
      const key = 'meeting/' + meeting._id + '/' + fields.key;
      let task;
      let created = false;
      try {
        const result = await db.collection('tasks').findOneAndUpdate(
          { sourceMeetingActionKey: key },
          {
            $setOnInsert: {
              ...scope,
              name: fields.name,
              description: fields.description,
              assigneeId: fields.assigneeId
                ? new ObjectId(fields.assigneeId)
                : null,
              dueAt: fields.dueAt,
              status: 'todo',
              priority: 'normal',
              parentId: null,
              recurrence: 'none',
              recurrenceUntil: null,
              recurrencePaused: false,
              dependencies: [],
              checklist: [],
              extraWork: false,
              sourceMeetingId: meeting._id,
              sourceMeetingActionKey: key,
              sourceType: 'meeting_action',
              sourceId: meeting._id,
              sourceItemKey: fields.key,
              sourceKey: key,
              createdBy: request.auth.user._id,
              createdAt: now,
              updatedAt: now,
              archivedAt: null,
            },
          },
          {
            upsert: true,
            returnDocument: 'after',
            includeResultMetadata: true,
          },
        );
        task = result.value;
        created = !result.lastErrorObject.updatedExisting;
      } catch (error) {
        if (error.code !== 11000) throw error;
        task = await db
          .collection('tasks')
          .findOne({ sourceMeetingActionKey: key });
        if (!task) throw error;
      }
      if (created) {
        await event(db, request, 'tasks', 'create_from_meeting', task);
        await notify(db, {
          module: 'tasks',
          record: task,
          recipients: fields.assigneeId
            ? [new ObjectId(fields.assigneeId)]
            : undefined,
          key: 'meeting-task/' + key,
          title: 'New meeting action item: ' + task.name,
          actorId: request.auth.user._id,
        });
      }
      response.status(created ? 201 : 200).json(publicRecord(task));
    },
  );
  const organizer = async (request, meeting, action) => {
    if (!meeting.organizerId.equals(request.auth.user._id))
      await deny(db, request, 'meetings', action, meeting._id);
  };
  const announce = (request, meeting, text) =>
    notify(db, {
      module: 'meetings',
      record: meeting,
      key: 'meeting-schedule/' + meeting._id + '/' + meeting.scheduleVersion,
      title: text + ': ' + meeting.name,
      recipients: meeting.participants.map(({ userId }) => userId),
      actorId: request.auth.user._id,
    });

  router.get('/', permit('view'), async (request, response) => {
    const filters = read(scopeFilters, request.query);
    response.json(
      cleanRecords(
        await meetings
          .find(
            await recordQuery(db, request.auth, 'meetings', 'view', filters),
          )
          .sort({ startsAt: -1 })
          .limit(250)
          .toArray(),
      ),
    );
  });
  router.post('/', permit('create'), async (request, response) => {
    const { clientId, projectId, ...details } = read(schema, request.body);
    const scope = { clientId, projectId };
    await assertScope(db, request, 'meetings', 'create', scope);
    const meeting = await insertRecord(db, request, 'meetings', 'meetings', {
      ...scope,
      ...(await prepare(db, scope, details)),
      organizerId: request.auth.user._id,
      status: 'scheduled',
      scheduleVersion: 1,
    });
    await auditSavedWithConflicts(db, request, 'meetings', meeting);
    await announce(request, meeting, 'Meeting scheduled');
    response.status(201).json(publicRecord(meeting));
  });
  router.get('/:id', permit('view'), async (request, response) =>
    response.json(publicRecord(await one(request, 'view'))),
  );
  router.put('/:id', permit('edit'), async (request, response) => {
    const meeting = await one(request, 'edit');
    await organizer(request, meeting, 'edit');
    const details = await prepare(
      db,
      meeting,
      read(updateSchema, request.body),
    );
    const updated = await meetings.findOneAndUpdate(
      {
        _id: meeting._id,
        status: 'scheduled',
        scheduleVersion: meeting.scheduleVersion,
        ...active,
      },
      {
        $set: { ...details, updatedAt: new Date() },
        $inc: { scheduleVersion: 1 },
      },
      { returnDocument: 'after' },
    );
    if (!updated)
      throw new HttpError(
        409,
        'This meeting already changed or is complete.',
        'MEETING_CHANGED',
      );
    await event(db, request, 'meetings', 'reschedule', updated);
    await auditSavedWithConflicts(db, request, 'meetings', updated);
    await announce(request, updated, 'Meeting rescheduled');
    response.json(publicRecord(updated));
  });
  router.post('/:id/join', permit('view'), async (request, response) => {
    const meeting = await one(request, 'view');
    const userId = request.auth.user._id;
    if (
      !meeting.participants.some((participant) =>
        participant.userId.equals(userId),
      )
    ) {
      await deny(db, request, 'meetings', 'confirm_join', meeting._id);
    }
    if (meeting.status !== 'scheduled')
      throw new HttpError(409, 'This meeting is complete.', 'MEETING_CHANGED');
    const result = await meetings.updateOne(
      {
        _id: meeting._id,
        scheduleVersion: meeting.scheduleVersion,
        status: 'scheduled',
        participants: { $elemMatch: { userId, joinedAt: null } },
      },
      { $set: { 'participants.$.joinedAt': new Date() } },
    );
    if (result.modifiedCount)
      await event(db, request, 'meetings', 'confirm_join', meeting);
    await meetings.updateOne(
      {
        _id: meeting._id,
        participants: { $not: { $elemMatch: { joinedAt: null } } },
      },
      { $set: { nextReminderAt: null } },
    );
    response.sendStatus(204);
  });
  router.post('/:id/complete', permit('edit'), async (request, response) => {
    const meeting = await one(request, 'edit');
    await organizer(request, meeting, 'complete');
    const result = await meetings.updateOne(
      { _id: meeting._id, status: 'scheduled', ...active },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          nextReminderAt: null,
          updatedAt: new Date(),
        },
      },
    );
    if (result.modifiedCount)
      await event(db, request, 'meetings', 'complete', meeting);
    response.sendStatus(204);
  });
  router.delete('/:id', permit('delete'), async (request, response) => {
    const meeting = await one(request, 'delete');
    await organizer(request, meeting, 'archive');
    await meetings.updateOne(
      { _id: meeting._id },
      { $set: { archivedAt: new Date(), nextReminderAt: null } },
    );
    await event(db, request, 'meetings', 'archive', meeting);
    response.sendStatus(204);
  });
  return router;
}
