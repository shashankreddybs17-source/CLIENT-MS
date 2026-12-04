import { activityActors, activityPage } from '../../security/activity.js';
import { grants } from '../../security/permissions.js';
import { recordQuery } from '../operations/scope.js';
import { planFrom } from '../services/schema.js';

export async function serviceDeliverableOptions(db, auth, project) {
  if (!grants(auth.role, 'services', 'view')) return [];
  const filter = await recordQuery(db, auth, 'services', 'view', {
    clientId: project.clientId,
    projectId: { $in: [null, project._id] },
  });
  const rows = await db
    .collection('services')
    .find(filter)
    .sort({ name: 1 })
    .toArray();
  return rows.flatMap((row) =>
    planFrom(row).deliverables.map(({ name }) => ({
      serviceId: row._id,
      serviceName: row.name,
      name,
    })),
  );
}

export async function projectActivity(db, project, pagination) {
  const filter = {
    outcome: 'success',
    $or: [
      {
        module: { $in: ['projects', 'team', 'risks'] },
        clientId: project.clientId,
        projectId: project._id,
      },
      {
        module: 'projects',
        recordId: project._id,
        clientId: null,
        projectId: null,
      },
    ],
  };
  const { rows, ...page } = await activityPage(db, filter, pagination);
  const actors = await activityActors(db, rows);
  const legacy = new Map([
    ...(project.milestones ?? []).map((item) => [
      String(item._id),
      ['milestone', item.name],
    ]),
    ...(project.deliverables ?? []).map((item) => [
      String(item._id),
      ['deliverable', item.name],
    ]),
  ]);
  const oldActions = { create: 'added', edit: 'changed', archive: 'archived' };
  const riskActions = {
    create: 'risk_added',
    edit: 'risk_changed',
    resolve: 'risk_resolved',
    archive: 'risk_archived',
  };
  // Items in pre-upgrade activity used the project module's generic action.
  const items = rows.map((entry) => {
    const { _id, action, actorId, module, recordId, details, createdAt } =
      entry;
    const [kind, itemName] = legacy.get(String(recordId)) ?? [];
    return {
      id: String(_id),
      module,
      action:
        module === 'risks'
          ? (riskActions[action] ?? action)
          : kind && oldActions[action]
            ? kind + '_' + oldActions[action]
            : action,
      createdAt,
      actor: actors.get(String(actorId)) ?? null,
      subject:
        module === 'team'
          ? actors.get(String(details?.userId))
          : (details?.name ?? details?.title ?? itemName),
      ...(action === 'status_change' && {
        from: details?.from,
        to: details?.to,
      }),
    };
  });
  return { ...page, items };
}
