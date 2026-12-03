import { ObjectId } from 'mongodb';

const DAY = 86_400_000;
const JOBS = 'scheduledJobs';
async function idempotentUpsert(collection, filter, update) {
  try {
    return await collection.updateOne(filter, update, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    return collection.updateOne(filter, update);
  }
}
const toDay = (value) => {
  const date = value instanceof Date ? value : new Date(value);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
};
const dayKey = (value) => toDay(value).toISOString().slice(0, 10);

export function servicePeriod(date, frequency) {
  const start = toDay(date);
  if (frequency === 'weekly')
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  if (frequency === 'monthly') start.setUTCDate(1);
  const end = new Date(start);
  if (frequency === 'daily') end.setUTCDate(end.getUTCDate() + 1);
  if (frequency === 'weekly') end.setUTCDate(end.getUTCDate() + 7);
  if (frequency === 'monthly') end.setUTCMonth(end.getUTCMonth() + 1);
  return { periodKey: dayKey(start), start, end, days: (end - start) / DAY };
}

export function nextServicePeriod(period, frequency) {
  return servicePeriod(period.end, frequency);
}

const max = (a, b) => new Date(Math.max(a.getTime(), b.getTime()));
const min = (a, b) => new Date(Math.min(a.getTime(), b.getTime()));

function deliverableFor(state, deliverableId) {
  return (state?.deliverables ?? []).find(
    (item) => String(item.deliverableId) === String(deliverableId),
  );
}

function stateTimeline(service, versions) {
  if (!versions.length)
    return [
      {
        effectiveAt: service.createdAt ?? service.startsOn ?? new Date(0),
        state: service,
      },
    ];
  return versions
    .filter((version) => version.after)
    .sort((a, b) => new Date(a.effectiveAt) - new Date(b.effectiveAt))
    .map(({ effectiveAt, after }) => ({
      effectiveAt: new Date(effectiveAt),
      state: after,
    }));
}

function pauseOverlap(state, start, end) {
  return (state?.pauses ?? []).reduce((duration, pause) => {
    const from = pause.from instanceof Date ? pause.from : toDay(pause.from);
    const through = pause.through
      ? pause.through instanceof Date
        ? pause.through
        : toDay(pause.through)
      : end;
    const pauseEnd = pause.through ? new Date(through.getTime() + DAY) : end;
    return duration + Math.max(0, min(end, pauseEnd) - max(start, from));
  }, 0);
}

export function stateTargetForRange(service, versions, deliverableId, range) {
  const timeline = stateTimeline(service, versions);
  const boundaries = [
    range.start,
    ...timeline
      .map((item) => toDay(item.effectiveAt))
      .filter((date) => date > range.start && date < range.end),
    range.end,
  ]
    .sort((a, b) => a - b)
    .filter(
      (date, index, list) =>
        index === 0 || date.getTime() !== list[index - 1].getTime(),
    );
  let amount = 0;
  let activeMilliseconds = 0;
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const start = boundaries[index];
    const end = boundaries[index + 1];
    const version = [...timeline]
      .reverse()
      .find((entry) => toDay(entry.effectiveAt) <= start);
    const state = version?.state ?? service;
    const deliverable = deliverableFor(state, deliverableId);
    if (!deliverable || state.status === 'ended') continue;
    const activeStart = state.startsOn
      ? max(start, toDay(state.startsOn))
      : start;
    const activeEnd = state.endsOn
      ? min(end, new Date(toDay(state.endsOn).getTime() + DAY))
      : end;
    if (activeEnd <= activeStart) continue;
    const duration = activeEnd - activeStart;
    const paused = Math.min(
      duration,
      pauseOverlap(state, activeStart, activeEnd),
    );
    const enabled = duration - paused;
    amount += deliverable.target * (enabled / (range.end - range.start));
    activeMilliseconds += enabled;
  }
  return { target: Math.round(amount * 100) / 100, activeMilliseconds };
}

export async function rolloverFor(db, service, deliverable, period) {
  if (deliverable.rollover !== 'carry_over') return 0;
  const previous = await db
    .collection('serviceSchedulePeriods')
    .find({
      serviceId: service._id,
      deliverableId: deliverable.deliverableId,
      periodEnd: { $lte: period.start },
    })
    .sort({ periodStart: 1 })
    .toArray();
  let balance = 0;
  for (const record of previous) {
    const delivered = await db
      .collection('work')
      .aggregate([
        {
          $match: {
            serviceId: service._id,
            serviceDeliverableId: deliverable.deliverableId,
            servicePeriodKey: record.periodKey,
            archivedAt: null,
          },
        },
        { $group: { _id: null, total: { $sum: '$units' } } },
      ])
      .toArray();
    const units = delivered[0]?.total ?? 0;
    balance += Math.max(
      0,
      (record.target ?? 0) + (record.makeupTarget ?? 0) - units,
    );
  }
  return Math.round(balance * 100) / 100;
}

