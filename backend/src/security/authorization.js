import { HttpError } from '../http.js';
import { audit } from './audit.js';
import { grants } from './permissions.js';
import { buildAbility } from './ability.js';

export async function deny(db, request, module, action, recordId) {
  await audit(db, request, { action, module, recordId, outcome: 'denied' });
  throw new HttpError(403, 'Access denied.', 'ACCESS_DENIED');
}

export function requirePermission(
  db,
  module,
  action,
  { adminOnly = false } = {},
) {
  return async (request, _response, next) => {
    const { user } = request.auth;
    request.ability ??= buildAbility(request.auth);
    if (
      !request.ability.can(action, module) ||
      (adminOnly && user.userType !== 'admin')
    ) {
      await deny(db, request, module, action);
    }
    next();
  };
}

// Build filters from stored assignments before querying business records.
// Client-level and project-level scopes are distinct. A project assignment always checks its client.
export async function scopedQuery(
  db,
  auth,
  module,
  action,
  clientField,
  projectField,
  query = {},
  { mixed = false } = {},
) {
  if (!grants(auth.role, module, action)) return { _id: { $in: [] } };
  if (auth.user.userType === 'admin') return query;
  if (auth.user.userType !== 'staff') return { _id: { $in: [] } };

  const assignments = await db
    .collection('assignments')
    .find({
      userId: auth.user._id,
      ...(!mixed && { projectId: projectField ? { $ne: null } : null }),
    })
    .toArray();
  const clauses = assignments.map(({ clientId, projectId }) =>
    projectField
      ? { [clientField]: clientId, [projectField]: projectId }
      : { [clientField]: clientId },
  );
  return clauses.length
    ? { $and: [query, { $or: clauses }] }
    : { _id: { $in: [] } };
}
