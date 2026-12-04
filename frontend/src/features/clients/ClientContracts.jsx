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
  Textarea,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import { showDate, useAction } from '../operations/shared.jsx';

function ContractEditor({
  contract,
  client,
  owners,
  documents,
  tasks,
  allowNotes,
  close,
  refresh,
}) {
  const [error, setError] = useState('');
  const action = useAction(refresh);
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      referenceId: form.get('referenceId'),
      title: form.get('title'),
      contractType: form.get('contractType'),
      documentId: form.get('documentId') || null,
      ownerId: form.get('ownerId') || null,
      startDate: form.get('startDate'),
      endDate: form.get('endDate'),
      renewalDate: form.get('renewalDate') || null,
      noticePeriodDays: Number(form.get('noticePeriodDays')),
      renewalStatus: form.get('renewalStatus'),
      agreementStatus: form.get('agreementStatus'),
      followUpTaskId: form.get('followUpTaskId') || null,
      ...(allowNotes && { internalNotes: form.get('internalNotes') }),
      ...(contract && {
        changeReason: form.get('changeReason'),
        effectiveDate: form.get('effectiveDate'),
      }),
    };
    await action.run(
      () =>
        contract
          ? api.patch(`/clients/${client.id}/contracts/${contract.id}`, body)
          : api.post(`/clients/${client.id}/contracts`, body),
      contract ? 'Contract amended.' : 'Contract created.',
      close,
    );
    setError(action.error);
  }
  return (
    <Modal
      title={contract ? 'Amend contract' : 'New contract'}
      open
      onClose={close}
    >
      <form className="grid gap-3" onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Contract reference">
            <Input
              name="referenceId"
              defaultValue={contract?.referenceId}
              required
              maxLength={100}
            />
          </Field>
          <Field label="Contract title">
            <Input
              name="title"
              defaultValue={contract?.title}
              required
              maxLength={120}
            />
          </Field>
          <Field label="Contract type">
            <Input
              name="contractType"
              defaultValue={contract?.contractType}
              required
              maxLength={100}
              placeholder="Agreement, proposal, retainer"
            />
          </Field>
          <Field label="Responsible owner">
            <Select name="ownerId" defaultValue={contract?.ownerId ?? ''}>
              <option value="">Unassigned</option>
              {owners.map((owner) => (
                <option key={owner.id} value={owner.id}>
                  {owner.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Agreement document">
            <Select name="documentId" defaultValue={contract?.documentId ?? ''}>
              <option value="">No linked document</option>
              {documents.map((document) => (
                <option key={document.id} value={document.id}>
                  {document.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Follow-up task">
            <Select
              name="followUpTaskId"
              defaultValue={contract?.followUpTaskId ?? ''}
            >
              <option value="">No linked task</option>
              {tasks.map((task) => (
                <option key={task.id} value={task.id}>
                  {task.title || task.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Start date">
            <Input
              name="startDate"
              type="date"
              defaultValue={contract?.startDate}
              required
            />
          </Field>
          <Field label="End date">
            <Input
              name="endDate"
              type="date"
              defaultValue={contract?.endDate}
              required
            />
          </Field>
          <Field label="Renewal date">
            <Input
              name="renewalDate"
              type="date"
              defaultValue={contract?.renewalDate ?? ''}
            />
          </Field>
          <Field label="Notice period (days)">
            <Input
              name="noticePeriodDays"
              type="number"
              min="0"
              max="3650"
              defaultValue={contract?.noticePeriodDays ?? 0}
              required
            />
          </Field>
          <Field label="Renewal status">
            <Select
              name="renewalStatus"
              defaultValue={contract?.renewalStatus ?? 'upcoming'}
            >
              {[
                'not_applicable',
                'upcoming',
                'in_discussion',
                'renewed',
                'not_renewing',
                'overdue',
              ].map((status) => (
                <option key={status} value={status}>
                  {humanize(status)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Agreement status">
            <Select
              name="agreementStatus"
              defaultValue={contract?.agreementStatus ?? 'active'}
            >
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              <option value="expired">Expired</option>
              <option value="terminated">Terminated</option>
            </Select>
          </Field>
        </div>
        {allowNotes && (
          <Field label="Internal notes">
            <Textarea
              name="internalNotes"
              defaultValue={contract?.internalNotes ?? ''}
              maxLength={5000}
            />
          </Field>
        )}
        {contract && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amendment effective date">
              <Input name="effectiveDate" type="date" required />
            </Field>
            <Field label="Reason for amendment">
              <Textarea name="changeReason" required maxLength={2000} />
            </Field>
          </div>
        )}
        <Notice error={error || action.error} />
        <div className="flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={close}>
            Cancel
          </Button>
          <Button disabled={action.busy} loading={action.busy}>
            {contract ? 'Save amendment' : 'Create contract'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ClientContracts({ client, user }) {
  const canView = can(user, 'clients', 'contracts.view');
  const canEdit = can(user, 'clients', 'contracts.edit');
  const allowNotes = can(user, 'clients', 'view_internal_notes');
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(null);
  const [terminating, setTerminating] = useState(null);
  const contracts = useResource(
    canView ? `/clients/${client.id}/contracts` : null,
    revision,
  );
  const owners = useResource(
    canEdit ? `/clients/${client.id}/owners` : null,
    revision,
  );
  const documents = useResource(
    canEdit && can(user, 'documents', 'view')
      ? `/documents?clientId=${encodeURIComponent(client.id)}`
      : null,
    revision,
  );
  const tasks = useResource(
    canEdit && can(user, 'tasks', 'view')
      ? `/tasks?clientId=${encodeURIComponent(client.id)}`
      : null,
    revision,
  );
  const action = useAction(() => setRevision((value) => value + 1));
  if (!canView)
    return <EmptyState>Your role cannot view contract records.</EmptyState>;
  const rows = contracts.data ?? [];
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2>Contracts and renewals</h2>
          <p>
            Operational agreement history, renewal dates and reminders. Billing
            and payments are managed elsewhere.
          </p>
        </div>
        {canEdit && (
          <Button onClick={() => setEditing({ create: true })}>
            New contract
          </Button>
        )}
      </div>
      <Notice
        error={
          contracts.error || owners.error || documents.error || tasks.error
        }
      />
      {rows.length ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((contract) => (
            <Card key={contract.id} className="grid content-start gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3>{contract.title}</h3>
                  <p className="m-0 text-sm text-muted">
                    {contract.referenceId} · {contract.contractType}
                  </p>
                </div>
                <Badge
                  tone={
                    contract.agreementStatus === 'active'
                      ? 'success'
                      : contract.agreementStatus === 'terminated' ||
                          contract.agreementStatus === 'expired'
                        ? 'neutral'
                        : 'warning'
                  }
                >
                  {humanize(contract.agreementStatus)}
                </Badge>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div>
                  <dt className="text-muted">Term</dt>
                  <dd>
                    {showDate(contract.startDate)} –{' '}
                    {showDate(contract.endDate)}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Renewal</dt>
                  <dd>{showDate(contract.renewalDate)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Renewal status</dt>
                  <dd>{humanize(contract.renewalStatus)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Notice period</dt>
                  <dd>{contract.noticePeriodDays} days</dd>
                </div>
                <div>
                  <dt className="text-muted">Version</dt>
                  <dd>{contract.version}</dd>
                </div>
                <div>
                  <dt className="text-muted">Owner</dt>
                  <dd>
                    {owners.data?.candidates?.find(
                      (owner) => owner.id === contract.ownerId,
                    )?.name || 'Unassigned'}
                  </dd>
                </div>
              </dl>
              {contract.documentId && (
                <p className="m-0 text-sm">Agreement document linked</p>
              )}
              {contract.terminationReason && (
                <Notice>
                  Termination: {contract.terminationReason} ·{' '}
                  {showDate(contract.terminationEffectiveDate)}
                </Notice>
              )}
              {contract.internalNotes && (
                <p className="m-0 text-sm text-muted">
                  Internal notes: {contract.internalNotes}
                </p>
              )}
              <details>
                <summary className="cursor-pointer text-sm font-medium">
                  Amendment history ({contract.amendmentHistory?.length ?? 0})
                </summary>
                <ol className="mt-2 grid gap-2 text-sm">
                  {contract.amendmentHistory?.map((entry) => (
                    <li key={entry.version}>
                      <strong>
                        v{entry.version} · {humanize(entry.action)}
                      </strong>
                      <p className="m-0 text-muted">
                        {showDate(entry.effectiveDate)} · {showDate(entry.at)}
                        {entry.reason ? ` · ${entry.reason}` : ''}
                      </p>
                    </li>
                  ))}
                </ol>
              </details>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => setEditing(contract)}
                  >
                    Amend
                  </Button>
                  {contract.agreementStatus === 'active' && (
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={() => setTerminating(contract)}
                    >
                      Terminate
                    </Button>
                  )}
                  <Button
                    variant="quiet"
                    type="button"
                    onClick={() =>
                      void action.run(
                        () =>
                          api.delete(
                            `/clients/${client.id}/contracts/${contract.id}`,
                          ),
                        'Contract archived.',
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
      ) : (
        !contracts.pending && (
          <EmptyState>
            No contracts or renewal records have been added.
          </EmptyState>
        )
      )}
      {editing && (
        <ContractEditor
          key={editing.id ?? 'new'}
          contract={editing.id ? editing : null}
          client={client}
          owners={owners.data?.candidates ?? []}
          documents={documents.data ?? []}
          tasks={tasks.data ?? []}
          allowNotes={allowNotes}
          close={() => setEditing(null)}
          refresh={() => setRevision((value) => value + 1)}
        />
      )}
      {terminating && (
        <Modal
          title="Terminate agreement"
          open
          onClose={() => setTerminating(null)}
        >
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void action.run(
                () =>
                  api.post(
                    `/clients/${client.id}/contracts/${terminating.id}/terminate`,
                    {
                      reason: form.get('reason'),
                      effectiveDate: form.get('effectiveDate'),
                    },
                  ),
                'Contract termination recorded.',
                () => setTerminating(null),
              );
            }}
          >
            <Field label="Effective termination date">
              <Input type="date" name="effectiveDate" required />
            </Field>
            <Field label="Termination reason">
              <Textarea name="reason" required maxLength={2000} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setTerminating(null)}
              >
                Cancel
              </Button>
              <Button variant="danger" disabled={action.busy}>
                Record termination
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
