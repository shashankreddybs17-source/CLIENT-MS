import { Router } from 'express';
import { z } from 'zod';
import { objectId, publicRecord, read } from '../../http.js';
import { requirePermission } from '../../security/authorization.js';
import { permissions } from '../../security/permissions.js';
import { notificationSettings } from './notifications.js';
import { event } from './scope.js';
import {
  calendarTeamSettingsDefaults,
  calendarTeamSettingsSchema,
} from './calendar-conflicts.js';

const notificationSchema = z.strictObject({
  inApp: z.boolean(),
  disabledModules: z
    .array(z.enum(Object.keys(permissions)))
    .max(Object.keys(permissions).length),
});
const auditSchema = z.object({
  module: z.string().trim().max(40).optional(),
  before: objectId.optional(),
});
export const defaultWorkCategories = [
  { key: 'seo', label: 'SEO', subcategories: [] },
  {
    key: 'gmb',
    label: 'GMB',
    subcategories: ['Review', 'Reply', 'Profile update'],
  },
  { key: 'ads', label: 'Ads', subcategories: ['Search', 'Display', 'Social'] },
  { key: 'social', label: 'Social', subcategories: [] },
  { key: 'social_post', label: 'Social posts', subcategories: ['Post'] },
  { key: 'social_reel', label: 'Social reels', subcategories: ['Reel'] },
  { key: 'blog', label: 'Blog', subcategories: ['Article', 'Update'] },
  { key: 'other', label: 'Other', subcategories: [] },
];
const workCategorySchema = z.strictObject({
  key: z
    .string()
    .trim()
    .regex(/^[a-z0-9_-]{1,80}$/),
  label: z.string().trim().min(1).max(80),
  subcategories: z.array(z.string().trim().min(1).max(80)).max(30),
});
const taskWorkSettingsSchema = z
  .strictObject({
    workload: z
      .strictObject({
        openLimit: z.number().int().min(1).max(1000),
        overdueLimit: z.number().int().min(0).max(100),
      })
      .default({ openLimit: 15, overdueLimit: 3 }),
    pace: z
      .strictObject({
        onTrack: z.number().min(0).max(1),
        atRisk: z.number().min(0).max(1),
      })
      .refine(
        (value) => value.atRisk < value.onTrack,
        'At-risk threshold must be below the on-track threshold.',
      )
      .default({ onTrack: 0.9, atRisk: 0.7 }),
    categories: z.array(workCategorySchema).min(1).max(30).optional(),
  })
  .refine(
    (value) =>
      !value.categories ||
      new Set(value.categories.map(({ key }) => key)).size ===
        value.categories.length,
    'Work category keys must be unique.',
  );

export function settingsRoutes(db) {
  const router = Router();
  const calendarTeamSchema = calendarTeamSettingsSchema(z);
  const permit = (action) =>
    requirePermission(db, 'settings', action, { adminOnly: true });
  router.get(
    '/workspace-settings/notifications',
    permit('view'),
    async (_request, response) => {
      const { inApp, disabledModules } = await notificationSettings(db);
      response.json({ inApp, disabledModules });
    },
  );
  router.put(
    '/workspace-settings/notifications',
    permit('edit'),
    async (request, response) => {
      const fields = read(notificationSchema, request.body);
      await db
        .collection('workspaceSettings')
        .updateOne(
          { _id: 'notifications' },
          { $set: fields },
          { upsert: true },
        );
      await event(db, request, 'settings', 'edit_notifications', {});
      response.json(fields);
    },
  );
  router.get(
    '/workspace-settings/task-work',
    permit('view'),
    async (_request, response) => {
      const record = await db
        .collection('workspaceSettings')
        .findOne({ _id: 'workTracker' });
      response.json(
        taskWorkSettingsSchema.parse({
          workload: record?.workload,
          pace: record?.pace,
          categories: record?.categories ?? defaultWorkCategories,
        }),
      );
    },
  );
  router.put(
    '/workspace-settings/task-work',
    permit('edit'),
    async (request, response) => {
      const fields = read(taskWorkSettingsSchema, request.body);
      const current = await db
        .collection('workspaceSettings')
        .findOne({ _id: 'workTracker' });
      const categories =
        fields.categories ?? current?.categories ?? defaultWorkCategories;
      const previousKeys = new Set(
        (current?.categories ?? defaultWorkCategories).map(({ key }) => key),
      );
      const nextKeys = new Set(categories.map(({ key }) => key));
      const removedKeys = [...previousKeys].filter((key) => !nextKeys.has(key));
      if (removedKeys.length) {
        const used = await db.collection('work').distinct('category', {
          category: { $in: removedKeys },
        });
        if (used.length)
          return response.status(409).json({
            message:
              'Categories used by existing delivery records cannot be removed.',
            code: 'WORK_CATEGORY_IN_USE',
          });
      }
      const savedFields = { ...fields, categories };
      await db
        .collection('workspaceSettings')
        .updateOne(
          { _id: 'workTracker' },
          { $set: savedFields },
          { upsert: true },
        );
      await event(db, request, 'settings', 'edit_task_work_settings', {});
      response.json(savedFields);
    },
  );
  router.get(
    '/workspace-settings/calendar-team',
    permit('view'),
    async (_request, response) => {
      const stored = await db
        .collection('workspaceSettings')
        .findOne({ _id: 'calendarTeam' });
      response.json(
        calendarTeamSchema.parse({
          ...calendarTeamSettingsDefaults,
          ...(stored &&
            Object.fromEntries(
              Object.entries(stored).filter(
                ([key, value]) => key !== '_id' && value !== undefined,
              ),
            )),
        }),
      );
    },
  );
  router.put(
    '/workspace-settings/calendar-team',
    permit('edit'),
    async (request, response) => {
      const fields = read(calendarTeamSchema, request.body);
      await db
        .collection('workspaceSettings')
        .updateOne({ _id: 'calendarTeam' }, { $set: fields }, { upsert: true });
      await event(db, request, 'settings', 'edit_calendar_team_settings', {});
      response.json(fields);
    },
  );
  router.get(
    '/workspace-settings/audit',
    permit('view'),
    async (request, response) => {
      const { module, before } = read(auditSchema, request.query);
      const entries = await db
        .collection('auditLogs')
        .find({
          ...(module && { module }),
          ...(before && { _id: { $lt: before } }),
        })
        .sort({ _id: -1 })
        .limit(61)
        .toArray();
      const actors = await db
        .collection('users')
        .find(
          {
            _id: { $in: entries.map(({ actorId }) => actorId).filter(Boolean) },
          },
          { projection: { name: 1 } },
        )
        .toArray();
      const names = new Map(
        actors.map((user) => [String(user._id), user.name]),
      );
      const items = entries.slice(0, 60).map((entry) =>
        publicRecord({
          ...entry,
          actor: names.get(String(entry.actorId)) ?? null,
        }),
      );
      response.json({ items, more: entries.length > 60 });
    },
  );
  return router;
}