function serviceWindows(service, versions, deliverableId, period) {
  const timeline = stateTimeline(service, versions);
  const boundaries = [
    period.start,
    ...timeline
      .map((item) => toDay(item.effectiveAt))
      .filter((date) => date > period.start && date < period.end),
    period.end,
  ]
    .sort((a, b) => a - b)
    .filter(
      (date, index, list) =>
        index === 0 || date.getTime() !== list[index - 1].getTime(),
    );
  const windows = [];
  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const start = boundaries[index];
    const end = boundaries[index + 1];
    const version = [...timeline]
      .reverse()
      .find((entry) => toDay(entry.effectiveAt) <= start);
    const state = version?.state ?? service;
    if (!deliverableFor(state, deliverableId) || state.status === 'ended')
      continue;
    let cursor = state.startsOn ? max(start, toDay(state.startsOn)) : start;
    const finish = state.endsOn
      ? min(end, new Date(toDay(state.endsOn).getTime() + DAY))
      : end;
    const pauses = (state.pauses ?? [])
      .map((item) => ({
        start: item.from instanceof Date ? toDay(item.from) : toDay(item.from),
        end: item.through ? new Date(toDay(item.through).getTime() + DAY) : end,
      }))
      .sort((a, b) => a.start - b.start);
    for (const pause of pauses) {
      const pauseStart = max(cursor, pause.start);
      const pauseEnd = min(finish, pause.end);
      if (pauseStart > cursor) windows.push({ start: cursor, end: pauseStart });
      cursor = max(cursor, pauseEnd);
      if (cursor >= finish) break;
    }
    if (cursor < finish) windows.push({ start: cursor, end: finish });
  }
  return windows.filter(({ start, end }) => end > start);
}

function datesForSlots(windows, count) {
  const available = windows.filter(({ start, end }) => end > start);
  const total = available.reduce(
    (sum, item) => sum + (item.end - item.start),
    0,
  );
  if (!total || !count) return [];
  return Array.from({ length: count }, (_, index) => {
    let point = total * ((index + 1) / (count + 1));
    const window =
      available.find((item) => {
        const duration = item.end - item.start;
        if (point <= duration) return true;
        point -= duration;
        return false;
      }) ?? available.at(-1);
    return new Date(
      Math.min(window.end.getTime() - 1, window.start.getTime() + point),
    );
  });
}

function requiredChecklist(playbook) {
  return (playbook?.checklist ?? []).map((text) => ({
    _id: new ObjectId(),
    text,
    done: false,
    required: true,
  }));
}
function approvalFor(service, deliverable) {
  if (deliverable.approval === 'client') return 'internal_plus_client';
  if (deliverable.approval === 'internal') return 'internal';
  return service.playbook?.approval ?? 'none';
}

