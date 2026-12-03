import { ObjectId } from 'mongodb';
import { HttpError } from '../../http.js';
import { grants } from '../../security/permissions.js';
import { audit } from '../../security/audit.js';
import { assignedUser, recordQuery } from './scope.js';

const DAY = 24 * 60 * 60 * 1000;

export const calendarTeamSettingsDefaults = {
  busyItems: 4,
  busyMeetingHours: 4,
  overloadedItems: 7,
  overloadedMeetingHours: 6,
  workStartMinutes: 540,
  workEndMinutes: 1080,
};

export function calendarTeamSettingsSchema(z) {
  return z
    .strictObject({
      busyItems: z.number().int().min(1).max(100),
      busyMeetingHours: z.number().min(0.5).max(24),
      overloadedItems: z.number().int().min(2).max(200),
      overloadedMeetingHours: z.number().min(0.5).max(24),
      workStartMinutes: z.number().int().min(0).max(1439),
      workEndMinutes: z.number().int().min(1).max(1440),
    })
    .refine(
      (value) =>
        value.overloadedItems >= value.busyItems &&
        value.overloadedMeetingHours >= value.busyMeetingHours &&
        value.workEndMinutes > value.workStartMinutes,
      'Overloaded thresholds must be at least the busy thresholds, and working hours must be ordered.',
    );
}

export async function readCalendarTeamSettings(db) {
  const stored = await db
    .collection('workspaceSettings')
    .findOne({ _id: 'calendarTeam' });
  return { ...calendarTeamSettingsDefaults, ...stored };
}

function toLocalParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(
    parts.map(({ type, value }) => [type, Number(value)]),
  );
}

function fromLocalParts({ year, month, day, hour, minute }, timeZone) {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const local = toLocalParts(new Date(guess), timeZone);
    const represented = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
    );
    guess += target - represented;
  }
  return new Date(guess);
}

function dateKey(date, timeZone) {
  const { year, month, day } = toLocalParts(date, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDateKey(key, amount) {
  const [year, month, day] = key.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + amount));
  return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
}

function validTimeZone(value) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function effectiveEnd(record, collection, timeZone = 'UTC') {
  if (record.endsAt) return new Date(record.endsAt);
  if (record.allDay) {
    const nextDay = addDateKey(dateKey(record.startsAt, timeZone), 1);
    const [year, month, day] = nextDay.split('-').map(Number);
    return fromLocalParts({ year, month, day, hour: 0, minute: 0 }, timeZone);
  }
  return new Date(new Date(record.startsAt).getTime() + 60 * 60 * 1000);
}

function blocking(record, collection) {
  if (collection === 'meetings')
    return record.status === 'scheduled' && !record.archivedAt;
  if (record.allDay) return record.blocksAvailability === true;
  return !['cancelled', 'completed'].includes(record.status);
}

async function participantRecords(db, personId, start, end) {
  const possibleOvernightStart = new Date(start.getTime() - 2 * DAY);
  const overlap = (field) => ({
    [field]: { $lt: end },
    $and: [
      {
        $or: [
          { endsAt: { $gt: start } },
          { endsAt: null, [field]: { $gte: possibleOvernightStart } },
        ],
      },
    ],
  });
  const [meetings, events] = await Promise.all([
    db
      .collection('meetings')
      .find({
        archivedAt: null,
        status: 'scheduled',
        $or: [{ 'participants.userId': personId }, { organizerId: personId }],
        ...overlap('startsAt'),
      })
      .toArray(),
    db
      .collection('calendar')
      .find({
        archivedAt: null,
        $or: [{ participantIds: personId }, { organizerId: personId }],
        ...overlap('startsAt'),
      })
      .toArray(),
  ]);
  return [
    ...meetings.map((record) => ({ collection: 'meetings', record })),
    ...events.map((record) => ({ collection: 'calendar', record })),
  ].filter(({ collection, record }) => blocking(record, collection));
}

