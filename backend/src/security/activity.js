export async function activityPage(db, query, { page, pageSize }) {
  const logs = db.collection('auditLogs');
  const [rows, total] = await Promise.all([
    logs
      .find(query, {
        projection: {
          module: 1,
          action: 1,
          createdAt: 1,
          actorId: 1,
          recordId: 1,
          details: 1,
        },
      })
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize)
      .toArray(),
    logs.countDocuments(query),
  ]);
  return { rows, total, page, pageSize };
}

export async function activityActors(db, rows) {
  const ids = rows.flatMap(({ actorId, module, details }) =>
    [actorId, module === 'team' && details?.userId].filter(Boolean),
  );
  const users = await db
    .collection('users')
    .find({ _id: { $in: ids } }, { projection: { name: 1 } })
    .toArray();
  return new Map(users.map(({ _id, name }) => [String(_id), name]));
}
