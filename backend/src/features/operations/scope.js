import { z } from 'zod';
import { HttpError, objectId, publicRecord, read } from '../../http.js';
import { audit } from '../../security/audit.js';
import { deny, scopedQuery } from '../../security/authorization.js';

export const scopeFields = {
  clientId: objectId,
  projectId: objectId.nullable().default(null),
};
export const scopeFilters = z.object({
  clientId: objectId.optional(),
  projectId: objectId.optional(),
});
export const active = { archivedAt: null };
export const sameScope = ({ clientId, projectId }) => ({
  clientId,
  projectId: projectId ?? null,
});

export function recordQuery(db, auth, module, action, query = {}) {
  return scopedQuery(
    db,
    auth,
    module,
    action,
    'clientId',
    'projectId',
    { ...active, ...query },
    { mixed: true },
  );
}

export async function scopedRecord(
  db,
  request,
  module,
  collection,
  action,
  query,
) {
  const record = await db
    .collection(collection)
    .findOne(await recordQuery(db, request.auth, module, action, query));
  if (record) return record;
  if (request.auth.user.userType !== 'admin')
    await deny(db, request, module, action, query._id);
  throw new HttpError(404, 'Record not found.', 'NOT_FOUND');
}

export async function assertScope(db, request, module, action, record) {
  const scope = sameScope(record);
  if (request.auth.user.userType !== 'admin') {
    const assignment = await db
      .collection('assignments')
      .findOne({ userId: request.auth.user._id, ...scope });
    if (!assignment) await deny(db, request, module, action);
  }
  const client = await db
    .collection('clients')
    .findOne({ _id: scope.clientId, ...active }, { projection: { _id: 1 } });
  const project =
    !scope.projectId ||
    (await db.collection('projects').findOne(
      {
        _id: scope.projectId,
        clientId: scope.clientId,
        ...active,
      },
      { projection: { _id: 1 } },
    ));
  if (!client || !project)
    throw new HttpError(
      400,
      'Choose a client and a project that belongs to that client.',
      'INVALID_SCOPE',
    );
}

export async function assignedUser(db, scope, userId) {
  const user = await db.collection('users').findOne(
    {
      _id: userId,
      status: 'active',
      userType: { $in: ['admin', 'staff'] },
    },
    { projection: { name: 1, userType: 1, roleId: 1 } },
  );
  if (
    !user ||
    (user.userType !== 'admin' &&
      !(await db
        .collection('assignments')
        .findOne({ userId, ...sameScope(scope) })))
  ) {
    throw new HttpError(
      400,
      'Select an active team member assigned to this client or project.',
      'INVALID_ASSIGNEE',
    );
  }
  return user;
}

export function recordId(request) {
  return read(objectId, request.params.id);
}

export function event(db, request, module, action, record) {
  return audit(db, request, {
    module,
    action,
    recordId: record._id,
    ...sameScope(record),
  });
}

export async function insertRecord(db, request, module, collection, fields) {
  const now = new Date();
  let code;
  if (collection === 'tasks') {
    const sequence = await db
      .collection('sequences')
      .findOneAndUpdate(
        { _id: 'taskCode' },
        { $inc: { value: 1 } },
        { upsert: true, returnDocument: 'after' },
      );
    code = `TSK-${String(sequence.value).padStart(4, '0')}`;
  }
  const record = {
    ...fields,
    ...(code && { code }),
    createdBy: request.auth.user._id,
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await db.collection(collection).insertOne(record);
  const saved = { ...record, _id: insertedId };
  await event(db, request, module, 'create', saved);
  return saved;
}

export function cleanRecords(records) {
  return records.map(publicRecord);
}
