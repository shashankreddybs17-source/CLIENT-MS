import { Router } from 'express';
import { z } from 'zod';
import { name, objectId, publicRecord, read } from '../../http.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { notify } from './notifications.js';
import { requiredText } from './schemas.js';
import {
  assertScope,
  assignedUser,
  cleanRecords,
  event,
  insertRecord,
  recordId,
  recordQuery,
  sameScope,
  scopedRecord,
  scopeFields,
  scopeFilters,
} from './scope.js';

const participants = z
  .array(objectId)
  .min(2)
  .max(50)
  .refine(
    (ids) => new Set(ids.map(String)).size === ids.length,
    'Choose different participants.',
  );
const newGroup = z.strictObject({
  ...scopeFields,
  name,
  participantIds: participants,
});
const postMessage = z.strictObject({
  body: requiredText,
  content: z.json().optional(),
  fileIds: z.array(objectId).max(10).default([]),
});

async function checkParticipants(db, scope, ids) {
  await Promise.all(ids.map((id) => assignedUser(db, scope, id)));
}

export function messageRoutes(db) {
  const router = Router();
  const groups = db.collection('groupChats');
  const messages = db.collection('chatMessages');
  const permit = (action) => requirePermission(db, 'messages', action);
  const membershipQuery = (request) =>
    request.auth.user.userType === 'admin'
      ? {}
      : { participantIds: request.auth.user._id };
  const one = (request, action) =>
    scopedRecord(db, request, 'messages', 'groupChats', action, {
      _id: recordId(request),
      ...membershipQuery(request),
    });

  router.get('/', permit('view'), async (request, response) => {
    const filter = read(scopeFilters, request.query);
    response.json(
      cleanRecords(
        await groups
          .find(
            await recordQuery(db, request.auth, 'messages', 'view', {
              ...filter,
              ...membershipQuery(request),
            }),
          )
          .sort({ updatedAt: -1 })
          .limit(250)
          .toArray(),
      ),
    );
  });
  router.post('/', permit('create'), async (request, response) => {
    const fields = read(newGroup, request.body);
    await assertScope(db, request, 'messages', 'create', fields);
    if (!fields.participantIds.some((id) => id.equals(request.auth.user._id)))
      await deny(db, request, 'messages', 'create');
    await checkParticipants(db, fields, fields.participantIds);
    const group = await insertRecord(
      db,
      request,
      'messages',
      'groupChats',
      fields,
    );
    await notify(db, {
      module: 'messages',
      collection: 'groupChats',
      record: group,
      key: 'chat-group/' + group._id,
      title: 'You were added to ' + group.name,
      recipients: group.participantIds,
      actorId: request.auth.user._id,
    });
    response.status(201).json(publicRecord(group));
  });
  router.put(
    '/:id/participants',
    requirePermission(db, 'messages', 'create', { adminOnly: true }),
    async (request, response) => {
      const group = await one(request, 'create');
      const fields = read(
        z.strictObject({ participantIds: participants }),
        request.body,
      );
      await checkParticipants(db, group, fields.participantIds);
      await groups.updateOne(
        { _id: group._id },
        { $set: { ...fields, updatedAt: new Date() } },
      );
      await event(db, request, 'messages', 'change_participants', group);
      response.sendStatus(204);
    },
  );
  router.get('/:id/posts', permit('view'), async (request, response) => {
    const group = await one(request, 'view');
    const before = request.query.before
      ? read(objectId, request.query.before)
      : null;
    const rows = await messages
      .find({ groupId: group._id, ...(before ? { _id: { $lt: before } } : {}) })
      .sort({ _id: -1 })
      .limit(75)
      .toArray();
    response.json(cleanRecords(rows.reverse()));
  });
  router.get('/:id', permit('view'), async (request, response) =>
    response.json(publicRecord(await one(request, 'view'))),
  );
  router.post('/:id/posts', permit('create'), async (request, response) => {
    const group = await one(request, 'create');
    if (!group.participantIds.some((id) => id.equals(request.auth.user._id)))
      await deny(db, request, 'messages', 'create', group._id);
    const fields = read(postMessage, request.body);
    for (const fileId of fields.fileIds)
      await scopedRecord(db, request, 'files', 'files', 'view', {
        _id: fileId,
        ...sameScope(group),
      });
    const post = await insertRecord(db, request, 'messages', 'chatMessages', {
      ...sameScope(group),
      ...fields,
      groupId: group._id,
      author: request.auth.user.name,
    });
    await groups.updateOne(
      { _id: group._id },
      { $set: { updatedAt: post.createdAt } },
    );
    await notify(db, {
      module: 'messages',
      collection: 'groupChats',
      record: group,
      key: 'chat-post/' + post._id,
      title: 'New message in ' + group.name,
      recipients: group.participantIds,
      actorId: request.auth.user._id,
    });
    response.status(201).json(publicRecord(post));
  });
  return router;
}
