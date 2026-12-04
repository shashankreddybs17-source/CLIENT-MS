import { z } from 'zod';
import { name, objectId } from '../../http.js';
import { scopeFields } from './scope.js';

export const description = z.string().trim().max(4000).default('');
export const requiredText = z.string().trim().min(1).max(4000);
export const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));
export const nullableInstant = instant.nullable().default(null);
export const nullableId = objectId.nullable().default(null);
export const names = z.object({ name, description });
export const lifecycle = z.enum(['planned', 'active', 'on_hold', 'completed']);
export const frequency = z.enum(['daily', 'weekly', 'monthly']);
export const httpLink = z
  .url()
  .refine((value) => ['https:', 'http:'].includes(new URL(value).protocol));

const evidenceItem = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('link'), value: httpLink }),
  z.strictObject({
    type: z.literal('text'),
    value: z.string().trim().min(1).max(4000),
  }),
  z.strictObject({
    type: z.literal('file'),
    fileId: objectId,
    caption: z.string().trim().max(300).default(''),
  }),
  z.strictObject({
    type: z.literal('screenshot'),
    fileId: objectId,
    caption: z.string().trim().max(300).default(''),
  }),
]);

const taskFields = {
  name,
  description,
  assigneeId: nullableId,
  collaborators: z
    .array(objectId)
    .max(50)
    .refine(
      (ids) => new Set(ids.map(String)).size === ids.length,
      'Choose different collaborators.',
    )
    .default([]),
  parentId: nullableId,
  startsAt: nullableInstant,
  dueAt: nullableInstant,
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  status: z.enum(['todo', 'in_progress', 'blocked', 'done']).default('todo'),
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly']).default('none'),
  recurrenceUntil: nullableInstant,
  recurrencePaused: z.boolean().default(false),
  dependencies: z
    .array(objectId)
    .max(20)
    .refine(
      (ids) => new Set(ids.map(String)).size === ids.length,
      'Choose different task dependencies.',
    )
    .default([]),
  extraWork: z.boolean().default(false),
  estimateMinutes: z
    .number()
    .int()
    .min(0)
    .max(1_000_000)
    .nullable()
    .default(null),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  internalNotes: z.string().trim().max(8000).default(''),
  evidenceItems: z.array(evidenceItem).max(40).default([]),
  overrideDoneReason: z.string().trim().min(1).max(2000).optional(),
  serviceId: nullableId,
  serviceDeliverableId: nullableId,
  servicePeriodKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
  projectMilestoneId: nullableId,
  projectDeliverableId: nullableId,
};

export const workFields = {
  name,
  description,
  serviceId: objectId,
  category: z.string().trim().min(1).max(80),
  subCategory: z.string().trim().max(80).nullable().default(null),
  performedAt: instant,
  hours: z.number().min(0.01).max(1000).nullable().default(null),
  units: z.number().int().min(1).max(100000).default(1),
  gmbReview: z.enum(['yes', 'no', 'not_applicable']).default('not_applicable'),
  evidenceIds: z.array(objectId).max(20).default([]),
  evidenceItems: z.array(evidenceItem).max(40).default([]),
  serviceDeliverableId: nullableId,
  servicePeriodKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
  serviceScheduleSlotId: nullableId,
  taskId: nullableId,
  status: z.enum(['draft', 'delivered', 'void']).default('delivered'),
  changeReason: z.string().trim().min(1).max(2000).optional(),
  duplicateEvidenceNote: z.string().trim().max(2000).default(''),
  extraWork: z.boolean().default(false),
  metrics: z
    .partialRecord(
      z.enum(['views', 'clicks', 'conversions', 'interactions', 'impressions']),
      z.number().int().min(0).max(1e9),
    )
    .default({}),
};

export const definitions = {
  tasks: { fields: taskFields, frozen: ['parentId'] },
  work: { fields: workFields },
  calendar: {
    fields: {
      name,
      description,
      startsAt: instant,
      endsAt: nullableInstant,
      allDay: z.boolean().default(false),
      blocksAvailability: z.boolean().default(false),
      kind: z.enum(['work', 'content', 'deadline', 'event']).default('event'),
      location: z.string().trim().max(300).default(''),
      meetingLink: z
        .union([httpLink, z.literal('')])
        .nullable()
        .transform((value) => value || null)
        .default(null),
      organizerId: nullableId,
      participantIds: z
        .array(objectId)
        .max(100)
        .refine(
          (ids) => new Set(ids.map(String)).size === ids.length,
          'Choose each participant only once.',
        )
        .default([]),
      timezone: z.string().trim().min(1).max(64).default('UTC'),
      recurrence: z
        .enum(['none', 'daily', 'weekly', 'monthly'])
        .default('none'),
      recurrenceInterval: z.number().int().min(1).max(52).default(1),
      recurrenceUntil: nullableInstant,
      recurrencePaused: z.boolean().default(false),
      reminders: z
        .array(z.coerce.number().int().min(0).max(10080))
        .max(5)
        .default([]),
    },
  },
  requests: {
    fields: {
      name,
      description,
      category: z.string().trim().max(80).default('General'),
      priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
      dueAt: nullableInstant,
      ownerId: nullableId,
      requestedBy: z.string().trim().max(120).default(''),
      resolution: description,
      status: z
        .enum([
          'new',
          'review',
          'accepted',
          'in_progress',
          'resolved',
          'rejected',
          'closed',
          'open',
          'in_review',
          'declined',
        ])
        .default('new'),
    },
  },
};

export function schemas(definition) {
  const editable = Object.fromEntries(
    Object.entries(definition.fields).filter(
      ([field]) => !definition.frozen?.includes(field),
    ),
  );
  return {
    create: z.strictObject({ ...scopeFields, ...definition.fields }),
    update: z
      .strictObject(editable)
      .partial()
      .refine((value) => Object.keys(value).length > 0, 'Provide a change.'),
  };
}
