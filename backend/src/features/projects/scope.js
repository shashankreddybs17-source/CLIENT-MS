import { HttpError } from '../../http.js';
import { deny, scopedQuery } from '../../security/authorization.js';
import { active } from '../operations/scope.js';

export const projectModule = 'projects';

export const clientAccessQuery = (db, auth, action, input = {}) =>
  scopedQuery(db, auth, projectModule, action, '_id', undefined, {
    ...active,
    ...input,
  });

export async function projectQuery(
  db,
  auth,
  action,
  query = {},
  { includeArchived = false } = {},
) {
  const assigned = await scopedQuery(
    db,
    auth,
    projectModule,
    action,
    'clientId',
    '_id',
    { ...(!includeArchived && active), ...query },
  );
  if (auth.user.userType === 'admin') return assigned;
  const visibleClients = await db
    .collection('clients')
    .distinct('_id', await clientAccessQuery(db, auth, 'view'));
  return { $and: [assigned, { clientId: { $in: visibleClients } }] };
}

export async function projectRecord(db, request, action, query, recordId) {
  const project = await db
    .collection('projects')
    .findOne(await projectQuery(db, request.auth, action, query));
  if (project) return project;
  if (request.auth.user.userType !== 'admin')
    await deny(db, request, projectModule, action, recordId);
  throw new HttpError(404, 'Project record not found.', 'NOT_FOUND');
}
