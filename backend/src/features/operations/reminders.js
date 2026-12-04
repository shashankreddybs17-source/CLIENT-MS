import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { notify } from './notifications.js';
import { materializeTasks } from './recurrence.js';
import {
  deliverClientAssetExpiryReminder,
  enqueueClientAssetExpiryReminders,
} from '../clients/extensions.js';
import {
  deliverClientGoalSnapshot,
  enqueueClientGoalSnapshots,
} from '../clients/success.js';
import {
  deliverClientContractReminder,
  enqueueClientContractReminders,
} from '../clients/contracts.js';
import {
  deliverProjectSnapshot,
  enqueueProjectSnapshots,
} from '../projects/extensions.js';
import {
  enqueueServiceScheduleJobs,
  generateServicePeriod,
} from '../services/scheduling.js';
import { enqueueScorecardJobs, generateScorecard } from './work-tracker.js';

const minute = 60_000;
const offsets = [-20, -15, -10, 0];
const queueName = 'scheduledJobs';
const maximumAttempts = 3;
const claimLease = 60_000;
const retryDelays = [1000, 5000];
const enqueueHorizon = 90_000;
const calendarHorizon = 90 * 24 * 60 * minute;

function localParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(
    parts
      .filter(({ type }) => type !== 'literal')
      .map(({ type, value }) => [type, Number(value)]),
  );
}

function fromLocalParts(parts, timeZone) {
  const wanted = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  let candidate = new Date(wanted);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const actual = localParts(candidate, timeZone);
    const represented = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    candidate = new Date(candidate.getTime() + wanted - represented);
  }
  return candidate;
}

export function nextCalendarOccurrence(
  startsAt,
  recurrence,
  interval,
  timeZone = 'UTC',
) {
  const parts = localParts(startsAt, timeZone);
  if (recurrence === 'daily') {
    const date = new Date(
      Date.UTC(parts.year, parts.month - 1, parts.day + interval),
    );
    parts.year = date.getUTCFullYear();
    parts.month = date.getUTCMonth() + 1;
    parts.day = date.getUTCDate();
  } else if (recurrence === 'weekly') {
    const date = new Date(
      Date.UTC(parts.year, parts.month - 1, parts.day + 7 * interval),
    );
    parts.year = date.getUTCFullYear();
    parts.month = date.getUTCMonth() + 1;
    parts.day = date.getUTCDate();
  } else if (recurrence === 'monthly') {
    const month = parts.month - 1 + interval;
    const year = parts.year + Math.floor(month / 12);
    const normalizedMonth = month % 12;
    const lastDay = new Date(
      Date.UTC(year, normalizedMonth + 1, 0),
    ).getUTCDate();
    parts.year = year;
    parts.month = normalizedMonth + 1;
    parts.day = Math.min(parts.day, lastDay);
  } else return null;
  return fromLocalParts(parts, timeZone);
}

