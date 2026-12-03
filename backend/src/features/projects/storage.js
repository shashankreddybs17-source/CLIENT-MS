import { HttpError } from '../../http.js';
import { audit } from '../../security/audit.js';
import { active } from '../operations/scope.js';
import { itemStatus, itemTypes } from './model.js';
import { projectQuery, projectRecord } from './scope.js';

// Project and child mutations share one versioned document. Completion checks
// and milestone changes therefore cannot race across two collections.
export async function saveProject(
  db,
  request,
  project,
  fields,
  action = 'edit',
) {
  const updatedAt = new Date(
    Math.max(Date.now(), (project.updatedAt?.getTime() ?? 0) + 1),
  );
  const revision = project.updatedAt ?? { $exists: false };
  const identity = { _id: project._id, ...active };
  const filter = await projectQuery(db, request.auth, action, {
    ...identity,
    updatedAt: revision,
  });
  const saved = await db
    .collection('projects')
    .findOneAndUpdate(
      filter,
      { $set: { ...fields, updatedAt } },
      { returnDocument: 'after' },
    );
  if (!saved) {
    await projectRecord(db, request, action, identity, project._id);
    throw new HttpError(
      409,
      'The project changed. Refresh and try again.',
      'PROJECT_CHANGED',
    );
  }
  return saved;
}

export function projectEvent(
  db,
  request,
  project,
  action,
  recordId = project._id,
  details,
) {
  return audit(db, request, {
    module: 'projects',
    action,
    recordId,
    clientId: project.clientId,
    projectId: project._id,
    details,
  });
}

export async function initializeProjectItems(db) {
  const projects = db.collection('projects');
  const unmigrated = projects.find(
    { $or: itemTypes.map((type) => ({ [type]: { $exists: false } })) },
    {
      projection: { clientId: 1, milestones: 1, deliverables: 1 },
    },
  );
  for await (const project of unmigrated) {
    for (const type of itemTypes) {
      if (Array.isArray(project[type])) continue;
      const rows = await db
        .collection(type)
        .find({ clientId: project.clientId, projectId: project._id })
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
      const items = rows.map(
        ({ _id, name, description, status, dueAt, shared, archivedAt }) => ({
          _id,
          name,
          description,
          status: itemStatus(status),
          dueAt: dueAt ?? null,
          shared: shared === true,
          ...(archivedAt && { archivedAt }),
        }),
      );
      await projects.updateOne(
        { _id: project._id, [type]: { $exists: false } },
        { $set: { [type]: items } },
      );
    }
  }
}
