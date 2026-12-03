const day = 86400000;

export function advanceOccurrence(
  date,
  frequency,
  anchorDay = date.getUTCDate(),
) {
  if (frequency === 'daily' || frequency === 'weekly') {
    return new Date(date.getTime() + (frequency === 'daily' ? day : 7 * day));
  }
  const result = new Date(date);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + 1);
  const last = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(anchorDay, last));
  return result;
}

export function recurrenceFields(task, prior) {
  if (
    prior?.recurrence === task.recurrence &&
    (prior?.dueAt?.getTime() ?? null) === (task.dueAt?.getTime() ?? null) &&
    (prior?.recurrenceUntil?.getTime() ?? null) ===
      (task.recurrenceUntil?.getTime() ?? null) &&
    Boolean(prior?.recurrencePaused) === Boolean(task.recurrencePaused)
  )
    return {};
  if (task.recurrence === 'none')
    return {
      nextOccurrenceAt: null,
      recurrenceDay: null,
      recurrencePaused: false,
    };
  if (task.recurrencePaused)
    return { nextOccurrenceAt: null, recurrenceDay: null };
  const anchor = task.dueAt ?? new Date();
  const nextOccurrenceAt = task.recurrencePaused
    ? null
    : advanceOccurrence(anchor, task.recurrence);
  return {
    nextOccurrenceAt:
      nextOccurrenceAt &&
      task.recurrenceUntil &&
      nextOccurrenceAt > task.recurrenceUntil
        ? null
        : nextOccurrenceAt,
    recurrenceDay: anchor.getUTCDate(),
  };
}

export async function materializeTasks(db, now = new Date()) {
  const tasks = db.collection('tasks');
  const due = await tasks
    .find({
      archivedAt: null,
      recurrencePaused: { $ne: true },
      nextOccurrenceAt: { $lte: now },
    })
    .sort({ nextOccurrenceAt: 1 })
    .limit(100)
    .toArray();
  for (const task of due) {
    const start = task.nextOccurrenceAt;
    const next = advanceOccurrence(start, task.recurrence, task.recurrenceDay);
    const nextOccurrenceAt =
      task.recurrenceUntil && next > task.recurrenceUntil ? null : next;
    const {
      name,
      description,
      priority,
      extraWork,
      recurrenceUntil,
      createdBy,
      assigneeId,
      clientId,
      projectId,
    } = task;
    try {
      await tasks.updateOne(
        { recurrenceSourceId: task._id, occurrenceAt: start },
        {
          $setOnInsert: {
            name,
            description,
            priority,
            extraWork,
            createdBy,
            assigneeId,
            clientId,
            projectId,
            status: 'todo',
            recurrence: 'none',
            recurrenceUntil: null,
            recurrencePaused: false,
            dependencies: [],
            checklist: [],
            parentId: null,
            dueAt: task.dueAt ? start : null,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true },
      );
    } catch (error) {
      // Another worker may have inserted the same unique occurrence after both
      // workers read the due parent. Treat only that already-materialized key
      // as success; other storage errors must still fail the scheduler tick.
      if (
        error.code !== 11000 ||
        !(await tasks.findOne({
          recurrenceSourceId: task._id,
          occurrenceAt: start,
        }))
      )
        throw error;
    }
    await tasks.updateOne(
      { _id: task._id, nextOccurrenceAt: start },
      { $set: { nextOccurrenceAt, recurrenceUntil } },
    );
  }
}
