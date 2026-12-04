import { useMemo, useState } from 'react';
import api from '../../api/client.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Notice,
  Select,
  Textarea,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import { showDate, useAction } from '../operations/shared.jsx';

const blankGoal = () => ({
  name: '',
  description: '',
  category: '',
  businessObjective: '',
  measurementUnit: '',
  baselineValue: 0,
  targetValue: 100,
  currentValue: 0,
  direction: 'increase',
  thresholdOperator: '',
  startDate: new Date().toISOString().slice(0, 10),
  targetDate: '',
  ownerId: '',
  serviceId: '',
  projectId: '',
  dataSource: 'manual',
  metricName: '',
  updateFrequency: 'monthly',
  status: 'active',
  reviewNotes: '',
});

function GoalProgressChart({ goal }) {
  const points = goal.progressHistory ?? [];
  if (points.length < 2) return null;
  const width = 320;
  const height = 86;
  const plot = points
    .map((point, index) => {
      const x = 8 + (index / (points.length - 1)) * (width - 16);
      const y =
        height -
        8 -
        (Math.max(0, Math.min(100, point.progress ?? 0)) / 100) * (height - 16);
      return `${x},${y}`;
    })
    .join(' ');
  return (
    <svg
      className="h-24 w-full max-w-96"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Progress history for ${goal.name}`}
    >
      <title>{`Goal progress history: ${points.map(({ progress }) => `${progress}%`).join(', ')}`}</title>
      {[0, 50, 100].map((value) => {
        const y = height - 8 - (value / 100) * (height - 16);
        return (
          <g key={value}>
            <line
              x1="8"
              x2={width - 8}
              y1={y}
              y2={y}
              stroke="var(--color-border)"
              strokeDasharray="3 3"
            />
            <text x="8" y={y - 2} fontSize="8" fill="var(--color-muted)">
              {value}%
            </text>
          </g>
        );
      })}
      <polyline
        points={plot}
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function GoalEditor({ goal, services, projects, owners, close, refresh }) {
  const [fields, setFields] = useState(() => ({
    ...blankGoal(),
    ...goal,
    ownerId: goal?.ownerId ?? '',
    serviceId: goal?.serviceId ?? '',
    projectId: goal?.projectId ?? '',
    thresholdOperator: goal?.thresholdOperator ?? '',
  }));
  const action = useAction(refresh);
  function update(key, value) {
    setFields((current) => ({ ...current, [key]: value }));
  }
  async function submit(event) {
    event.preventDefault();
    const formFields = Object.fromEntries(
      Object.entries(fields).filter(([key]) => key !== 'clientId'),
    );
    const body = {
      ...formFields,
      baselineValue: Number(fields.baselineValue),
      targetValue: Number(fields.targetValue),
      currentValue:
        fields.dataSource === 'manual'
          ? Number(fields.currentValue)
          : undefined,
      ownerId: fields.ownerId || null,
      serviceId: fields.serviceId || null,
      projectId: fields.projectId || null,
      thresholdOperator: fields.thresholdOperator || null,
    };
    await action.run(
      () =>
        goal
          ? api.patch(`/clients/${goal.clientId}/goals/${goal.id}`, body)
          : api.post(`/clients/${fields.clientId}/goals`, body),
      goal ? 'Goal updated.' : 'Goal created.',
      close,
    );
  }
  return (
    <Modal
      title={goal ? 'Edit client goal' : 'New client goal'}
      open
      onClose={close}
    >
      <form className="grid gap-3" onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Goal name">
            <Input
              value={fields.name}
              onChange={(event) => update('name', event.target.value)}
              required
              maxLength={120}
            />
          </Field>
          <Field label="Category">
            <Input
              value={fields.category}
              onChange={(event) => update('category', event.target.value)}
              maxLength={80}
            />
          </Field>
        </div>
        <Field label="Business objective">
          <Textarea
            value={fields.businessObjective}
            onChange={(event) =>
              update('businessObjective', event.target.value)
            }
            maxLength={2000}
          />
        </Field>
        <Field label="Description">
          <Textarea
            value={fields.description}
            onChange={(event) => update('description', event.target.value)}
            maxLength={3000}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Measurement unit">
            <Input
              value={fields.measurementUnit}
              onChange={(event) =>
                update('measurementUnit', event.target.value)
              }
              required
              maxLength={80}
              placeholder="sessions, leads, %"
            />
          </Field>
          <Field label="Baseline">
            <Input
              type="number"
              step="any"
              value={fields.baselineValue}
              onChange={(event) => update('baselineValue', event.target.value)}
              required
            />
          </Field>
          <Field label="Target">
            <Input
              type="number"
              step="any"
              value={fields.targetValue}
              onChange={(event) => update('targetValue', event.target.value)}
              required
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Direction">
            <Select
              value={fields.direction}
              onChange={(event) => update('direction', event.target.value)}
            >
              <option value="increase">Increase</option>
              <option value="decrease">Decrease</option>
              <option value="threshold">Threshold</option>
            </Select>
          </Field>
          {fields.direction === 'threshold' && (
            <Field label="Threshold rule">
              <Select
                value={fields.thresholdOperator}
                onChange={(event) =>
                  update('thresholdOperator', event.target.value)
                }
                required
              >
                <option value="">Choose rule</option>
                <option value="at_least">At least target</option>
                <option value="at_most">At most target</option>
              </Select>
            </Field>
          )}
          <Field label="Data source">
            <Select
              value={fields.dataSource}
              onChange={(event) => update('dataSource', event.target.value)}
            >
              <option value="manual">Manual entry</option>
              <option value="work_tracker">Work Tracker delivered units</option>
            </Select>
          </Field>
        </div>
        {fields.dataSource === 'manual' ? (
          <Field label="Current value">
            <Input
              type="number"
              step="any"
              value={fields.currentValue}
              onChange={(event) => update('currentValue', event.target.value)}
              required
            />
          </Field>
        ) : (
          <>
            <Field label="Linked service">
              <Select
                value={fields.serviceId}
                onChange={(event) => update('serviceId', event.target.value)}
                required
              >
                <option value="">Choose service</option>
                {services.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Work Tracker deliverable name">
              <Input
                value={fields.metricName}
                onChange={(event) => update('metricName', event.target.value)}
                required
                maxLength={120}
              />
            </Field>
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Start date">
            <Input
              type="date"
              value={fields.startDate}
              onChange={(event) => update('startDate', event.target.value)}
              required
            />
          </Field>
          <Field label="Target date">
            <Input
              type="date"
              value={fields.targetDate}
              onChange={(event) => update('targetDate', event.target.value)}
              required
            />
          </Field>
          <Field label="Responsible owner">
            <Select
              value={fields.ownerId}
              onChange={(event) => update('ownerId', event.target.value)}
            >
              <option value="">Unassigned</option>
              {owners.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Linked project">
            <Select
              value={fields.projectId}
              onChange={(event) => update('projectId', event.target.value)}
            >
              <option value="">None</option>
              {projects.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Update frequency">
            <Select
              value={fields.updateFrequency}
              onChange={(event) =>
                update('updateFrequency', event.target.value)
              }
            >
              {['manual', 'daily', 'weekly', 'monthly', 'quarterly'].map(
                (value) => (
                  <option key={value} value={value}>
                    {humanize(value)}
                  </option>
                ),
              )}
            </Select>
          </Field>
          <Field label="Status">
            <Select
              value={fields.status}
              onChange={(event) => update('status', event.target.value)}
            >
              {['planned', 'active', 'paused', 'achieved', 'missed'].map(
                (value) => (
                  <option key={value} value={value}>
                    {humanize(value)}
                  </option>
                ),
              )}
            </Select>
          </Field>
        </div>
        <Field label="Review notes">
          <Textarea
            value={fields.reviewNotes}
            onChange={(event) => update('reviewNotes', event.target.value)}
            maxLength={3000}
          />
        </Field>
        <Notice error={action.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={close}>
            Cancel
          </Button>
          <Button disabled={action.busy} loading={action.busy}>
            {goal ? 'Save goal' : 'Create goal'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ClientGoals({ client, user }) {
  const canView = can(user, 'clients', 'goals.view');
  const canEdit = can(user, 'clients', 'goals.edit');
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(null);
  const resource = useResource(
    canView ? `/clients/${client.id}/goals` : null,
    revision,
  );
  const services = useResource(
    canEdit ? `/clients/${client.id}/services` : null,
    revision,
  );
  const projects = useResource(
    canEdit ? `/clients/${client.id}/projects` : null,
    revision,
  );
  const owners = useResource(
    canEdit ? `/clients/${client.id}/owners` : null,
    revision,
  );
  const action = useAction(() => setRevision((value) => value + 1));
  const goals = useMemo(() => resource.data ?? [], [resource.data]);
  const attention = goals.filter((goal) => goal.needsAttention);
  const upcoming = goals
    .filter((goal) => goal.status === 'active' && !goal.overdue)
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const serviceRows = services.data ?? [];
  const projectRows = projects.data ?? [];
  const ownerRows = owners.data?.candidates ?? [];
  const completedCount = useMemo(
    () =>
      goals.filter((goal) => goal.status === 'achieved' || goal.progress >= 100)
        .length,
    [goals],
  );
  if (!canView)
    return <EmptyState>Your role cannot view client goals.</EmptyState>;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2>Goals and KPIs</h2>
          <p>
            {goals.length} goals · {completedCount} at target
          </p>
        </div>
        {canEdit && (
          <Button
            onClick={() => setEditing({ ...blankGoal(), clientId: client.id })}
          >
            New goal
          </Button>
        )}
      </div>
      <Notice
        error={
          resource.error || services.error || projects.error || owners.error
        }
      />
      <Notice>
        {attention.length} goals need attention · {upcoming.length} upcoming
        target dates
      </Notice>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {goals.map((goal) => (
          <Card key={goal.id} className="grid content-start gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3>{goal.name}</h3>
                <p className="m-0 text-sm text-muted">
                  {goal.category || 'Business goal'} · {goal.measurementUnit}
                </p>
              </div>
              <Badge
                tone={
                  goal.needsAttention
                    ? 'warning'
                    : goal.status === 'achieved' || goal.progress >= 100
                      ? 'success'
                      : goal.status === 'missed'
                        ? 'danger'
                        : 'info'
                }
              >
                {humanize(goal.status)}
                {goal.needsAttention ? ' · Attention' : ''}
              </Badge>
            </div>
            <div>
              <div className="flex justify-between text-sm">
                <span>Target vs actual</span>
                <strong>
                  {goal.currentValue} / {goal.targetValue}{' '}
                  {goal.measurementUnit}
                </strong>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${goal.progress}%` }}
                />
              </div>
              <p className="m-0 mt-1 text-sm text-muted">
                {goal.progress}% progress · {goal.dataSourceLabel}
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-muted">Owner</dt>
                <dd>
                  {ownerRows.find((owner) => owner.id === goal.ownerId)?.name ||
                    'Unassigned'}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Target date</dt>
                <dd>{showDate(goal.targetDate)}</dd>
              </div>
            </dl>
            <GoalProgressChart goal={goal} />
            {goal.progressHistory?.length > 0 && (
              <details>
                <summary className="cursor-pointer text-sm font-medium">
                  Progress history ({goal.progressHistory.length})
                </summary>
                <ol className="mt-2 grid gap-1 text-sm">
                  {goal.progressHistory.map((entry, index) => (
                    <li key={`${goal.id}-${index}`}>
                      {showDate(entry.at)} · {entry.currentValue}{' '}
                      {goal.measurementUnit} ({entry.progress}%) ·{' '}
                      {entry.source === 'manual'
                        ? 'Manual entry'
                        : 'Work Tracker'}
                      {entry.note ? ` · ${entry.note}` : ''}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {goal.reviewNotes && (
              <p className="m-0 text-sm text-muted">
                Review note: {goal.reviewNotes}
              </p>
            )}
            {canEdit && (
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => setEditing(goal)}
                >
                  Edit
                </Button>
                <Button
                  variant="quiet"
                  type="button"
                  onClick={() =>
                    void action.run(
                      () =>
                        api.delete(`/clients/${client.id}/goals/${goal.id}`),
                      'Goal archived.',
                    )
                  }
                >
                  Archive
                </Button>
              </div>
            )}
          </Card>
        ))}
      </div>
      {!resource.pending && !goals.length && (
        <EmptyState>No client goals have been added.</EmptyState>
      )}
      {editing && (
        <GoalEditor
          key={editing.id ?? 'new'}
          goal={editing.id ? editing : null}
          services={serviceRows}
          projects={projectRows}
          owners={ownerRows}
          close={() => setEditing(null)}
          refresh={() => setRevision((value) => value + 1)}
        />
      )}
    </div>
  );
}
