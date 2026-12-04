import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { HttpError, name, read } from '../../http.js';
import {
  description,
  frequency,
  instant,
  nullableId,
} from '../operations/schemas.js';
import { scopeFields } from '../operations/scope.js';

const target = z.number().int().min(0).max(100000);
const approval = z.enum(['none', 'internal', 'client']);
const evidenceType = z.enum(['link', 'screenshot', 'file', 'text']);
const playbook = z.strictObject({
  checklist: z.array(name).max(40).default([]),
  acceptedEvidenceTypes: z.array(evidenceType).max(4).default([]),
  approval: z
    .enum(['none', 'internal', 'internal_plus_client'])
    .default('none'),
});
const ruleFields = {
  frequency,
  target,
  evidenceRequired: z.boolean(),
  approval,
  rollover: z.enum(['carry_over', 'lapse']),
};
const ruleNames = Object.keys(ruleFields);
const deliverable = z.strictObject({
  name,
  ...ruleFields,
  evidenceRequired: ruleFields.evidenceRequired.default(false),
  approval: approval.default('none'),
  rollover: z.enum(['carry_over', 'lapse']).default('lapse'),
  deliverableId: z
    .union([
      z.instanceof(ObjectId),
      z
        .string()
        .regex(/^[a-f0-9]{24}$/i)
        .transform((value) => new ObjectId(value)),
    ])
    .optional(),
});
const deliverables = z
  .array(deliverable)
  .min(1)
  .max(40)
  .refine(
    (items) =>
      new Set(items.map((item) => item.name.toLowerCase())).size ===
      items.length,
    'Deliverable names must be unique within a plan.',
  );
const planFields = {
  code: z.string().trim().max(40).optional(),
  name: name.optional(),
  description: description.unwrap().optional(),
  category: z.string().trim().max(80).optional(),
  scope: z.string().trim().max(4000).optional(),
  exclusions: z.string().trim().max(4000).optional(),
  defaultDurationDays: z.number().int().min(1).max(3650).nullable().optional(),
  milestones: z
    .array(name)
    .max(30)
    .refine(
      (items) =>
        new Set(items.map((item) => item.toLowerCase())).size === items.length,
      'Milestone names must be unique within a plan.',
    )
    .optional(),
  startsOn: z.iso.date().nullable().optional(),
  endsOn: z.iso.date().nullable().optional(),
  frequency: frequency.optional(),
  target: target.optional(),
  evidenceRequired: z.boolean().optional(),
  approval: approval.optional(),
  deliverables: deliverables.optional(),
  playbook: playbook.optional(),
};

// Assignment-level ownership and renewal details are optional so existing
// service records and clients remain compatible with the expanded editor.
const assignmentFields = {
  ownerId: nullableId,
  deliveryTeamIds: z
    .array(
      z.union([
        z.instanceof(ObjectId),
        z
          .string()
          .regex(/^[a-f0-9]{24}$/i)
          .transform((value) => new ObjectId(value)),
      ]),
    )
    .max(50)
    .refine(
      (ids) => new Set(ids.map(String)).size === ids.length,
      'Choose different delivery team members.',
    )
    .default([]),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  renewalAt: z.iso.date().nullable().default(null),
  renewalType: z.string().trim().max(80).nullable().default(null),
  noticePeriodDays: z.number().int().min(0).max(3650).nullable().default(null),
  autoRenewal: z.boolean().default(false),
  notes: z.string().trim().max(4000).default(''),
};
const assignmentChanges = {
  ownerId: nullableId.optional(),
  deliveryTeamIds: assignmentFields.deliveryTeamIds.removeDefault().optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  renewalAt: z.iso.date().nullable().optional(),
  renewalType: z.string().trim().max(80).nullable().optional(),
  noticePeriodDays: z.number().int().min(0).max(3650).nullable().optional(),
  autoRenewal: z.boolean().optional(),
  notes: z.string().trim().max(4000).optional(),
};

export const planChanges = z
  .strictObject(planFields)
  .refine(
    (value) => Object.keys(value).length > 0,
    'Provide at least one change.',
  );
export const versionedPlanChanges = z
  .strictObject({
    ...planFields,
    ...assignmentChanges,
    reason: z.string().trim().min(1).max(2000),
    effectiveAt: instant,
  })
  .refine(
    (value) =>
      Object.keys(value).some(
        (key) => !['reason', 'effectiveAt'].includes(key),
      ),
    'Provide a service plan change.',
  );
export const serviceInput = z.strictObject({
  ...scopeFields,
  ...planFields,
  ...assignmentFields,
  templateId: nullableId,
});
export const sharingInput = z.strictObject({ shared: z.boolean() });

const pick = (record, keys) =>
  Object.fromEntries(
    keys
      .filter((key) => record[key] !== undefined)
      .map((key) => [key, record[key]]),
  );

// Older single-target records are exposed as a one-deliverable plan.
export function planFrom(record = {}, changes = {}) {
  const prior = pick(record, Object.keys(planFields));
  const fields = read(z.strictObject({ ...planFields, name }), {
    ...prior,
    ...changes,
  });
  if (fields.startsOn && fields.endsOn && fields.startsOn > fields.endsOn) {
    throw new HttpError(
      400,
      'The end date must follow the start date.',
      'INVALID_PLAN_DATES',
    );
  }
  let schedule = fields.deliverables;
  if (!schedule) {
    if (fields.frequency === undefined || fields.target === undefined) {
      throw new HttpError(
        400,
        'Add at least one deliverable with a frequency and target.',
        'DELIVERABLE_REQUIRED',
      );
    }
    schedule = [
      {
        name: fields.name,
        frequency: fields.frequency,
        target: fields.target,
        evidenceRequired: fields.evidenceRequired ?? false,
        approval: fields.approval ?? 'none',
        rollover: 'lapse',
      },
    ];
  } else if (
    !changes.deliverables &&
    ruleNames.some((key) => changes[key] !== undefined)
  ) {
    schedule = [
      { ...schedule[0], ...pick(changes, ruleNames) },
      ...schedule.slice(1),
    ];
  }
  return {
    ...(fields.code && { code: fields.code }),
    name: fields.name,
    description: fields.description ?? '',
    category: fields.category ?? 'General',
    scope: fields.scope ?? '',
    exclusions: fields.exclusions ?? '',
    defaultDurationDays: fields.defaultDurationDays ?? null,
    milestones: fields.milestones ?? [],
    startsOn: fields.startsOn ?? null,
    endsOn: fields.endsOn ?? null,
    deliverables: schedule,
    playbook: fields.playbook ?? {
      checklist: [],
      acceptedEvidenceTypes: [],
      approval: 'none',
    },
    ...pick(schedule[0], ruleNames),
  };
}
