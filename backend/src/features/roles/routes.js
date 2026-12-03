import { Router } from 'express';
import { z } from 'zod';
import { HttpError, name, objectId, publicRecord, read } from '../../http.js';
import { audit } from '../../security/audit.js';
import { deny, requirePermission } from '../../security/authorization.js';
import { permissions } from '../../security/permissions.js';

const roleSchema = z.strictObject({
  name,
  description: z.string().trim().max(500),
  permissions: z.strictObject(
    Object.fromEntries(
      Object.entries(permissions).map(([module, actions]) => [
        module,
        z
          .array(z.enum(actions))
          .max(actions.length)
          .transform((entries) => [...new Set(entries)])
          .optional(),
      ]),
    ),
  ),
});
const roleFields = { nameKey: 0 };

export function roleRoutes(db) {
  const router = Router();
  const roles = db.collection('roles');
  const permit = (action) =>
    requirePermission(db, 'settings', action, { adminOnly: true });

  router.get('/', permit('view'), async (_request, response) => {
    const records = await roles
      .find({}, { projection: roleFields })
      .sort({ name: 1 })
      .toArray();
    response.json({ roles: records.map(publicRecord), catalog: permissions });
  });

  router.post('/', permit('create'), async (request, response) => {
    const fields = read(roleSchema, request.body);
    const document = {
      ...fields,
      nameKey: fields.name.toLowerCase(),
      isAdminRole: false,
      isSystem: false,
    };
    const { insertedId } = await roles.insertOne(document);
    await audit(db, request, {
      action: 'role_create',
      module: 'settings',
      recordId: insertedId,
    });
    response.status(201).json({ id: insertedId.toHexString() });
  });

  router.put('/:id', permit('edit'), async (request, response) => {
    const roleId = read(objectId, request.params.id);
    const fields = read(roleSchema, request.body);
    const existing = await roles.findOne({ _id: roleId });
    if (!existing) throw new HttpError(404, 'Role not found.', 'NOT_FOUND');
    if (existing.isAdminRole)
      await deny(db, request, 'settings', 'edit', roleId);
    if (existing.isSystem && existing.name !== fields.name) {
      throw new HttpError(
        400,
        'System role names are protected.',
        'SYSTEM_ROLE',
      );
    }
    await roles.updateOne(
      { _id: roleId },
      { $set: { ...fields, nameKey: fields.name.toLowerCase() } },
    );
    await audit(db, request, {
      action: 'role_change',
      module: 'settings',
      recordId: roleId,
    });
    response.sendStatus(204);
  });
  return router;
}