async function reconcilePeriod(
  db,
  service,
  deliverable,
  period,
  { now = new Date(), generatedAhead = false } = {},
) {
  if (service.archivedAt || service.status === 'ended') return;
  const versions = await db
    .collection('serviceVersions')
    .find({ serviceId: service._id })
    .sort({ version: 1 })
    .toArray();
  const { target: baseTarget, activeMilliseconds } = stateTargetForRange(
    service,
    versions,
    deliverable.deliverableId,
    period,
  );
  const current = period.start <= now;
  const makeupTarget = current
    ? await rolloverFor(db, service, deliverable, period)
    : 0;
  const totalTarget = Math.round((baseTarget + makeupTarget) * 100) / 100;
  const keyPrefix = `${service._id}/${deliverable.deliverableId}/${period.periodKey}`;
  const periods = db.collection('serviceSchedulePeriods');
  const periodDoc = {
    serviceId: service._id,
    deliverableId: deliverable.deliverableId,
    clientId: service.clientId,
    projectId: service.projectId ?? null,
    periodKey: period.periodKey,
    frequency: deliverable.frequency,
    periodStart: period.start,
    periodEnd: period.end,
    baseTarget,
    makeupTarget,
    target: totalTarget,
    activeMilliseconds,
    rollover: deliverable.rollover ?? 'lapse',
    shared: false,
    archivedAt: null,
  };
  const previousPeriod = await periods.findOne({
    serviceId: service._id,
    deliverableId: deliverable.deliverableId,
    periodKey: period.periodKey,
  });
  await idempotentUpsert(
    periods,
    {
      serviceId: service._id,
      deliverableId: deliverable.deliverableId,
      periodKey: period.periodKey,
    },
    {
      $set: {
        ...periodDoc,
        ...(previousPeriod?.activatedAt && {
          activatedAt: previousPeriod.activatedAt,
        }),
      },
      $setOnInsert: { createdAt: now },
    },
  );
  const count = Math.ceil(totalTarget);
  const windows = serviceWindows(
    service,
    versions,
    deliverable.deliverableId,
    period,
  );
  const dates = datesForSlots(windows, count);
  const checklist = requiredChecklist(service.playbook);
  const slots = db.collection('serviceScheduleSlots');
  const tasks = db.collection('tasks');
  const existing = await slots
    .find({
      serviceId: service._id,
      deliverableId: deliverable.deliverableId,
      periodKey: period.periodKey,
    })
    .toArray();
  const activeKeys = new Set(
    dates.map((_, index) => `${keyPrefix}/${index + 1}`),
  );
  for (const slot of existing) {
    if (activeKeys.has(slot.scheduleKey) || slot.status === 'completed')
      continue;
    await slots.updateOne(
      { _id: slot._id, status: { $ne: 'completed' } },
      { $set: { archivedAt: now, status: 'cancelled', shared: false } },
    );
    await tasks.updateOne(
      {
        serviceScheduleTaskKey: slot.scheduleKey,
        status: { $ne: 'done' },
        archivedAt: null,
      },
      { $set: { archivedAt: now, updatedAt: now } },
    );
  }
  for (const [index, dueAt] of dates.entries()) {
    const scheduleKey = `${keyPrefix}/${index + 1}`;
    const priorSlot = existing.find((item) => item.scheduleKey === scheduleKey);
    if (priorSlot?.status === 'completed') continue;
    const slotId = new ObjectId();
    const slotFields = {
      scheduleKey,
      serviceId: service._id,
      deliverableId: deliverable.deliverableId,
      clientId: service.clientId,
      projectId: service.projectId ?? null,
      periodKey: period.periodKey,
      frequency: deliverable.frequency,
      name: deliverable.name,
      dueAt,
      targetUnits: 1,
      evidenceRequired: deliverable.evidenceRequired === true,
      playbook: service.playbook ?? {
        checklist: [],
        acceptedEvidenceTypes: [],
        approval: 'none',
      },
      status: 'pending',
      shared: false,
      archivedAt: null,
    };
    await idempotentUpsert(
      slots,
      { scheduleKey },
      { $set: slotFields, $setOnInsert: { _id: slotId, createdAt: now } },
    );
    const slot = await slots.findOne({ scheduleKey });
    const taskFields = {
      name: `${deliverable.name} · ${period.periodKey} · ${index + 1}`,
      description: service.description ?? '',
      clientId: service.clientId,
      projectId: service.projectId ?? null,
      assigneeId: null,
      parentId: null,
      dueAt,
      priority: 'normal',
      status: 'todo',
      recurrence: 'none',
      recurrenceUntil: null,
      recurrencePaused: false,
      dependencies: [],
      extraWork: false,
      checklist,
      serviceId: service._id,
      serviceDeliverableId: deliverable.deliverableId,
      servicePeriodKey: period.periodKey,
      serviceScheduleSlotId: slot._id,
      servicePlaybook: {
        ...service.playbook,
        evidenceRequired: deliverable.evidenceRequired,
        approval: approvalFor(service, deliverable),
      },
      serviceScheduleTaskKey: scheduleKey,
      shared: false,
      archivedAt: null,
      createdBy: service.createdBy ?? null,
    };
    const found = await tasks.findOne({ serviceScheduleTaskKey: scheduleKey });
    if (found && found.status !== 'done') {
      const checked = new Map(
        (found.checklist ?? []).map((item) => [item.text, item.done]),
      );
      taskFields.checklist = taskFields.checklist.map((item) => ({
        ...item,
        done: checked.get(item.text) === true,
      }));
      await tasks.updateOne(
        { _id: found._id, status: { $ne: 'done' } },
        { $set: { ...taskFields, updatedAt: now } },
      );
    } else if (!found)
      await idempotentUpsert(
        tasks,
        { serviceScheduleTaskKey: scheduleKey },
        { $setOnInsert: { ...taskFields, createdAt: now, updatedAt: now } },
      );
  }
  await periods.updateOne(
    {
      serviceId: service._id,
      deliverableId: deliverable.deliverableId,
      periodKey: period.periodKey,
    },
    {
      $set: {
        generatedAhead,
        lastGeneratedAt: now,
        activatedAt: current
          ? (previousPeriod?.activatedAt ?? now)
          : (previousPeriod?.activatedAt ?? null),
      },
    },
  );
}

