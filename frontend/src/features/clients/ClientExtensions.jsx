import { useState } from 'react';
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
  Table,
  Textarea,
  HealthRing,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import {
  ActionNotice,
  LoadState,
  showDate,
  useAction,
} from '../operations/shared.jsx';

export function ClientHealthCard({ client, user, compact = false }) {
  const clientId = client.id;
  const allowed = can(user, 'clients', 'health.view');
  const resource = useResource(allowed ? `/clients/${clientId}/health` : null);
  if (!allowed) return null;
  const health = resource.data;
  return compact ? (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-white/20 bg-white/10 p-3">
      <HealthRing score={health?.score ?? 0} size={58} strokeWidth={5} />
      {health && (
        <span className="font-display text-xl font-semibold tabular-nums">
          {health.score}
        </span>
      )}
      <div className="min-w-0">
        <p className="m-0 text-xs text-white/70">Client health</p>
        {health ? (
          <>
            <Badge
              tone={
                health.status === 'green'
                  ? 'success'
                  : health.status === 'amber'
                    ? 'warning'
                    : 'danger'
              }
            >
              {humanize(health.status)}
            </Badge>
            {health.reasons[0] && (
              <span className="mt-1 block text-xs text-white/80">
                {health.reasons[0].label}
              </span>
            )}
            <details className="mt-1 text-xs text-white/85">
              <summary className="cursor-pointer">Why this score</summary>
              {health.reasons.length ? (
                <ul className="mb-0 mt-1 grid gap-1 pl-4">
                  {health.reasons.slice(1).map((reason) => (
                    <li key={reason.key}>{reason.label}</li>
                  ))}
                </ul>
              ) : (
                <p className="mb-0 mt-1">
                  No score reductions for current checks.
                </p>
              )}
            </details>
          </>
        ) : resource.pending ? (
          <span className="text-sm">Calculating…</span>
        ) : (
          <Notice error={resource.error} />
        )}
      </div>
    </div>
  ) : (
    <Card className="grid gap-3">
      <h2>Client health and key facts</h2>
      <Notice error={resource.error} />
      {resource.pending && <p>Calculating current health…</p>}
      {health && (
        <>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt className="text-muted">Status</dt>
              <dd>{humanize(client.status)}</dd>
            </div>
            <div>
              <dt className="text-muted">Account owner</dt>
              <dd>{client.accountOwnerName || 'Unassigned'}</dd>
            </div>
            <div>
              <dt className="text-muted">Backup owner</dt>
              <dd>{client.backupOwnerName || 'Unassigned'}</dd>
            </div>
            <div>
              <dt className="text-muted">Start date</dt>
              <dd>{client.startDate || '—'}</dd>
            </div>
          </dl>
          <div className="flex items-center gap-3">
            <span className="text-3xl font-semibold">{health.score}</span>
            <Badge
              tone={
                health.status === 'green'
                  ? 'success'
                  : health.status === 'amber'
                    ? 'warning'
                    : 'danger'
              }
            >
              {humanize(health.status)}
            </Badge>
          </div>
          <h3>Why this score</h3>
          {health.reasons.length ? (
            <ul className="m-0 grid gap-2 pl-5">
              {health.reasons.map((reason) => (
                <li key={reason.key}>
                  {reason.label}{' '}
                  <span className="font-medium text-danger">
                    −{reason.pointsLost}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p>No score reductions for the current checks.</p>
          )}
        </>
      )}
    </Card>
  );
}

const blankItem = () => ({
  title: '',
  description: '',
  ownerRole: '',
  dueDaysAfterStart: 0,
  createTask: false,
});
function TemplateEditor({ template, close, refresh }) {
  const [items, setItems] = useState(
    () =>
      template?.items?.map(
        ({
          title,
          description = '',
          ownerRole = '',
          dueDaysAfterStart = 0,
          createTask = false,
        }) => ({
          title,
          description,
          ownerRole,
          dueDaysAfterStart,
          createTask,
        }),
      ) ?? [blankItem()],
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    const body = {
      name: form.get('name'),
      description: form.get('description'),
      items,
    };
    try {
      if (template)
        await api.patch(`/client-onboarding/templates/${template.id}`, body);
      else await api.post('/client-onboarding/templates', body);
      refresh();
      close();
    } catch (failure) {
      setError(
        failure?.response?.data?.message ?? 'Could not save the template.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={template ? 'Edit onboarding template' : 'New onboarding template'}
      open
      onClose={close}
    >
      <form className="grid gap-4" onSubmit={submit}>
        <Field label="Template name">
          <Input
            name="name"
            defaultValue={template?.name}
            required
            maxLength={120}
          />
        </Field>
        <Field label="Description">
          <Textarea
            name="description"
            defaultValue={template?.description ?? ''}
            maxLength={2000}
          />
        </Field>
        <h3>Ordered onboarding items</h3>
        {items.map((item, index) => (
          <fieldset
            key={index}
            className="grid gap-3 rounded-xl border border-border p-3"
          >
            <legend>Item {index + 1}</legend>
            <Field label="Title">
              <Input
                value={item.title}
                required
                maxLength={120}
                onChange={(event) =>
                  setItems((rows) =>
                    rows.map((row, i) =>
                      i === index ? { ...row, title: event.target.value } : row,
                    ),
                  )
                }
              />
            </Field>
            <Field label="Description">
              <Textarea
                value={item.description}
                maxLength={1000}
                onChange={(event) =>
                  setItems((rows) =>
                    rows.map((row, i) =>
                      i === index
                        ? { ...row, description: event.target.value }
                        : row,
                    ),
                  )
                }
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Default owner role">
                <Input
                  value={item.ownerRole}
                  maxLength={100}
                  onChange={(event) =>
                    setItems((rows) =>
                      rows.map((row, i) =>
                        i === index
                          ? { ...row, ownerRole: event.target.value }
                          : row,
                      ),
                    )
                  }
                />
              </Field>
              <Field label="Due days after start">
                <Input
                  type="number"
                  min="0"
                  max="3650"
                  value={item.dueDaysAfterStart}
                  onChange={(event) =>
                    setItems((rows) =>
                      rows.map((row, i) =>
                        i === index
                          ? {
                              ...row,
                              dueDaysAfterStart: Number(event.target.value),
                            }
                          : row,
                      ),
                    )
                  }
                />
              </Field>
            </div>
            <label className="flex items-center gap-2">
              <Input
                type="checkbox"
                checked={item.createTask}
                onChange={(event) =>
                  setItems((rows) =>
                    rows.map((row, i) =>
                      i === index
                        ? { ...row, createTask: event.target.checked }
                        : row,
                    ),
                  )
                }
              />
              Create a linked task
            </label>
            {items.length > 1 && (
              <Button
                variant="quiet"
                type="button"
                onClick={() =>
                  setItems((rows) => rows.filter((_, i) => i !== index))
                }
              >
                Remove item
              </Button>
            )}
          </fieldset>
        ))}
        <Button
          variant="secondary"
          type="button"
          onClick={() => setItems((rows) => [...rows, blankItem()])}
        >
          Add item
        </Button>
        <Notice error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={close}>
            Cancel
          </Button>
          <Button disabled={busy} loading={busy}>
            {template ? 'Save template' : 'Create template'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ClientOnboarding({ client, user }) {
  const canView = can(user, 'clients', 'onboarding.view');
  const canEdit = can(user, 'clients', 'onboarding.edit');
  const [revision, setRevision] = useState(0);
  const [templateId, setTemplateId] = useState('');
  const [editing, setEditing] = useState(null);
  const [skipReasons, setSkipReasons] = useState({});
  const items = useResource(
    canView ? `/clients/${client.id}/onboarding` : null,
    revision,
  );
  const templates = useResource(
    canEdit || canView ? '/client-onboarding/templates' : null,
    revision,
  );
  const ownerOptions = useResource(
    canEdit ? `/clients/${client.id}/owners` : null,
    revision,
  );
  const action = useAction(() => setRevision((v) => v + 1));
  if (!canView)
    return <EmptyState>Your role cannot view onboarding.</EmptyState>;
  const progress = items.data?.progress;
  return (
    <div className="grid gap-4">
      <Card className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2>Onboarding</h2>
            {progress && (
              <p>
                {progress.done} of {progress.total} items complete
              </p>
            )}
          </div>
          {canEdit && (
            <div className="flex gap-2">
              <Field label="Onboarding template">
                <Select
                  value={templateId}
                  onChange={(event) => setTemplateId(event.target.value)}
                >
                  <option value="">Choose template</option>
                  {templates.data?.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button
                disabled={!templateId || action.busy}
                onClick={() =>
                  void action.run(
                    () =>
                      api.post(`/clients/${client.id}/onboarding`, {
                        templateId,
                      }),
                    'Onboarding started.',
                  )
                }
              >
                Start onboarding
              </Button>
            </div>
          )}
        </div>
        <Notice error={items.error || templates.error} />
        <ActionNotice action={action} />
        {items.data?.items?.length ? (
          <div className="overflow-x-auto rounded-xl border border-border">
            <Table>
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Owner</th>
                  <th>Due</th>
                  <th>Status</th>
                  {canEdit && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {items.data.items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.title}</strong>
                      {row.description && (
                        <small className="block">{row.description}</small>
                      )}
                    </td>
                    <td>{row.ownerName ?? '—'}</td>
                    <td>{showDate(row.dueAt)}</td>
                    <td>
                      <Badge
                        tone={
                          row.status === 'done' || row.status === 'skipped'
                            ? 'success'
                            : 'warning'
                        }
                      >
                        {humanize(row.status)}
                      </Badge>
                      {row.skipReason && (
                        <small className="block">{row.skipReason}</small>
                      )}
                    </td>
                    {canEdit && (
                      <td>
                        <Select
                          aria-label={`Change status for ${row.title}`}
                          value={row.status === 'skipped' ? 'open' : row.status}
                          onChange={(event) =>
                            void action.run(
                              () =>
                                api.patch(
                                  `/clients/${client.id}/onboarding/${row.id}`,
                                  {
                                    status: event.target.value,
                                  },
                                ),
                              'Onboarding item updated.',
                            )
                          }
                        >
                          <option value="open">Open</option>
                          <option value="done">Done</option>
                        </Select>
                        <Field label={`Reassign ${row.title}`}>
                          <Select
                            aria-label={`Reassign ${row.title}`}
                            value={row.ownerId ?? ''}
                            onChange={(event) =>
                              void action.run(
                                () =>
                                  api.patch(
                                    `/clients/${client.id}/onboarding/${row.id}`,
                                    {
                                      status: row.status,
                                      ownerId: event.target.value || null,
                                    },
                                  ),
                                'Onboarding owner updated.',
                              )
                            }
                          >
                            <option value="">Unassigned</option>
                            {ownerOptions.data?.candidates?.map((person) => (
                              <option key={person.id} value={person.id}>
                                {person.name}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        {!['done', 'skipped'].includes(row.status) && (
                          <div className="mt-2 grid gap-2">
                            <Field label={`Reason for skipping ${row.title}`}>
                              <Input
                                value={skipReasons[row.id] ?? ''}
                                maxLength={1000}
                                onChange={(event) =>
                                  setSkipReasons((current) => ({
                                    ...current,
                                    [row.id]: event.target.value,
                                  }))
                                }
                              />
                            </Field>
                            <Button
                              variant="secondary"
                              type="button"
                              disabled={
                                !skipReasons[row.id]?.trim() || action.busy
                              }
                              onClick={() =>
                                void action.run(
                                  () =>
                                    api.patch(
                                      `/clients/${client.id}/onboarding/${row.id}`,
                                      {
                                        status: 'skipped',
                                        skipReason: skipReasons[row.id].trim(),
                                      },
                                    ),
                                  'Onboarding item skipped.',
                                )
                              }
                            >
                              Skip item
                            </Button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        ) : (
          <EmptyState>No onboarding items have been started.</EmptyState>
        )}
      </Card>
      {canEdit && (
        <Card className="grid gap-3">
          <h2>Onboarding templates</h2>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setEditing({ create: true })}>
              New template
            </Button>
            {templates.data?.map((row) => (
              <span className="flex items-center gap-2" key={row.id}>
                {row.name}
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => setEditing(row)}
                >
                  Edit
                </Button>
                <Button
                  variant="danger"
                  type="button"
                  onClick={() =>
                    void action.run(
                      () =>
                        api.delete(`/client-onboarding/templates/${row.id}`),
                      'Template archived.',
                    )
                  }
                >
                  Archive
                </Button>
              </span>
            ))}
          </div>
        </Card>
      )}
      {editing && (
        <TemplateEditor
          template={editing.create ? null : editing}
          close={() => setEditing(null)}
          refresh={() => setRevision((v) => v + 1)}
        />
      )}
    </div>
  );
}

const offboardingCategories = [
  'final_deliverable',
  'task_review',
  'approval_review',
  'request_review',
  'contract_termination',
  'service_termination',
  'asset_handover',
  'access_revocation',
  'document_handover',
  'exit_feedback',
  'signoff',
  'other',
];

export function ClientOffboarding({ client, user, onChanged }) {
  const canView = can(user, 'clients', 'offboarding.view');
  const canEdit = can(user, 'clients', 'offboarding.edit');
  const canOverride = can(user, 'clients', 'offboarding.override');
  const [revision, setRevision] = useState(0);
  const [templateId, setTemplateId] = useState('');
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [reason, setReason] = useState('');
  const [noticeText, setNoticeText] = useState('');
  const [templateItems, setTemplateItems] = useState([
    {
      title: '',
      category: 'final_deliverable',
      mandatory: true,
      description: '',
    },
  ]);
  const [templateName, setTemplateName] = useState('');
  const workflow = useResource(
    canView ? `/clients/${client.id}/offboarding` : null,
    revision,
  );
  const templates = useResource(
    canView ? '/client-offboarding/templates' : null,
    revision,
  );
  const owners = useResource(
    canEdit ? `/clients/${client.id}/owners` : null,
    revision,
  );
  const action = useAction(() => setRevision((value) => value + 1));
  if (!canView)
    return <EmptyState>Your role cannot view client offboarding.</EmptyState>;

  const current = workflow.data?.current;
  const showAction = (fn, message, success) =>
    void action.run(fn, message, success);

  return (
    <div className="grid gap-4">
      <Card className="grid gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2>Offboarding</h2>
            <p>
              Track relationship closure, linked work and required handover.
              Checklist confirmation does not revoke access to external systems.
            </p>
          </div>
          {current && (
            <Badge
              tone={
                current.status === 'in_progress'
                  ? 'warning'
                  : current.status === 'completed'
                    ? 'success'
                    : 'neutral'
              }
            >
              {humanize(current.status)}
            </Badge>
          )}
        </div>
        <Notice error={workflow.error || templates.error} />
        <ActionNotice action={action} />
        {!current && canEdit && (
          <form
            className="grid gap-3 rounded-xl border border-border bg-surface-subtle p-4 md:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              showAction(
                () =>
                  api.post(`/clients/${client.id}/offboarding`, {
                    templateId: templateId || null,
                    reason,
                    effectiveDate: form.get('effectiveDate'),
                    ownerId: form.get('ownerId') || null,
                    contractTerminationReference: form.get('contractReference'),
                  }),
                'Offboarding started.',
              );
            }}
          >
            <Field label="Initiation reason">
              <Textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                required
                maxLength={2000}
              />
            </Field>
            <div className="grid gap-3">
              <Field label="Effective termination date">
                <Input name="effectiveDate" type="date" required />
              </Field>
              <Field label="Responsible owner">
                <Select name="ownerId" defaultValue="">
                  <option value="">Unassigned</option>
                  {owners.data?.candidates?.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Contract termination reference">
                <Input name="contractReference" maxLength={500} />
              </Field>
            </div>
            <Field label="Offboarding template">
              <Select
                value={templateId}
                onChange={(event) => setTemplateId(event.target.value)}
              >
                <option value="">No template</option>
                {templates.data?.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-end gap-2">
              <Button
                disabled={action.busy || !reason.trim()}
                loading={action.busy}
              >
                Start offboarding
              </Button>
              {canEdit && (
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => {
                    setTemplateName('');
                    setTemplateItems([
                      {
                        title: '',
                        category: 'final_deliverable',
                        mandatory: true,
                        description: '',
                      },
                    ]);
                    setEditingTemplate({ items: [] });
                  }}
                >
                  New template
                </Button>
              )}
            </div>
          </form>
        )}
        {current && (
          <>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-muted">Reason</dt>
                <dd>{current.reason}</dd>
              </div>
              <div>
                <dt className="text-muted">Effective date</dt>
                <dd>{current.effectiveDate}</dd>
              </div>
              <div>
                <dt className="text-muted">Owner</dt>
                <dd>
                  {owners.data?.candidates?.find(
                    (row) => row.id === current.ownerId,
                  )?.name ?? 'Unassigned'}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Contract reference</dt>
                <dd>{current.contractTerminationReference || '—'}</dd>
              </div>
            </dl>
            {current.relatedRecords?.length > 0 && (
              <section>
                <h3>Linked records</h3>
                <ul>
                  {current.relatedRecords.map((row) => (
                    <li key={`${row.type}-${row.id}`}>
                      {humanize(row.type)} · {row.name || row.id}{' '}
                      {canEdit && current.status === 'in_progress' && (
                        <Button
                          variant="quiet"
                          type="button"
                          onClick={() =>
                            showAction(
                              () =>
                                api.delete(
                                  `/clients/${client.id}/offboarding/links/${row.type}/${row.id}`,
                                ),
                              'Linked record removed.',
                            )
                          }
                        >
                          Remove
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section className="grid gap-3">
              <h3>Outstanding items to review</h3>
              {[
                ['tasks', 'Tasks', workflow.data?.review?.tasks ?? [], 'task'],
                [
                  'approvals',
                  'Approvals',
                  workflow.data?.review?.approvals ?? [],
                  null,
                ],
                [
                  'requests',
                  'Requests',
                  workflow.data?.review?.requests ?? [],
                  null,
                ],
                [
                  'services',
                  'Service assignments',
                  workflow.data?.review?.services ?? [],
                  'service',
                ],
                [
                  'documents',
                  'Documents',
                  workflow.data?.review?.documents ?? [],
                  'document',
                ],
              ].map(([key, label, records, linkType]) => (
                <div key={key} className="rounded-lg border border-border p-3">
                  <strong>
                    {label} ({records.length})
                  </strong>
                  {records.length ? (
                    <ul className="mb-0 mt-2 grid gap-1">
                      {records.map((record) => (
                        <li
                          key={record.id}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span>
                            {record.title || record.name} ·{' '}
                            {humanize(
                              record.status ||
                                record.stage ||
                                record.category ||
                                '',
                            )}
                          </span>
                          {linkType &&
                            canEdit &&
                            current.status === 'in_progress' &&
                            !current.relatedRecords?.some(
                              (linked) =>
                                linked.type === linkType &&
                                linked.id === record.id,
                            ) && (
                              <Button
                                variant="quiet"
                                type="button"
                                disabled={action.busy}
                                onClick={() =>
                                  showAction(
                                    () =>
                                      api.post(
                                        `/clients/${client.id}/offboarding/links`,
                                        { type: linkType, id: record.id },
                                      ),
                                    'Record linked.',
                                  )
                                }
                              >
                                Link
                              </Button>
                            )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mb-0 mt-1 text-sm text-muted">
                      No outstanding {label.toLowerCase()} in your permitted
                      scope.
                    </p>
                  )}
                </div>
              ))}
            </section>
            <section className="grid gap-2">
              <h3>Offboarding checklist</h3>
              {current.items?.length ? (
                current.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
                  >
                    <div>
                      <strong>{item.title}</strong>
                      <p className="m-0 text-sm text-muted">
                        {humanize(item.category)} ·{' '}
                        {item.mandatory ? 'Required' : 'Optional'}
                        {item.description ? ` · ${item.description}` : ''}
                      </p>
                      {item.note && <p className="m-0 text-sm">{item.note}</p>}
                    </div>
                    {canEdit && current.status === 'in_progress' ? (
                      <Select
                        aria-label={`Update ${item.title}`}
                        value={item.status}
                        onChange={(event) =>
                          showAction(
                            () =>
                              api.patch(
                                `/clients/${client.id}/offboarding/items/${item.id}`,
                                { status: event.target.value },
                              ),
                            'Checklist updated.',
                          )
                        }
                      >
                        <option value="open">Open</option>
                        <option value="done">Confirmed complete</option>
                        <option value="not_applicable">Not applicable</option>
                      </Select>
                    ) : (
                      <Badge
                        tone={
                          item.status === 'done'
                            ? 'success'
                            : item.status === 'not_applicable'
                              ? 'neutral'
                              : 'warning'
                        }
                      >
                        {humanize(item.status)}
                      </Badge>
                    )}
                  </div>
                ))
              ) : (
                <EmptyState>
                  No checklist items were added from the selected template.
                </EmptyState>
              )}
            </section>
            {current.status === 'in_progress' && canEdit && (
              <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                <Field
                  label={
                    canOverride
                      ? 'Override reason (only if required items remain)'
                      : 'Override reason'
                  }
                >
                  <Textarea
                    value={overrideReason}
                    onChange={(event) => setOverrideReason(event.target.value)}
                    maxLength={2000}
                    disabled={!canOverride}
                  />
                </Field>
                <Field label="Cancel reason">
                  <Textarea
                    value={noticeText}
                    onChange={(event) => setNoticeText(event.target.value)}
                    maxLength={2000}
                  />
                </Field>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={
                      action.busy ||
                      (canOverride &&
                        current.items?.some(
                          (item) => item.mandatory && item.status !== 'done',
                        ) &&
                        !overrideReason.trim())
                    }
                    onClick={() =>
                      showAction(
                        () =>
                          api.post(
                            `/clients/${client.id}/offboarding/complete`,
                            { overrideReason },
                          ),
                        'Offboarding completed.',
                        onChanged,
                      )
                    }
                  >
                    Complete and end relationship
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={action.busy || !noticeText.trim()}
                    onClick={() =>
                      showAction(
                        () =>
                          api.post(`/clients/${client.id}/offboarding/cancel`, {
                            reason: noticeText,
                          }),
                        'Offboarding cancelled.',
                        onChanged,
                      )
                    }
                  >
                    Cancel offboarding
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
        {canEdit && templates.data?.some((row) => row.archivedAt == null) && (
          <div className="flex flex-wrap gap-2">
            {templates.data.map((template) => (
              <div
                key={template.id}
                className="flex flex-wrap items-center gap-2"
              >
                <span>{template.name}</span>
                <Button
                  variant="quiet"
                  type="button"
                  onClick={() => {
                    setTemplateName(template.name);
                    setTemplateItems(
                      template.items.map(
                        ({ title, category, mandatory, description = '' }) => ({
                          title,
                          category,
                          mandatory,
                          description,
                        }),
                      ),
                    );
                    setEditingTemplate(template);
                  }}
                >
                  Edit
                </Button>
                <Button
                  variant="quiet"
                  type="button"
                  onClick={() =>
                    void action.run(
                      () =>
                        api.delete(
                          `/client-offboarding/templates/${template.id}`,
                        ),
                      'Template archived.',
                    )
                  }
                >
                  Archive
                </Button>
              </div>
            ))}
          </div>
        )}
        {!current && !canEdit && (
          <EmptyState>No offboarding workflow has been started.</EmptyState>
        )}
      </Card>
      {workflow.data?.history?.length > 0 && (
        <Card>
          <h2>Offboarding history</h2>
          <ol className="grid gap-2">
            {workflow.data.history.map((record) => (
              <li
                key={record.id}
                className="rounded-lg border border-border p-3"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>{humanize(record.status)}</strong>
                  <span className="text-sm text-muted">
                    {showDate(record.createdAt)}
                  </span>
                </div>
                <p className="m-0 text-sm">{record.reason}</p>
                {record.history?.map((event, index) => (
                  <p className="m-0 text-sm text-muted" key={index}>
                    {humanize(event.action)} · {showDate(event.at)}
                    {event.reason ? ` · ${event.reason}` : ''}
                  </p>
                ))}
                {canEdit && record.status !== 'in_progress' && (
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => {
                      const reopenReason = window.prompt(
                        'Reason for reopening this offboarding workflow',
                      );
                      if (reopenReason?.trim())
                        showAction(
                          () =>
                            api.post(
                              `/clients/${client.id}/offboarding/reopen`,
                              { reason: reopenReason.trim() },
                            ),
                          'Offboarding reopened.',
                          onChanged,
                        );
                    }}
                  >
                    Reopen
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </Card>
      )}
      {editingTemplate && (
        <Modal
          title={
            editingTemplate.id
              ? 'Edit offboarding template'
              : 'New offboarding template'
          }
          open
          onClose={() => setEditingTemplate(null)}
        >
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const items = templateItems.map((item) => ({
                ...item,
                title: item.title.trim(),
              }));
              if (items.some((item) => !item.title)) return;
              showAction(
                () =>
                  editingTemplate.id
                    ? api.patch(
                        `/client-offboarding/templates/${editingTemplate.id}`,
                        {
                          name: templateName,
                          items,
                        },
                      )
                    : api.post('/client-offboarding/templates', {
                        name: templateName,
                        items,
                      }),
                editingTemplate.id
                  ? 'Offboarding template updated.'
                  : 'Offboarding template created.',
              );
              setEditingTemplate(null);
              setTemplateName('');
              setTemplateItems([
                {
                  title: '',
                  category: 'final_deliverable',
                  mandatory: true,
                  description: '',
                },
              ]);
            }}
          >
            <Field label="Template name">
              <Input
                value={templateName}
                onChange={(event) => setTemplateName(event.target.value)}
                required
                maxLength={120}
              />
            </Field>
            <h3>Ordered checklist items</h3>
            {templateItems.map((item, index) => (
              <fieldset
                key={index}
                className="grid gap-2 rounded-lg border border-border p-3"
              >
                <legend>Item {index + 1}</legend>
                <Field label="Title">
                  <Input
                    value={item.title}
                    onChange={(event) =>
                      setTemplateItems((rows) =>
                        rows.map((row, i) =>
                          i === index
                            ? { ...row, title: event.target.value }
                            : row,
                        ),
                      )
                    }
                    required
                    maxLength={120}
                  />
                </Field>
                <Field label="Category">
                  <Select
                    value={item.category}
                    onChange={(event) =>
                      setTemplateItems((rows) =>
                        rows.map((row, i) =>
                          i === index
                            ? { ...row, category: event.target.value }
                            : row,
                        ),
                      )
                    }
                  >
                    {offboardingCategories.map((category) => (
                      <option key={category} value={category}>
                        {humanize(category)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Instructions">
                  <Textarea
                    value={item.description}
                    onChange={(event) =>
                      setTemplateItems((rows) =>
                        rows.map((row, i) =>
                          i === index
                            ? { ...row, description: event.target.value }
                            : row,
                        ),
                      )
                    }
                    maxLength={2000}
                  />
                </Field>
                <label className="flex items-center gap-2">
                  <Input
                    type="checkbox"
                    checked={item.mandatory}
                    onChange={(event) =>
                      setTemplateItems((rows) =>
                        rows.map((row, i) =>
                          i === index
                            ? { ...row, mandatory: event.target.checked }
                            : row,
                        ),
                      )
                    }
                  />
                  Required before completion
                </label>
                {templateItems.length > 1 && (
                  <Button
                    variant="quiet"
                    type="button"
                    onClick={() =>
                      setTemplateItems((rows) =>
                        rows.filter((_, i) => i !== index),
                      )
                    }
                  >
                    Remove item
                  </Button>
                )}
              </fieldset>
            ))}
            <Button
              variant="secondary"
              type="button"
              onClick={() =>
                setTemplateItems((rows) => [
                  ...rows,
                  {
                    title: '',
                    category: 'other',
                    mandatory: true,
                    description: '',
                  },
                ])
              }
            >
              Add checklist item
            </Button>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setEditingTemplate(null)}
              >
                Cancel
              </Button>
              <Button disabled={action.busy}>
                {editingTemplate.id ? 'Save template' : 'Create template'}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

const assetTypes = [
  'google_business_profile',
  'website',
  'domain',
  'hosting',
  'ad_account',
  'social_page',
  'analytics',
  'other',
];
export function ClientAssets({ client, user }) {
  const allowed = can(user, 'clients', 'assets.view');
  const editable = can(user, 'clients', 'assets.edit');
  const [revision, setRevision] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [editingAsset, setEditingAsset] = useState(null);
  const assets = useResource(
    allowed ? `/clients/${client.id}/assets` : null,
    revision,
  );
  const action = useAction(() => setRevision((v) => v + 1));
  if (!allowed)
    return <EmptyState>Your role cannot view client assets.</EmptyState>;
  async function save(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    const expiresAt = body.expiresAt || null;
    await action.run(
      () =>
        editingAsset
          ? api.patch(`/clients/${client.id}/assets/${editingAsset.id}`, {
              ...body,
              expiresAt,
            })
          : api.post(`/clients/${client.id}/assets`, { ...body, expiresAt }),
      editingAsset ? 'Asset updated.' : 'Asset added.',
      () => {
        setShowForm(false);
        setEditingAsset(null);
      },
    );
  }
  return (
    <Card className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2>Assets and access</h2>
        {editable && (
          <Button
            onClick={() => {
              setEditingAsset(null);
              setShowForm((v) => !v);
            }}
          >
            {showForm ? 'Close form' : 'Add asset'}
          </Button>
        )}
      </div>
      <Notice error={assets.error} />
      <ActionNotice action={action} />
      {showForm && editable && (
        <form
          key={editingAsset?.id ?? 'new'}
          className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2"
          onSubmit={save}
        >
          <Field label="Type">
            <Select name="type" required defaultValue={editingAsset?.type}>
              {assetTypes.map((type) => (
                <option key={type} value={type}>
                  {humanize(type)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Name">
            <Input
              name="name"
              required
              maxLength={120}
              defaultValue={editingAsset?.name}
            />
          </Field>
          <Field label="Link or identifier">
            <Input
              name="linkOrIdentifier"
              maxLength={2000}
              defaultValue={editingAsset?.linkOrIdentifier}
            />
          </Field>
          <Field label="Who holds access">
            <Input
              name="accessHolder"
              maxLength={200}
              defaultValue={editingAsset?.accessHolder}
            />
          </Field>
          <Field label="Access status">
            <Select
              name="accessStatus"
              defaultValue={editingAsset?.accessStatus ?? 'requested'}
            >
              <option value="requested">Requested</option>
              <option value="granted">Granted</option>
              <option value="revoked">Revoked</option>
            </Select>
          </Field>
          <Field label="Renewal or expiry date">
            <Input
              name="expiresAt"
              type="date"
              defaultValue={editingAsset?.expiresAt ?? ''}
            />
          </Field>
          <Field label="Notes">
            <Textarea
              name="notes"
              maxLength={3000}
              defaultValue={editingAsset?.notes}
            />
          </Field>
          <p className="sm:col-span-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Do not store passwords, API keys, tokens or other secrets here.
          </p>
          <div>
            <Button disabled={action.busy}>
              {editingAsset ? 'Save asset changes' : 'Save asset'}
            </Button>
          </div>
        </form>
      )}
      {assets.data?.length ? (
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <thead>
              <tr>
                <th>Asset</th>
                <th>Access</th>
                <th>Holder</th>
                <th>Renewal / expiry</th>
                {editable && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {assets.data.map((asset) => (
                <tr key={asset.id}>
                  <td>
                    {humanize(asset.type)} · {asset.name}
                    {asset.linkOrIdentifier && (
                      <div>
                        {/^https?:\/\//i.test(asset.linkOrIdentifier) ? (
                          <a
                            href={asset.linkOrIdentifier}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {asset.linkOrIdentifier}
                          </a>
                        ) : (
                          asset.linkOrIdentifier
                        )}
                      </div>
                    )}
                  </td>
                  <td>
                    <Badge
                      tone={
                        asset.accessStatus === 'granted'
                          ? 'success'
                          : asset.accessStatus === 'revoked'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {humanize(asset.accessStatus)}
                    </Badge>
                  </td>
                  <td>{asset.accessHolder || '—'}</td>
                  <td>{asset.expiresAt || '—'}</td>
                  {editable && (
                    <td>
                      <Button
                        variant="secondary"
                        type="button"
                        onClick={() => {
                          setEditingAsset(asset);
                          setShowForm(true);
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="danger"
                        type="button"
                        onClick={() =>
                          void action.run(
                            () =>
                              api.delete(
                                `/clients/${client.id}/assets/${asset.id}`,
                              ),
                            'Asset archived.',
                          )
                        }
                      >
                        Archive
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      ) : (
        <EmptyState>No assets are registered for this client.</EmptyState>
      )}
    </Card>
  );
}

export function ClientOwners({ client, user }) {
  const editable = can(user, 'clients', 'edit');
  const canHandover = can(user, 'clients', 'handover');
  const [revision, setRevision] = useState(0);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const resource = useResource(`/clients/${client.id}/owners`, revision);
  const action = useAction(() => setRevision((v) => v + 1));
  async function save(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    await action.run(
      () =>
        api.put(`/clients/${client.id}/owners`, {
          accountOwnerId: values.get('accountOwnerId') || null,
          backupOwnerId: values.get('backupOwnerId') || null,
        }),
      'Client owners updated.',
    );
  }
  async function handover(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    await action.run(
      () =>
        api.post('/client-handover', {
          clientId: client.id,
          toStaffId: values.get('toStaffId'),
          reason: values.get('reason'),
          reassignOpenTasks: values.has('reassignOpenTasks'),
        }),
      'Client ownership handed over.',
      () => setHandoverOpen(false),
    );
  }
  return (
    <div className="grid gap-4">
      <Card className="grid gap-4">
        <h2>Account ownership</h2>
        <Notice error={resource.error} />
        {resource.data?.warning && (
          <Notice>
            Account owner is deactivated or unavailable. Assign a new owner.
          </Notice>
        )}
        <form
          key={`${resource.data?.accountOwnerId ?? ''}/${resource.data?.backupOwnerId ?? ''}`}
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={save}
        >
          <Field label="Account owner">
            <Select
              name="accountOwnerId"
              defaultValue={resource.data?.accountOwnerId ?? ''}
              disabled={!editable}
            >
              <option value="">Not assigned</option>
              {resource.data?.candidates?.map((staff) => (
                <option key={staff.id} value={staff.id}>
                  {staff.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Backup owner">
            <Select
              name="backupOwnerId"
              defaultValue={resource.data?.backupOwnerId ?? ''}
              disabled={!editable}
            >
              <option value="">Not assigned</option>
              {resource.data?.candidates?.map((staff) => (
                <option key={staff.id} value={staff.id}>
                  {staff.name}
                </option>
              ))}
            </Select>
          </Field>
          {editable && (
            <div>
              <Button>Save owners</Button>
            </div>
          )}
        </form>
        <ActionNotice action={action} />
      </Card>
      {canHandover && (
        <Card>
          <h2>Handover</h2>
          <p>
            Transfer this client to another staff member assigned to the client.
          </p>
          <Button onClick={() => setHandoverOpen(true)}>
            Hand over client
          </Button>
        </Card>
      )}
      {handoverOpen && (
        <Modal
          title="Hand over client"
          open
          onClose={() => setHandoverOpen(false)}
        >
          <form className="grid gap-4" onSubmit={handover}>
            <Field label="New owner">
              <Select name="toStaffId" required>
                <option value="">Choose staff member</option>
                {resource.data?.candidates
                  ?.filter(
                    (staff) => staff.id !== resource.data?.accountOwnerId,
                  )
                  .map((staff) => (
                    <option key={staff.id} value={staff.id}>
                      {staff.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Reason">
              <Textarea name="reason" required maxLength={1000} />
            </Field>
            <label className="flex items-center gap-2">
              <Input name="reassignOpenTasks" type="checkbox" />
              Reassign this owner’s open client tasks
            </label>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setHandoverOpen(false)}
              >
                Cancel
              </Button>
              <Button>Confirm handover</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
