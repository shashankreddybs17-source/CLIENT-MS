import { publicRecord } from '../../http.js';
import { activityActors, activityPage } from '../../security/activity.js';
import { scopedQuery } from '../../security/authorization.js';
import { grants } from '../../security/permissions.js';
import { recordQuery } from '../operations/scope.js';
import { projectQuery } from '../projects/scope.js';
import { assignmentRoster } from '../team/assignments.js';

export async function clientServices(
  db,
  auth,
  clientId,
  today = new Date().toISOString().slice(0, 10),
) {
  const filter = await recordQuery(db, auth, 'services', 'view', { clientId });
  const rows = await db
    .collection('services')
    .find(filter, {
      projection: {
        name: 1,
        frequency: 1,
        'deliverables.frequency': 1,
        startsOn: 1,
        endsOn: 1,
        projectId: 1,
      },
    })
    .sort({ name: 1 })
    .toArray();
  return rows.map(
    ({ _id, name, projectId, frequency, deliverables, startsOn, endsOn }) => ({
      id: String(_id),
      name,
      projectId: projectId ?? null,
      frequencies: [
        ...new Set(
          (deliverables?.length
            ? deliverables.map((item) => item.frequency)
            : [frequency]
          ).filter(Boolean),
        ),
      ],
      status:
        endsOn && endsOn < today
          ? 'ended'
          : startsOn && startsOn > today
            ? 'scheduled'
            : 'active',
    }),
  );
}

export async function clientProjects(db, auth, clientId) {
  const filter = await projectQuery(db, auth, 'view', { clientId });
  const rows = await db
    .collection('projects')
    .find(filter, { projection: { name: 1, status: 1, dueAt: 1 } })
    .sort({ name: 1 })
    .toArray();
  return rows.map((row) => publicRecord({ status: 'planned', ...row }));
}

export async function clientTeam(
  db,
  auth,
  clientId,
  { candidates = false } = {},
) {
  return assignmentRoster(
    db,
    { clientId, projectId: null },
    {
      includeCandidates: candidates && grants(auth.role, 'clients', 'edit'),
    },
  );
}

const activityModules = ['services', 'projects'];
const legacyActivityModules = [
  'tasks',
  'work',
  'calendar',
  'approvals',
  'files',
  'requests',
  'documents',
  'reports',
  'meetings',
];

export async function clientActivity(
  db,
  auth,
  clientId,
  { page = 1, pageSize = 30, legacy = false } = {},
) {
  const modules = [
    ...activityModules,
    ...(legacy ? legacyActivityModules : []),
  ].filter((feature) => grants(auth.role, feature, 'view'));
  const canViewCommunications = grants(
    auth.role,
    'clients',
    'communications.view',
  );
  const scoped = await recordQuery(db, auth, 'clients', 'view', {
    clientId,
    outcome: 'success',
    $or: [
      {
        module: 'clients',
        projectId: null,
        action: canViewCommunications
          ? { $exists: true }
          : { $ne: 'communication_log' },
      },
      {
        module: 'team',
        projectId: null,
        action: { $in: ['assignment_create', 'assignment_delete'] },
      },
      { module: { $in: modules } },
    ],
  });
  // Older direct client events identified the client only through recordId.
  const original = await scopedQuery(
    db,
    auth,
    'clients',
    'view',
    'recordId',
    undefined,
    {
      module: 'clients',
      clientId: null,
      projectId: null,
      recordId: clientId,
      outcome: 'success',
      action: { $ne: 'communication_log' },
    },
  );
  const query = { $or: [scoped, original] };
  const { rows, total } = await activityPage(db, query, { page, pageSize });
  const names = async (collection, condition) => {
    const items = await db
      .collection(collection)
      .find(condition, { projection: { name: 1 } })
      .toArray();
    return new Map(items.map((row) => [String(row._id), row.name]));
  };
  const [actors, services, projects] = await Promise.all([
    activityActors(db, rows),
    ...activityModules.map((module) =>
      names(module, {
        clientId,
        _id: {
          $in: rows
            .filter((row) => row.module === module)
            .map((row) => row.recordId)
            .filter(Boolean),
        },
      }),
    ),
  ]);
  const items = rows.map(
    ({ _id, module, action, actorId, recordId, createdAt, details }) => ({
      id: String(_id),
      module,
      action,
      createdAt,
      actor: actors.get(String(actorId)) ?? null,
      subject:
        module === 'services'
          ? services.get(String(recordId))
          : module === 'projects'
            ? projects.get(String(recordId))
            : module === 'team'
              ? actors.get(String(details?.userId))
              : undefined,
      ...(module === 'clients' &&
        action === 'status_change' && { from: details?.from, to: details?.to }),
      ...(module === 'clients' &&
        action === 'communication_log' && { communication: details }),
    }),
  );
  return { items, total, page, pageSize };
}