export async function materializeCalendarEvents(db, now = new Date()) {
  const horizon = new Date(now.getTime() + calendarHorizon);
  const masters = await db
    .collection('calendar')
    .find({
      recurrence: { $in: ['daily', 'weekly', 'monthly'] },
      recurrencePaused: { $ne: true },
      recurrenceSourceId: { $exists: false },
      archivedAt: null,
    })
    .sort({ startsAt: 1 })
    .limit(250)
    .toArray();
  let created = 0;
  for (const master of masters) {
    const { _id, ...masterFields } = master;
    let occurrence = nextCalendarOccurrence(
      master.startsAt,
      master.recurrence,
      master.recurrenceInterval ?? 1,
      master.timezone ?? 'UTC',
    );
    let guard = 0;
    while (
      occurrence &&
      occurrence <= horizon &&
      (!master.recurrenceUntil || occurrence <= master.recurrenceUntil) &&
      guard++ < 500
    ) {
      const fields = {
        ...masterFields,
        name: master.name,
        startsAt: occurrence,
        endsAt: master.endsAt
          ? new Date(
              master.endsAt.getTime() +
                occurrence.getTime() -
                master.startsAt.getTime(),
            )
          : null,
        recurrence: 'none',
        recurrenceInterval: 1,
        recurrenceUntil: null,
        recurrencePaused: false,
        recurrenceSourceId: _id,
        occurrenceAt: occurrence,
        scheduleVersion: master.scheduleVersion ?? 1,
        shared: false,
        createdAt: now,
        updatedAt: now,
      };
      try {
        await db.collection('calendar').insertOne(fields);
        created += 1;
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
      occurrence = nextCalendarOccurrence(
        occurrence,
        master.recurrence,
        master.recurrenceInterval ?? 1,
        master.timezone ?? 'UTC',
      );
    }
  }
  return created;
}

export async function deliverCalendarReminder(
  db,
  { id, version, reminderMinutes },
  now = new Date(),
) {
  const record = await db.collection('calendar').findOne({
    _id: new ObjectId(id),
    archivedAt: null,
    scheduleVersion: version,
    reminders: reminderMinutes,
  });
  if (
    !record ||
    record.startsAt.getTime() - reminderMinutes * minute > now.getTime()
  )
    return;
  await notify(db, {
    module: 'calendar',
    collection: 'calendar',
    record,
    key: `calendar/${id}/${version}/${reminderMinutes}`,
    title: `${reminderMinutes ? `Calendar event in ${reminderMinutes} minutes: ` : 'Calendar event starting: '}${record.name}`,
    recipients: [
      ...new Set(
        [record.organizerId, ...(record.participantIds ?? [])]
          .filter(Boolean)
          .map(String),
      ),
    ].map((value) => new ObjectId(value)),
  });
}

export async function enqueueCalendarReminders(db, now = new Date()) {
  const horizon = new Date(now.getTime() + enqueueHorizon);
  const records = await db
    .collection('calendar')
    .find({
      archivedAt: null,
      startsAt: { $lte: new Date(horizon.getTime() + 7 * 24 * 60 * minute) },
      reminders: { $type: 'array', $ne: [] },
    })
    .sort({ startsAt: 1 })
    .limit(500)
    .toArray();
  const jobs = db.collection(queueName);
  let queued = 0;
  for (const record of records) {
    for (const reminderMinutes of record.reminders ?? []) {
      const runAt = new Date(
        record.startsAt.getTime() - reminderMinutes * minute,
      );
      if (
        runAt > horizon ||
        runAt < new Date(now.getTime() - 7 * 24 * 60 * minute)
      )
        continue;
      const version = record.scheduleVersion ?? 1;
      const key = `calendar/${record._id}/${version}/${reminderMinutes}`;
      const result = await jobs.updateOne(
        { _id: key },
        {
          $setOnInsert: {
            type: 'calendar-reminder',
            payload: { id: String(record._id), version, reminderMinutes },
            runAt,
            status: 'pending',
            attempts: 0,
            maxAttempts: maximumAttempts,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true },
      );
      if (result.upsertedCount) queued += 1;
    }
  }
  return queued;
}

export function reminderAt(startsAt, index) {
  return new Date(startsAt.getTime() + (offsets[index] ?? index - 3) * minute);
}

export function firstSlot(startsAt, now) {
  const index = offsets.findIndex(
    (_, candidate) => reminderAt(startsAt, candidate) >= now,
  );
  return index >= 0
    ? index
    : Math.max(4, Math.ceil((now - startsAt) / minute) + 3);
}

export async function deliverReminder(
  db,
  { id, index, version },
  now = new Date(),
) {
  const meetings = db.collection('meetings');
  const match = {
    _id: new ObjectId(id),
    reminderIndex: index,
    scheduleVersion: version,
    status: 'scheduled',
    archivedAt: null,
  };
  const meeting = await meetings.findOne({
    ...match,
    nextReminderAt: { $lte: now },
  });
  if (!meeting) return;
  const pending = meeting.participants.filter(({ joinedAt }) => !joinedAt);
  if (!pending.length) {
    await meetings.updateOne(match, { $set: { nextReminderAt: null } });
    return;
  }
  const remaining = Math.max(
    0,
    Math.round((meeting.startsAt - meeting.nextReminderAt) / minute),
  );
  const template = remaining
    ? 'Meeting in ' + remaining + ' minutes: '
    : 'Meeting is starting or in progress: ';
  await notify(db, {
    module: 'meetings',
    record: meeting,
    key: 'meeting/' + id + '/' + version + '/' + index,
    title: template + meeting.name,
    recipients: pending.map(({ userId }) => userId),
  });
  const next = Math.max(
    index + 1,
    firstSlot(meeting.startsAt, new Date(now.getTime() + 1)),
  );
  await meetings.updateOne(match, {
    $set: {
      reminderIndex: next,
      nextReminderAt: reminderAt(meeting.startsAt, next),
    },
  });
}

export async function enqueueMeetingReminders(db, now = new Date()) {
  const horizon = new Date(now.getTime() + enqueueHorizon);
  const meetings = await db
    .collection('meetings')
    .find({
      status: 'scheduled',
      nextReminderAt: { $type: 'date', $lte: horizon },
      archivedAt: null,
    })
    .sort({ nextReminderAt: 1 })
    .limit(250)
    .toArray();
  const jobs = db.collection(queueName);
  for (const meeting of meetings) {
    const key =
      'meeting/' +
      meeting._id +
      '/' +
      meeting.scheduleVersion +
      '/' +
      meeting.reminderIndex;
    await jobs.updateOne(
      { _id: key },
      {
        $setOnInsert: {
          type: 'meeting-reminder',
          payload: {
            id: String(meeting._id),
            index: meeting.reminderIndex,
            version: meeting.scheduleVersion,
          },
          runAt: meeting.nextReminderAt,
          status: 'pending',
          attempts: 0,
          maxAttempts: maximumAttempts,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
  }
  return meetings.length;
}

export async function claimDueJob(db, workerId, now = new Date()) {
  const jobs = db.collection(queueName);
  await jobs.updateMany(
    {
      status: 'processing',
      leaseUntil: { $lte: now },
      attempts: { $gte: maximumAttempts },
    },
    { $set: { status: 'failed', failedAt: now, updatedAt: now } },
  );
  const result = await jobs.findOneAndUpdate(
    {
      runAt: { $lte: now },
      attempts: { $lt: maximumAttempts },
      $or: [
        { status: 'pending' },
        { status: 'processing', leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: {
        status: 'processing',
        workerId,
        leaseUntil: new Date(now.getTime() + claimLease),
        updatedAt: now,
      },
      $inc: { attempts: 1 },
    },
    { sort: { runAt: 1, createdAt: 1 }, returnDocument: 'after' },
  );
  return result?.value ?? result;
}

async function finishJob(db, job, workerId, now) {
  await db.collection(queueName).updateOne(
    { _id: job._id, status: 'processing', workerId },
    {
      $set: { status: 'done', completedAt: now, updatedAt: now },
      $unset: { leaseUntil: '', workerId: '' },
    },
  );
}

async function retryJob(db, job, workerId, now, error) {
  const exhausted = job.attempts >= maximumAttempts;
  await db.collection(queueName).updateOne(
    { _id: job._id, status: 'processing', workerId },
    {
      $set: {
        status: exhausted ? 'failed' : 'pending',
        runAt: new Date(
          now.getTime() +
            retryDelays[Math.min(job.attempts - 1, retryDelays.length - 1)],
        ),
        updatedAt: now,
        lastError: String(error?.name ?? 'JobError').slice(0, 100),
        ...(exhausted && { failedAt: now }),
      },
      $unset: { leaseUntil: '', workerId: '' },
    },
  );
}

export async function runDueJob(db, workerId, now = new Date()) {
  const job = await claimDueJob(db, workerId, now);
  if (!job) return false;
  try {
    if (job.type === 'calendar-reminder') {
      await deliverCalendarReminder(db, job.payload, now);
    } else if (job.type === 'meeting-reminder') {
      await deliverReminder(db, job.payload, now);
    } else if (job.type === 'client-asset-expiry') {
      await deliverClientAssetExpiryReminder(db, job.payload);
    } else if (job.type === 'client-goal-progress') {
      await deliverClientGoalSnapshot(db, job.payload, now);
    } else if (job.type === 'client-contract-renewal') {
      await deliverClientContractReminder(db, job.payload);
    } else if (job.type === 'project-weekly-snapshot') {
      await deliverProjectSnapshot(db, job.payload, now);
    } else if (job.type === 'service-period') {
      await generateServicePeriod(db, job.payload, now);
    } else if (job.type === 'work-monthly-scorecard') {
      await generateScorecard(db, job.payload, now);
    } else {
      throw new Error('UnsupportedScheduledJob');
    }
    await finishJob(db, job, workerId, new Date());
  } catch (error) {
    await retryJob(db, job, workerId, new Date(), error);
    throw error;
  }
  return true;
}

export async function reconcileWorkspaceJobs(
  db,
  workerPrefix = randomUUID(),
  warn = () => undefined,
) {
  const now = new Date();
  await materializeTasks(db, now);
  await materializeCalendarEvents(db, now);
  await enqueueMeetingReminders(db, now);
  await enqueueCalendarReminders(db, now);
  await enqueueClientAssetExpiryReminders(db, now);
  await enqueueClientGoalSnapshots(db, now);
  await enqueueClientContractReminders(db, now);
  await enqueueProjectSnapshots(db, now);
  await enqueueServiceScheduleJobs(db, now);
  await enqueueScorecardJobs(db, now);
  const jobs = db.collection(queueName);
  await jobs.deleteMany({
    status: { $in: ['done', 'failed'] },
    updatedAt: { $lte: new Date(now.getTime() - 14 * 24 * 60 * minute) },
  });
  for (let index = 0; index < 8; index += 1) {
    try {
      if (!(await runDueJob(db, workerPrefix + '-' + index, now))) break;
    } catch (error) {
      warn(error);
    }
  }
}

export function startWorkspaceJobs(db) {
  const workerPrefix = randomUUID();
  let running;
  let paused = false;
  let lastWarning = 0;

  async function reconcile() {
    await reconcileWorkspaceJobs(db, workerPrefix, (error) => {
      if (Date.now() - lastWarning > 30_000) {
        console.warn('Scheduled job will be retried:', error.name);
        lastWarning = Date.now();
      }
    });
  }

  function tick() {
    if (paused || running) return;
    running = reconcile()
      .catch((error) => {
        if (Date.now() - lastWarning > 30_000) {
          console.warn('Workspace jobs will be retried:', error.name);
          lastWarning = Date.now();
        }
      })
      .finally(() => {
        running = undefined;
      });
  }

  const timer = setInterval(tick, 5000);
  timer.unref();
  tick();
  return async () => {
    paused = true;
    clearInterval(timer);
    await running;
  };
}
