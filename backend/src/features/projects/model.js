import { z } from 'zod';
import { HttpError, name, objectId } from '../../http.js';
import { description, instant, nullableId } from '../operations/schemas.js';

export const projectStates = [
  'planned',
  'active',
  'on_hold',
  'completed',
  'cancelled',
];
export const priorities = ['low', 'normal', 'high', 'urgent'];
export const itemStates = ['pending', 'in_progress', 'done'];
export const itemTypes = ['milestones', 'deliverables'];
const notes = z.string().trim().max(8000);
const day = z.iso.date();
const start = z
  .union([
    instant,
    day.transform((value) => new Date(value + 'T00:00:00.000Z')),
  ])
  .nullable();
const due = z
  .union([
    instant,
    day.transform((value) => new Date(value + 'T23:59:59.999Z')),
  ])
  .nullable();
const fields = {
  name,
  description: description.unwrap(),
  status: z.enum(projectStates),
  priority: z.enum(priorities),
  startsAt: start,
  dueAt: due,
  internalNotes: notes,
  serviceId: nullableId,
  managerId: nullableId,
  goals: z.array(z.string().trim().min(1).max(300)).max(20),
};
const options = z.strictObject({
  ...fields,
  confirmOpenMilestones: z.boolean(),
});
export const newProject = z
  .strictObject({ ...fields, clientId: objectId })
  .partial()
  .required({ name: true, clientId: true });
export const projectChanges = options.partial();
const serviceDeliverable = z.strictObject({ serviceId: objectId, name });
const schedule = z.strictObject({
  name,
  description: description.unwrap(),
  status: z.enum(itemStates),
  dueAt: due,
});
const milestoneDependencies = z
  .array(objectId)
  .max(50)
  .refine(
    (ids) => new Set(ids.map(String)).size === ids.length,
    'Choose different milestone dependencies.',
  )
  .default([]);
export const itemInputs = {
  milestones: schedule.extend({
    confirmOpenMilestones: z.boolean(),
    dependsOnIds: milestoneDependencies,
  }),
  deliverables: schedule.extend({
    serviceDeliverable: serviceDeliverable.nullable(),
  }),
};
export const reorderInput = z.strictObject({
  milestoneIds: z.array(objectId).max(200),
});

export const itemStatus = (status) =>
  ({
    planned: 'pending',
    active: 'in_progress',
    on_hold: 'in_progress',
    completed: 'done',
  })[status] ??
  status ??
  'pending';

export const open = (record) => !record.archivedAt;
export function isOverdue(item, now) {
  return Boolean(item.dueAt && item.dueAt < now && item.status !== 'done');
}

export function verifyDates(startsAt, dueAt) {
  if (startsAt && dueAt && startsAt > dueAt) {
    throw new HttpError(
      400,
      'The due date must be on or after the start date.',
      'INVALID_PROJECT_DATES',
    );
  }
}

export function requireCompletionConfirmation(confirmed) {
  if (!confirmed)
    throw new HttpError(
      409,
      'This project has unfinished milestones. Confirm to continue.',
      'OPEN_MILESTONES',
    );
}

export function itemView(item, project, now, showService = false) {
  return {
    id: String(item._id),
    name: item.name,
    description: item.description ?? '',
    dueAt: item.dueAt ?? null,
    status: item.status,
    overdue: isOverdue(item, now),
    daysUntil: item.dueAt
      ? Math.ceil((new Date(item.dueAt).getTime() - now.getTime()) / 86_400_000)
      : null,
    shared: item.shared === true,
    ...(item.dependsOnIds && {
      dependsOn: item.dependsOnIds.flatMap((dependencyId) => {
        const dependency = (project.milestones ?? []).find((candidate) =>
          candidate._id.equals(dependencyId),
        );
        return dependency
          ? [
              {
                id: String(dependency._id),
                name: dependency.name,
                status: dependency.status,
              },
            ]
          : [];
      }),
      dependsOnIds: item.dependsOnIds.map(String),
    }),
    clientId: project.clientId,
    projectId: project._id,
    ...(showService && { serviceDeliverable: item.serviceDeliverable ?? null }),
  };
}

export function summary(project, now = new Date()) {
  const milestones = (project.milestones ?? []).filter(open);
  const completed = milestones.filter(({ status }) => status === 'done').length;
  const next = milestones.find(({ status }) => status !== 'done');
  const candidates = [
    ...milestones
      .filter(({ status }) => status !== 'done')
      .map((item) => ({ ...item, kind: 'milestone' })),
    ...(project.deliverables ?? [])
      .filter((item) => open(item) && item.status !== 'done')
      .map((item) => ({ ...item, kind: 'deliverable' })),
    ...(['completed', 'cancelled'].includes(project.status)
      ? []
      : [{ ...project, kind: 'project', status: 'pending' }]),
  ];
  const nearest = candidates
    .filter(({ dueAt }) => dueAt)
    .sort((a, b) => a.dueAt - b.dueAt)[0];
  const deadline = (item) => ({
    id: String(item._id),
    name: item.name,
    dueAt: item.dueAt ?? null,
    overdue: isOverdue(item, now),
    daysUntil: item.dueAt
      ? Math.ceil((new Date(item.dueAt).getTime() - now.getTime()) / 86_400_000)
      : null,
  });
  return {
    completed,
    total: milestones.length,
    percent: milestones.length
      ? Math.round((completed * 100) / milestones.length)
      : 0,
    nextMilestone: next ? deadline(next) : null,
    nearestDeadline: nearest
      ? { ...deadline(nearest), kind: nearest.kind }
      : null,
  };
}

export const maxItems = 200;
