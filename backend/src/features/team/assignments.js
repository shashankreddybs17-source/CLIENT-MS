import { HttpError, publicRecord } from '../../http.js';
import { audit } from '../../security/audit.js';
import { active } from '../operations/scope.js';

export async function recordAssignment(
  db,
  request,
  { userId, clientId, projectId = null },
) {
  const assignment = {
    userId,
    clientId,
    projectId,
    assignedBy: request.auth.user._id,
    createdAt: new Date(),
  };
  try {
    const { insertedId } = await db
      .collection('assignments')
      .insertOne(assignment);
    return { _id: insertedId, ...assignment };
  } catch (error) {
    if (error.code === 11000)
      throw new HttpError(
        409,
        'This staff member is already assigned.',
        'ASSIGNMENT_EXISTS',
      );
    throw error;
  }
}

export function auditAssignment(db, request, assignment, action) {
  const { _id, clientId, projectId, userId } = assignment;
  return audit(db, request, {
    action,
    module: 'team',
    recordId: _id,
    clientId,
    projectId,
    details: { userId },
  });
}

export async function addAssignment(
  db,
  request,
  { userId, clientId, projectId = null },
) {
  const [user, client, project] = await Promise.all([
    db
      .collection('users')
      .findOne(
        { _id: userId, userType: 'staff', status: 'active' },
        { projection: { _id: 1 } },
      ),
    db
      .collection('clients')
      .findOne({ _id: clientId, ...active }, { projection: { _id: 1 } }),
    projectId &&
      db
        .collection('projects')
        .findOne(
          { _id: projectId, clientId, ...active },
          { projection: { _id: 1 } },
        ),
  ]);
  if (!user || !client || (projectId && !project)) {
    throw new HttpError(
      400,
      'Choose an active staff account, client, and matching project.',
      'INVALID_ASSIGNMENT',
    );
  }
  const assignment = await recordAssignment(db, request, {
    userId,
    clientId,
    projectId,
  });
  await auditAssignment(db, request, assignment, 'assignment_create');
  return assignment;
}

export async function removeAssignment(db, request, filter) {
  const existing = await db.collection('assignments').findOne(filter);
  if (existing && !existing.projectId) {
    const client = await db
      .collection('clients')
      .findOne(
        { _id: existing.clientId, archivedAt: null },
        { projection: { accountOwnerId: 1, backupOwnerId: 1 } },
      );
    if (
      client?.accountOwnerId?.equals(existing.userId) ||
      client?.backupOwnerId?.equals(existing.userId)
    ) {
      throw new HttpError(
        409,
        'Hand over the client ownership before removing this staff assignment.',
        'CLIENT_OWNER_ASSIGNED',
      );
    }
  }
  const assignment = await db
    .collection('assignments')
    .findOneAndDelete(filter);
  if (!assignment)
    throw new HttpError(404, 'Assignment not found.', 'NOT_FOUND');
  await auditAssignment(db, request, assignment, 'assignment_delete');
}

export async function assignmentRoster(
  db,
  scope,
  { includeCandidates = false, clientStaffOnly = false } = {},
) {
  const assignments = db.collection('assignments');
  const rows = await assignments.find(scope).toArray();
  const byUser = new Map(rows.map((entry) => [String(entry.userId), entry]));
  const ids = rows.map(({ userId }) => userId);
  const users = db.collection('users');
  const clientStaff =
    includeCandidates && clientStaffOnly
      ? await assignments.distinct('userId', {
          clientId: scope.clientId,
          projectId: null,
        })
      : null;
  const [assigned, available] = await Promise.all([
    users
      .find(
        { _id: { $in: ids }, userType: 'staff' },
        { projection: { name: 1, status: 1 } },
      )
      .sort({ name: 1 })
      .toArray(),
    includeCandidates
      ? users
          .find(
            {
              _id: { $nin: ids, ...(clientStaff && { $in: clientStaff }) },
              userType: 'staff',
              status: 'active',
            },
            { projection: { name: 1 } },
          )
          .sort({ name: 1 })
          .toArray()
      : [],
  ]);
  return {
    assigned: assigned.map((user) => {
      const assignment = byUser.get(String(user._id));
      return {
        ...publicRecord(user),
        assignmentId: String(assignment._id),
        assignedAt: assignment.createdAt,
      };
    }),
    ...(includeCandidates && { available: available.map(publicRecord) }),
  };
}
