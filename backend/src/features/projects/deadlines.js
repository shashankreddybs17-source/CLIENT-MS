import { projectQuery } from './scope.js';

export async function projectDeadlines(
  db,
  auth,
  { clientId, projectId, start, end },
) {
  const criteria = {
    ...(clientId && { clientId }),
    ...(projectId && { _id: projectId }),
  };
  const scoped = await projectQuery(db, auth, 'view', criteria);
  const interval = { $gte: start, $lt: end };
  const projects = db.collection('projects');
  const format = (row, type) => ({
    id: String(row._id),
    name: row.name,
    type,
    module: 'projects',
    startsAt: row.dueAt,
    endsAt: null,
    status: row.status ?? null,
    clientId: row.clientId,
    projectId: row.projectId ?? row._id,
  });
  const [root, ...groups] = await Promise.all([
    projects
      .find(
        { $and: [scoped, { dueAt: interval }] },
        { projection: { name: 1, dueAt: 1, clientId: 1, status: 1 } },
      )
      .sort({ dueAt: 1 })
      .limit(501)
      .toArray(),
    ...['milestones', 'deliverables'].map((type) =>
      projects
        .aggregate([
          { $match: scoped },
          { $unwind: '$' + type },
          {
            $match: {
              [type + '.archivedAt']: null,
              [type + '.dueAt']: interval,
            },
          },
          { $sort: { [type + '.dueAt']: 1 } },
          { $limit: 501 },
          {
            $project: {
              _id: '$' + type + '._id',
              name: '$' + type + '.name',
              dueAt: '$' + type + '.dueAt',
              status: '$' + type + '.status',
              clientId: 1,
              projectId: '$_id',
            },
          },
        ])
        .toArray(),
    ),
  ]);
  const cappedSources = [];
  if (root.length > 500) cappedSources.push('project deadlines');
  if (groups[0].length > 500) cappedSources.push('milestones');
  if (groups[1].length > 500) cappedSources.push('deliverables');
  return {
    items: [
      ...root.slice(0, 500).map((row) => format(row, 'project deadline')),
      ...groups[0].slice(0, 500).map((row) => format(row, 'milestone')),
      ...groups[1].slice(0, 500).map((row) => format(row, 'deliverable')),
    ],
    cappedSources,
  };
}