export async function findParticipantConflicts(db, auth, input) {
  if (!validTimeZone(input.timeZone))
    throw new HttpError(400, 'Choose a valid time zone.', 'INVALID_TIME_ZONE');
  const start = new Date(input.startsAt);
  const end = new Date(input.endsAt);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    end <= start
  )
    throw new HttpError(
      400,
      'Choose a valid time range.',
      'INVALID_TIME_RANGE',
    );
  const scope = {
    clientId:
      input.clientId instanceof ObjectId
        ? input.clientId
        : new ObjectId(input.clientId),
    projectId: input.projectId
      ? input.projectId instanceof ObjectId
        ? input.projectId
        : new ObjectId(input.projectId)
      : null,
  };
  const participantIds = input.participantIds.map((id) =>
    id instanceof ObjectId ? id : new ObjectId(id),
  );
  for (const participantId of participantIds)
    await assignedUser(db, scope, participantId);
  const results = [];
  for (const participantId of participantIds) {
    const [person, candidateRecords] = await Promise.all([
      db
        .collection('users')
        .findOne({ _id: participantId }, { projection: { name: 1 } }),
      participantRecords(db, participantId, start, end),
    ]);
    const conflicts = [];
    for (const { collection, record } of candidateRecords) {
      if (input.recordId && String(record._id) === String(input.recordId))
        continue;
      const clippedStart = new Date(
        Math.max(start.getTime(), new Date(record.startsAt).getTime()),
      );
      const clippedEnd = new Date(
        Math.min(
          end.getTime(),
          effectiveEnd(record, collection, input.timeZone).getTime(),
        ),
      );
      const overlapMinutes = Math.max(
        0,
        Math.round((clippedEnd - clippedStart) / 60000),
      );
      if (!overlapMinutes) continue;
      const permissionModule = collection;
      const isVisible =
        grants(auth.role, permissionModule, 'view') &&
        (await db.collection(collection).findOne(
          await recordQuery(db, auth, permissionModule, 'view', {
            _id: record._id,
          }),
          { projection: { _id: 1 } },
        ));
      conflicts.push({
        visible: Boolean(isVisible),
        title: isVisible ? record.name : null,
        startsAt: isVisible ? record.startsAt : null,
        endsAt: isVisible
          ? effectiveEnd(record, collection, input.timeZone)
          : null,
        overlapMinutes,
        kind: collection === 'meetings' ? 'meeting' : 'event',
      });
    }
    results.push({
      participantId: String(participantId),
      participantName: person?.name ?? 'Team member',
      conflicts,
    });
  }
  return results;
}

export async function auditSavedWithConflicts(db, request, module, record) {
  const participantIds =
    module === 'meetings'
      ? (record.participants ?? []).map(({ userId }) => userId)
      : (record.participantIds ?? []);
  if (!participantIds.length || !record.startsAt) return false;
  const user = await db
    .collection('users')
    .findOne(
      { _id: request.auth.user._id },
      { projection: { 'calendarPreferences.timeZone': 1 } },
    );
  const timeZone =
    user?.calendarPreferences?.timeZone ?? record.timezone ?? 'UTC';
  const proposedEnd = effectiveEnd(record, module, timeZone);
  const participants = await findParticipantConflicts(db, request.auth, {
    module,
    clientId: record.clientId,
    projectId: record.projectId ?? null,
    participantIds,
    startsAt: record.startsAt,
    endsAt: proposedEnd,
    timeZone,
    recordId: record._id,
  });
  const conflicting = participants.filter((row) => row.conflicts.length);
  if (!conflicting.length) return false;
  await audit(db, request, {
    module,
    action: 'saved_with_conflicts',
    recordId: record._id,
    clientId: record.clientId,
    projectId: record.projectId ?? null,
    details: {
      participantIds: conflicting.map(({ participantId }) => participantId),
      conflictCount: conflicting.reduce(
        (sum, row) => sum + row.conflicts.length,
        0,
      ),
    },
  });
  return true;
}

export async function findFreeSlots(
  db,
  auth,
  { scope, participantIds, durationMinutes, timeZone, now = new Date() },
) {
  if (!validTimeZone(timeZone))
    throw new HttpError(400, 'Choose a valid time zone.', 'INVALID_TIME_ZONE');
  const settings = await readCalendarTeamSettings(db);
  const slots = [];
  const firstDay = dateKey(now, timeZone);
  for (let offset = 0; offset < 7 && slots.length < 5; offset += 1) {
    const key = addDateKey(firstDay, offset);
    const [year, month, day] = key.split('-').map(Number);
    const hoursStart = settings.workStartMinutes;
    const hoursEnd = settings.workEndMinutes;
    for (
      let minute = hoursStart;
      minute + durationMinutes <= hoursEnd && slots.length < 5;
      minute += 30
    ) {
      const startsAt = fromLocalParts(
        {
          year,
          month,
          day,
          hour: Math.floor(minute / 60),
          minute: minute % 60,
        },
        timeZone,
      );
      if (startsAt <= now) continue;
      const endsAt = new Date(startsAt.getTime() + durationMinutes * 60_000);
      const conflicts = await findParticipantConflicts(db, auth, {
        module: 'meetings',
        clientId: scope.clientId,
        projectId: scope.projectId,
        participantIds,
        startsAt,
        endsAt,
        timeZone,
      });
      if (conflicts.every(({ conflicts: rows }) => rows.length === 0))
        slots.push({ startsAt, endsAt });
    }
  }
  return slots;
}

export function conflictInput(z) {
  return z.strictObject({
    module: z.enum(['calendar', 'meetings']),
    clientId: z.string().regex(/^[a-f\d]{24}$/i),
    projectId: z
      .string()
      .regex(/^[a-f\d]{24}$/i)
      .nullable()
      .default(null),
    participantIds: z
      .array(z.string().regex(/^[a-f\d]{24}$/i))
      .min(1)
      .max(50),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    timeZone: z.string().trim().min(1).max(64),
    recordId: z
      .string()
      .regex(/^[a-f\d]{24}$/i)
      .optional(),
    durationMinutes: z.number().int().min(15).max(1440).optional(),
    findTime: z.boolean().default(false),
  });
}
