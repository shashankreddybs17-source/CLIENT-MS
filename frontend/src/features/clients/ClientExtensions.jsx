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

export function ClientHealthCard({ client, user }) {
  const clientId = client.id;
  const allowed = can(user, 'clients', 'health.view');
  const resource = useResource(allowed ? `/clients/${clientId}/health` : null);
  if (!allowed) return null;
  const health = resource.data;
  return (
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
