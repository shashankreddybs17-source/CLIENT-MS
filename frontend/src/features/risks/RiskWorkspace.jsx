import api from '../../api/client.js';
import { useState } from 'react';
import { AlertTriangle, Check, Pencil, Plus, Trash2 } from 'lucide-react';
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
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import { ActionNotice, useAction, showDate } from '../operations/shared.jsx';

const severityTone = { high: 'danger', medium: 'warning', low: 'info' };
const statusTone = {
  open: 'danger',
  mitigating: 'warning',
  resolved: 'success',
  accepted: 'neutral',
};

export function RiskForm({ risk, staff, action, onCancel, onSave }) {
  function submit(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const date = values.get('dueDate');
    onSave({
      title: values.get('title'),
      description: values.get('description'),
      severity: values.get('severity'),
      status: values.get('status'),
      ownerId: values.get('ownerId') || null,
      dueDate: date ? new Date(`${date}T23:59:59`).toISOString() : null,
      mitigation: values.get('mitigation'),
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Risk title">
          <Input
            name="title"
            required
            maxLength={160}
            defaultValue={risk?.title ?? ''}
          />
        </Field>
        <Field label="Severity">
          <Select name="severity" defaultValue={risk?.severity ?? 'medium'}>
            {['low', 'medium', 'high'].map((value) => (
              <option key={value} value={value}>
                {humanize(value)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status">
          <Select name="status" defaultValue={risk?.status ?? 'open'}>
            {['open', 'mitigating', 'accepted'].map((value) => (
              <option key={value} value={value}>
                {humanize(value)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Owner">
          <Select name="ownerId" defaultValue={risk?.ownerId ?? ''}>
            <option value="">Unassigned</option>
            {staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Due date">
          <Input
            name="dueDate"
            type="date"
            defaultValue={
              risk?.dueDate
                ? new Date(risk.dueDate).toISOString().slice(0, 10)
                : ''
            }
          />
        </Field>
        <Field label="Description">
          <Textarea
            name="description"
            rows={3}
            maxLength={4000}
            defaultValue={risk?.description ?? ''}
          />
        </Field>
        <Field label="Mitigation plan">
          <Textarea
            name="mitigation"
            rows={3}
            maxLength={4000}
            defaultValue={risk?.mitigation ?? ''}
          />
        </Field>
      </div>
      <ActionNotice action={action} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={action.busy}>
          {risk ? 'Save changes' : 'Add risk'}
        </Button>
      </div>
    </form>
  );
}

export function RiskList({
  project,
  user,
  health,
  scopeType = 'project',
  scopeId,
  scopeTitle,
  staff: providedStaff,
  showHealth = true,
}) {
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState(null);
  const recordId = scopeId ?? project.id;
  const query = new URLSearchParams({
    scopeType,
    scopeId: recordId,
  });
  const resource = useResource('/risks?' + query, revision);
  const team = useResource(
    !providedStaff && scopeType === 'project'
      ? '/projects/' + recordId + '/team'
      : null,
    revision,
  );
  const staff = providedStaff ?? team.data?.assigned ?? [];
  const action = useAction(() => setRevision((value) => value + 1));
  const canCreate = can(user, 'risks', 'create');

  function save(fields) {
    const operation = selection?.id
      ? () => api.patch('/risks/' + selection.id, fields)
      : () =>
          api.post('/risks', {
            ...fields,
            scopeType,
            scopeId: recordId,
          });
    void action.run(
      operation,
      selection?.id ? 'Risk updated.' : 'Risk added.',
      () => setSelection(null),
    );
  }

  async function resolve(risk) {
    void action.run(
      () => api.post('/risks/' + risk.id + '/resolve'),
      'Risk resolved.',
    );
  }

  async function archive(risk) {
    if (
      !(await requestConfirmation({
        title: 'Archive this risk?',
        message:
          'The risk will be removed from the active list and retained in its history.',
        confirmLabel: 'Archive',
        danger: true,
      }))
    )
      return;
    void action.run(() => api.delete('/risks/' + risk.id), 'Risk archived.');
  }

  return (
    <div
      className={`grid gap-4 ${showHealth ? 'xl:grid-cols-[minmax(0,1.5fr)_minmax(18rem,0.8fr)]' : ''}`}
    >
      <Card
        title={
          scopeTitle ??
          (scopeType === 'service' ? 'Service risks' : 'Project risks')
        }
        icon={AlertTriangle}
        action={
          canCreate && (
            <Button
              type="button"
              variant="primary"
              icon={Plus}
              onClick={() => setSelection({})}
            >
              Add risk
            </Button>
          )
        }
        className="grid content-start gap-4"
      >
        <Notice error={resource.error || team.error} />
        {resource.pending && (
          <div className="grid gap-2">
            <div className="h-16 animate-pulse rounded-xl bg-primary-soft/60" />
            <div className="h-16 animate-pulse rounded-xl bg-primary-soft/60" />
          </div>
        )}
        {resource.data?.length === 0 && (
          <EmptyState>No {scopeType} risks have been recorded.</EmptyState>
        )}
        {!!resource.data?.length && (
          <div className="grid gap-2">
            {resource.data.map((risk) => (
              <article
                key={risk.id}
                className="grid gap-3 rounded-xl border border-border bg-white p-4 sm:grid-cols-[minmax(0,1fr)_auto]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="m-0 truncate font-display text-base font-semibold">
                      {risk.title}
                    </h3>
                    <Badge tone={severityTone[risk.severity]}>
                      {humanize(risk.severity)}
                    </Badge>
                    <Badge tone={statusTone[risk.status]}>
                      {humanize(risk.status)}
                    </Badge>
                  </div>
                  {risk.description && (
                    <p className="mb-0 mt-2 whitespace-pre-wrap text-sm text-text-secondary">
                      {risk.description}
                    </p>
                  )}
                  {risk.mitigation && (
                    <p className="mb-0 mt-2 text-sm">
                      <span className="font-semibold">Mitigation:</span>{' '}
                      {risk.mitigation}
                    </p>
                  )}
                  <p className="mb-0 mt-2 text-xs text-muted">
                    {risk.ownerName ? `Owner: ${risk.ownerName} · ` : ''}
                    {risk.dueDate
                      ? `Due ${showDate(risk.dueDate)}`
                      : 'No due date'}
                  </p>
                </div>
                <div className="flex flex-wrap items-start gap-1">
                  {can(user, 'risks', 'edit') && (
                    <Button
                      type="button"
                      variant="ghost"
                      icon={Pencil}
                      aria-label={`Edit ${risk.title}`}
                      onClick={() => setSelection(risk)}
                    />
                  )}
                  {can(user, 'risks', 'resolve') &&
                    risk.status !== 'resolved' && (
                      <Button
                        type="button"
                        variant="secondary"
                        icon={Check}
                        onClick={() => resolve(risk)}
                      >
                        Resolve
                      </Button>
                    )}
                  {can(user, 'risks', 'delete') && (
                    <Button
                      type="button"
                      variant="ghost"
                      icon={Trash2}
                      aria-label={`Archive ${risk.title}`}
                      onClick={() => archive(risk)}
                    />
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
        <ActionNotice action={action} />
      </Card>
      {showHealth && (
        <Card title="System flagged" className="grid content-start gap-3">
          <p className="m-0 text-sm text-text-secondary">
            Calculated from project delivery records. These flags cannot be
            edited here.
          </p>
          {health?.reasons?.length ? (
            health.reasons.map((reason) => (
              <div
                key={reason.key}
                className="rounded-xl border border-warning/30 bg-warning-soft/40 p-3"
              >
                <p className="m-0 font-medium">{reason.label}</p>
                <p className="mb-0 mt-1 text-xs text-text-secondary">
                  Health impact: {reason.pointsLost} points
                </p>
              </div>
            ))
          ) : (
            <EmptyState>
              {health
                ? 'No system flags for this project.'
                : 'Health details are not available to your role.'}
            </EmptyState>
          )}
        </Card>
      )}
      <Modal
        title={selection?.id ? 'Edit project risk' : 'Add project risk'}
        subtitle="Record and track a project delivery risk."
        open={Boolean(selection)}
        onClose={() => setSelection(null)}
        width="max-w-3xl"
      >
        {selection && (
          <RiskForm
            risk={selection.id ? selection : null}
            staff={staff}
            action={action}
            onCancel={() => setSelection(null)}
            onSave={save}
          />
        )}
      </Modal>
    </div>
  );
}