export async function enqueueServiceScheduleJobs(db, now = new Date()) {
  const services = await db
    .collection('services')
    .find({ archivedAt: null, status: { $ne: 'ended' } })
    .sort({ updatedAt: 1 })
    .limit(500)
    .toArray();
  const jobs = db.collection(JOBS);
  let count = 0;
  for (const service of services) {
    for (const deliverable of service.deliverables ?? []) {
      if (!deliverable.deliverableId) continue;
      let period = servicePeriod(now, deliverable.frequency);
      for (let index = 0; index < 2; index += 1) {
        const generatedAhead = index === 1;
        const key = `service-schedule/${service._id}/${deliverable.deliverableId}/${period.periodKey}`;
        const existingPeriod = await db
          .collection('serviceSchedulePeriods')
          .findOne({
            serviceId: service._id,
            deliverableId: deliverable.deliverableId,
            periodKey: period.periodKey,
          });
        if (
          !generatedAhead &&
          existingPeriod?.generatedAhead &&
          !existingPeriod.activatedAt &&
          period.start <= now
        ) {
          await jobs.updateOne(
            { _id: key, status: 'done' },
            {
              $set: {
                status: 'pending',
                runAt: now,
                attempts: 0,
                updatedAt: now,
                payload: {
                  serviceId: String(service._id),
                  deliverableId: String(deliverable.deliverableId),
                  periodKey: period.periodKey,
                  generatedAhead: false,
                },
              },
            },
          );
        }
        await jobs.updateOne(
          { _id: key, status: 'cancelled' },
          {
            $set: {
              status: 'pending',
              runAt: now,
              attempts: 0,
              updatedAt: now,
              payload: {
                serviceId: String(service._id),
                deliverableId: String(deliverable.deliverableId),
                periodKey: period.periodKey,
                generatedAhead,
              },
            },
          },
        );
        const result = await jobs.updateOne(
          { _id: key },
          {
            $setOnInsert: {
              type: 'service-period',
              payload: {
                serviceId: String(service._id),
                deliverableId: String(deliverable.deliverableId),
                periodKey: period.periodKey,
                generatedAhead,
              },
              runAt: now,
              status: 'pending',
              attempts: 0,
              maxAttempts: 3,
              createdAt: now,
              updatedAt: now,
            },
          },
          { upsert: true },
        );
        if (result.upsertedCount) count += 1;
        period = nextServicePeriod(period, deliverable.frequency);
      }
    }
  }
  return count;
}

export async function generateServicePeriod(db, payload, now = new Date()) {
  const serviceId = new ObjectId(payload.serviceId);
  const deliverableId = new ObjectId(payload.deliverableId);
  const service = await db
    .collection('services')
    .findOne({ _id: serviceId, archivedAt: null, status: { $ne: 'ended' } });
  if (!service) return;
  const deliverable = (service.deliverables ?? []).find((item) =>
    item.deliverableId?.equals(deliverableId),
  );
  if (!deliverable) return;
  const period = servicePeriod(
    new Date(`${payload.periodKey}T00:00:00.000Z`),
    deliverable.frequency,
  );
  if (period.periodKey !== payload.periodKey) return;
  await reconcilePeriod(db, service, deliverable, period, {
    now,
    generatedAhead: payload.generatedAhead,
  });
}

export async function initializeServiceAutomation(db) {
  for (const collectionName of ['serviceTemplates', 'services']) {
    const collection = db.collection(collectionName);
    const cursor = collection.find({ deliverables: { $exists: true } });
    for await (const record of cursor) {
      const deliverables = (record.deliverables ?? []).map((item) => ({
        ...item,
        deliverableId: item.deliverableId ?? new ObjectId(),
      }));
      const status = record.status ?? 'active';
      const pauses = record.pauses ?? [];
      const version = record.version ?? 1;
      if (
        deliverables.some(
          (item, index) => !record.deliverables[index]?.deliverableId,
        ) ||
        !record.status ||
        !record.pauses ||
        !record.version ||
        !record.playbook
      )
        await collection.updateOne(
          { _id: record._id },
          {
            $set: {
              deliverables,
              status,
              pauses,
              version,
              playbook: record.playbook ?? {
                checklist: [],
                acceptedEvidenceTypes: [],
                approval: 'none',
              },
            },
          },
        );
      if (collectionName === 'services') {
        await db.collection('serviceVersions').updateOne(
          { serviceId: record._id, version },
          {
            $setOnInsert: {
              serviceId: record._id,
              version,
              clientId: record.clientId,
              projectId: record.projectId ?? null,
              actorId: record.createdBy ?? null,
              actorName: 'System',
              reason: 'Initial assignment',
              effectiveAt: record.createdAt ?? new Date(0),
              before: null,
              after: { ...record, deliverables, status, pauses, version },
              createdAt: record.createdAt ?? new Date(0),
            },
          },
          { upsert: true },
        );
      }
    }
  }
}
