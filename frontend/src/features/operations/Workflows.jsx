import api from '../../api/client.js';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import {
  EmptyState,
  Field,
  Notice,
  Button,
  Select,
  Input,
  Textarea,
  Table,
  Badge,
  Card,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from './definitions.js';
import { VersionLinks } from './FileWorkspace.jsx';
import { RecordEditor } from './Records.jsx';
import {
  ActionNotice,
  LoadState,
  metrics,
  showDate,
  useAction,
  useLookups,
} from './shared.jsx';

const decisions = {
  pending_internal: [
    { key: 'approve_internal', label: 'Approve internally', grant: 'approve' },
    {
      key: 'request_changes',
      label: 'Request changes',
      grant: 'approve',
      note: true,
    },
  ],
  pending_client: [
    {
      key: 'client_approved',
      label: 'Record external client approval',
      grant: 'approve',
      note: true,
    },
    {
      key: 'client_changes',
      label: 'Record external client changes',
      grant: 'approve',
      note: true,
    },
  ],
  changes_requested: [
    { key: 'resubmit', label: 'Resubmit for review', grant: 'edit' },
  ],
};
const decisionNames = {
  approve_internal: 'Approved internally',
  request_changes: 'Changes requested',
  resubmit: 'Resubmitted',
  client_approved: 'External client approval recorded',
  client_changes: 'External client changes recorded',
};

export function ApprovalActions({ record, user, refresh }) {
  const action = useAction(refresh);
  const linkedTasks = useResource('/approvals/' + record.id + '/tasks');
  const choices = (decisions[record.stage] ?? []).filter(
    ({ grant, key }) =>
      can(user, 'approvals', grant) && !(key === 'resubmit' && record.workId),
  );
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    void action.run(
      () => api.post('/approvals/' + record.id + '/decisions', fields),
      'Review updated.',
      () => form.reset(),
    );
  }
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0">Review workspace</h2>
        <Badge
          tone={
            record.stage === 'approved'
              ? 'success'
              : record.stage === 'rejected'
                ? 'danger'
                : record.stage === 'draft'
                  ? 'neutral'
                  : 'warning'
          }
        >
          {humanize(record.stage)}
        </Badge>
      </div>
      <dl className="grid gap-2 rounded-xl border border-border bg-page/50 p-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-text-secondary">Type / priority</dt>
          <dd className="m-0 font-medium">
            {humanize(record.approvalType ?? 'work')} ·{' '}
            {humanize(record.priority ?? 'normal')}
          </dd>
        </div>
        <div>
          <dt className="text-text-secondary">Due date</dt>
          <dd className="m-0 font-medium">
            {record.dueAt ? showDate(record.dueAt) : 'No due date'}
          </dd>
        </div>
        <div>
          <dt className="text-text-secondary">Review flow</dt>
          <dd className="m-0 font-medium">
            {humanize(record.reviewMode ?? 'single')}
            {record.clientRequired ? ' · Client step required' : ''}
          </dd>
        </div>
        <div>
          <dt className="text-text-secondary">Reviewers</dt>
          <dd className="m-0 font-medium">
            {record.reviewerIds?.length
              ? `${record.reviewerDecisions?.length ?? 0} of ${record.reviewerIds.length} complete`
              : record.workId
                ? 'Service review'
                : 'Not assigned'}
          </dd>
        </div>
      </dl>
      {record.instructions && (
        <div>
          <h3>Reviewer instructions</h3>
          <p className="whitespace-pre-wrap">{record.instructions}</p>
        </div>
      )}
      {record.internalNotes && (
        <div className="rounded-lg border border-border bg-amber-50 p-3">
          <h3 className="m-0">Internal notes</h3>
          <p className="mb-0 mt-1 whitespace-pre-wrap">
            {record.internalNotes}
          </p>
        </div>
      )}
      {!!record.checklist?.length && (
        <div>
          <h3>Review checklist</h3>
          <ul className="grid gap-1.5 pl-5">
            {record.checklist.map((item, index) => (
              <li
                key={`${item.label}-${index}`}
                className="flex items-center gap-2"
              >
                <Input
                  type="checkbox"
                  checked={item.complete}
                  disabled={
                    record.stage !== 'pending_internal' ||
                    !can(user, 'approvals', 'approve') ||
                    action.busy
                  }
                  onChange={(event) =>
                    void action.run(
                      () =>
                        api.patch(`/approvals/${record.id}/checklist`, {
                          items: [{ index, complete: event.target.checked }],
                        }),
                      'Checklist updated.',
                    )
                  }
                />
                <Badge tone={item.complete ? 'success' : 'warning'}>
                  {item.complete ? 'Complete' : 'Open'}
                </Badge>{' '}
                {item.label}
              </li>
            ))}
          </ul>
        </div>
      )}
      {record.stage === 'draft' &&
        can(user, 'approvals', 'edit') &&
        record.reviewerIds?.length > 0 && (
          <Button
            type="button"
            variant="secondary"
            disabled={action.busy}
            onClick={() =>
              void action.run(
                () => api.post('/approvals/' + record.id + '/submit'),
                'Approval submitted for review.',
              )
            }
          >
            Submit draft for review
          </Button>
        )}
      <h3 className="m-0">Review history</h3>
      {record.evidence?.length > 0 && can(user, 'files', 'view') && (
        <div className="grid gap-4">
          <h3>Submitted evidence</h3>
          {record.evidence.map(({ fileId, versionId }) => (
            <VersionLinks
              key={versionId}
              fileId={fileId}
              versionId={versionId}
            />
          ))}
        </div>
      )}
      {record.workId && can(user, 'work', 'view') && (
        <Link
          className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
          to={'/work?record=' + record.workId}
        >
          Open work entry
        </Link>
      )}
      <div className="grid gap-2">
        <h3>Linked tasks</h3>
        <Notice error={linkedTasks.error} />
        {(Array.isArray(linkedTasks.data) ? linkedTasks.data : []).map(
          (task) => (
            <Link key={task.id} to={'/tasks?record=' + task.id}>
              {task.name}
            </Link>
          ),
        )}
        {record.stage === 'changes_requested' &&
          !(Array.isArray(linkedTasks.data) && linkedTasks.data.length) &&
          can(user, 'tasks', 'create') && (
            <Button
              variant="secondary"
              type="button"
              disabled={action.busy}
              onClick={() =>
                void action.run(
                  () => api.post('/approvals/' + record.id + '/tasks', {}),
                  'Task created for requested changes.',
                )
              }
            >
              Create task for requested changes
            </Button>
          )}
      </div>
      <ol className="m-0 list-none p-0 [&>li]:border-l-2 [&>li]:border-primary/30 [&>li]:bg-page/70 [&>li]:px-3 [&>li]:py-2.5 [&>li+li]:mt-2 [&_p]:mt-2 [&_small]:mt-1 [&_small]:block">
        {record.history.map((item, index) => (
          <li key={index}>
            <strong>
              {decisionNames[item.action] ?? humanize(item.action)}
            </strong>
            <small>
              {item.actorName} · {showDate(item.at)}
            </small>
            {item.note && (
              <p className="whitespace-pre-wrap break-words">{item.note}</p>
            )}
          </li>
        ))}
      </ol>
      {record.stage === 'pending_client' && (
        <p className="text-sm text-muted">
          A staff member with approval permission can record the response
          received from the client outside the portal.
        </p>
      )}
      {choices.length > 0 && (
        <form className="grid gap-4" onSubmit={submit}>
          <Field label="Decision">
            <Select name="decision" required defaultValue="">
              <option value="" disabled>
                Choose a decision
              </option>
              {choices.map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Decision note"
            hint="Required for changes and external client decisions."
          >
            <Textarea name="note" rows={3} maxLength={4000} />
          </Field>
          <Button variant="primary" disabled={action.busy}>
            Save decision
          </Button>
        </form>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

export function WorkActions({ record, user, refresh }) {
  const action = useAction(refresh);
  const options = useLookups('work', record, user, ['services']);
  const reviewable = options.services?.some(
    (item) => item.id === record.serviceId && item.approval !== 'none',
  );
  const values = Object.entries(record.metrics ?? {});
  return (
    <Card className="grid gap-4">
      <h2>Evidence and review</h2>
      {can(user, 'work', 'share') && (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success">
            {record.shared ? 'Shared' : 'Internal only'}
          </Badge>
          <Button
            variant="secondary"
            type="button"
            disabled={action.busy}
            onClick={() =>
              action.run(
                () =>
                  api.post('/work/' + record.id + '/sharing', {
                    shared: !record.shared,
                  }),
                'Work entry visibility updated.',
              )
            }
          >
            {record.shared ? 'Make internal' : 'Mark as shared'}
          </Button>
        </div>
      )}
      {record.review && (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success">{humanize(record.review.stage)}</Badge>
          {can(user, 'approvals', 'view') && (
            <Link
              className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border border-transparent px-3 py-2 text-sm font-semibold text-primary bg-transparent hover:bg-primary-soft aria-pressed:bg-primary-soft aria-pressed:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-55 border-border bg-primary-soft text-primary hover:bg-primary-soft"
              to={'/approvals?record=' + record.review.id}
            >
              Open approval
            </Link>
          )}
        </div>
      )}
      {values.length > 0 && (
        <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
          {values.map(([metric, value]) => (
            <div key={metric}>
              <dt>{humanize(metric)}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {record.evidenceIds?.length ? (
        can(user, 'files', 'view') &&
        record.evidenceIds.map((id) => (
          <VersionLinks key={id} fileId={id} compact />
        ))
      ) : (
        <p className="text-sm text-muted">No evidence attached.</p>
      )}
      {reviewable && can(user, 'work', 'edit') && (
        <div>
          <Button
            variant="secondary"
            type="button"
            disabled={action.busy}
            onClick={() =>
              action.run(
                () => api.post('/work/' + record.id + '/submit'),
                'Review submission saved.',
              )
            }
          >
            Submit or resubmit for review
          </Button>
        </div>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

export function TaskActions({ record, user, refresh }) {
  const [creating, setCreating] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const children = useResource('/tasks/' + record.id + '/subtasks');
  const action = useAction(refresh);
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2>Subtasks</h2>
        {can(user, 'tasks', 'create') && !record.parentId && (
          <Button
            variant="secondary"
            type="button"
            onClick={() => setCreating((value) => !value)}
          >
            {creating ? 'Close form' : 'New subtask'}
          </Button>
        )}
      </div>
      {record.projectId &&
        can(user, 'projects', 'waiting.edit') &&
        can(user, 'tasks', 'edit') && (
          <div className="grid gap-2">
            {record.waitingOnClient?.active ? (
              <>
                <Badge tone="warning">
                  Waiting on client: {record.waitingOnClient.whatNeeded} ·{' '}
                  {record.waitingDays?.toFixed(1) ?? '0.0'} days ·{' '}
                  {record.waitingOnClient.askedByName || 'staff'} ·{' '}
                  {showDate(record.waitingOnClient.askedAt)}
                </Badge>
                <Button
                  variant="secondary"
                  type="button"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(
                      () =>
                        api.post('/tasks/' + record.id + '/waiting', {
                          waiting: false,
                        }),
                      'Task waiting state cleared.',
                    )
                  }
                >
                  Clear waiting state
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => setWaiting((value) => !value)}
                >
                  {waiting
                    ? 'Close waiting form'
                    : 'Mark task waiting on client'}
                </Button>
                {waiting && (
                  <form
                    className="grid gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const data = new FormData(event.currentTarget);
                      const whatNeeded = data.get('whatNeeded');
                      void action.run(
                        () =>
                          api.post('/tasks/' + record.id + '/waiting', {
                            waiting: true,
                            whatNeeded,
                            createRequest: data.has('createRequest'),
                          }),
                        'Task waiting state recorded.',
                        () => setWaiting(false),
                      );
                    }}
                  >
                    <Field label="What is needed from the client">
                      <Textarea name="whatNeeded" required maxLength={2000} />
                    </Field>
                    {can(user, 'requests', 'create') && (
                      <label className="flex items-center gap-2 text-sm">
                        <Input type="checkbox" name="createRequest" />
                        Create a linked support request
                      </label>
                    )}
                    <Button disabled={action.busy}>Save waiting state</Button>
                  </form>
                )}
              </>
            )}
            <ActionNotice action={action} />
          </div>
        )}
      {creating && (
        <RecordEditor
          collection="tasks"
          scope={{ clientId: record.clientId, projectId: record.projectId }}
          user={user}
          refresh={refresh}
          initialValues={{ parentId: record.id }}
          close={() => setCreating(false)}
        />
      )}
      {record.parentId && (
        <Link
          className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
          to={'/tasks?record=' + record.parentId}
        >
          Open parent task
        </Link>
      )}
      {record.recurrenceSourceId && (
        <Link
          className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
          to={'/tasks?record=' + record.recurrenceSourceId}
        >
          Open recurring source
        </Link>
      )}
      <LoadState resource={children} empty="No subtasks yet." />
      {children.data?.length > 0 && (
        <ul className="m-0 list-none p-0">
          {children.data.map((item) => (
            <li key={item.id}>
              <Link
                className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                to={'/tasks?record=' + item.id}
              >
                {item.name}
              </Link>
              <span>{humanize(item.status)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function DeliveryActions({ record, user }) {
  return (
    record.fileId &&
    can(user, 'files', 'view') && (
      <Card className="grid gap-4">
        <h2>Deliverable file</h2>
        <VersionLinks fileId={record.fileId} compact />
      </Card>
    )
  );
}

export function RequestActions({ record, user, refresh }) {
  const [revision, setRevision] = useState(0);
  const path = '/requests/' + record.id;
  const messages = useResource(path + '/replies', revision);
  const action = useAction(() => {
    setRevision((value) => value + 1);
    refresh();
  });
  const canEdit = can(user, 'requests', 'edit');
  function reply(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form).get('body');
    void action.run(
      () => api.post(path + '/replies', { body }),
      'Response added.',
      () => form.reset(),
    );
  }
  return (
    <Card className="grid gap-4">
      <h2>Request history</h2>
      {record.statusHistory?.length > 0 && (
        <ol className="m-0 list-none p-0 [&>li]:border-l-2 [&>li]:border-primary/30 [&>li]:bg-page/70 [&>li]:px-3 [&>li]:py-2.5 [&>li+li]:mt-2 [&_small]:mt-1 [&_small]:block">
          {record.statusHistory.map((item, index) => (
            <li key={index}>
              <strong>
                {item.from
                  ? humanize(item.from) + ' → ' + humanize(item.to)
                  : 'Request created · ' + humanize(item.to)}
              </strong>
              <small>
                {item.actorName} · {showDate(item.at)}
              </small>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3>Responses</h3>
        {record.taskId && can(user, 'tasks', 'view') && (
          <Link
            className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border border-transparent px-3 py-2 text-sm font-semibold text-primary bg-transparent hover:bg-primary-soft aria-pressed:bg-primary-soft aria-pressed:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-55 border-border bg-primary-soft text-primary hover:bg-primary-soft"
            to={'/tasks?record=' + record.taskId}
          >
            Open converted task
          </Link>
        )}
        {!record.taskId &&
          canEdit &&
          can(user, 'tasks', 'create') &&
          ['accepted', 'resolved'].includes(record.status) && (
            <Button
              variant="secondary"
              type="button"
              disabled={action.busy}
              onClick={() =>
                action.run(() => api.post(path + '/convert'), 'Task created.')
              }
            >
              Convert to task
            </Button>
          )}
      </div>
      <LoadState resource={messages} empty="No responses yet." />
      {messages.data?.length > 0 && (
        <ol className="m-0 list-none p-0 [&>li]:border-l-2 [&>li]:border-primary/30 [&>li]:bg-page/70 [&>li]:px-3 [&>li]:py-2.5 [&>li+li]:mt-2 [&_p]:mt-2 [&_small]:mt-1 [&_small]:block">
          {messages.data.map((item) => (
            <li key={item.id}>
              <strong>{item.author}</strong>
              <small>{showDate(item.createdAt)}</small>
              <p className="whitespace-pre-wrap break-words">{item.body}</p>
            </li>
          ))}
        </ol>
      )}
      {canEdit && (
        <form className="grid gap-4" onSubmit={reply}>
          <Field label="Add a response">
            <Textarea name="body" required maxLength={4000} rows={3} />
          </Field>
          <Button variant="primary" disabled={action.busy}>
            Send response
          </Button>
        </form>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

export function ReportActions({ record, user, refresh }) {
  const action = useAction(refresh);
  const path = '/reports/' + record.id;
  const metricNames = metrics.filter((metric) =>
    record.rows?.some((row) => row.metrics?.[metric] !== undefined),
  );
  async function exportReport() {
    const response = await api.get(path + '/csv', { responseType: 'blob' });
    const url = URL.createObjectURL(response.data);
    const download = document.createElement('a');
    download.href = url;
    download.download = 'delivery-report.csv';
    download.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2>Delivery against targets</h2>
        <div className="flex flex-wrap items-center gap-2">
          {can(user, 'reports', 'edit') && (
            <Button
              variant="secondary"
              type="button"
              disabled={action.busy}
              onClick={() =>
                action.run(
                  () => api.post(path + '/regenerate'),
                  'Report regenerated as an internal draft.',
                )
              }
            >
              Regenerate
            </Button>
          )}
          {can(user, 'reports', 'approve') && (
            <Button
              variant="secondary"
              type="button"
              disabled={action.busy}
              onClick={() =>
                action.run(
                  () =>
                    api.post(path + '/publication', {
                      published: !record.published,
                    }),
                  'Publication status updated.',
                )
              }
            >
              {record.published ? 'Unpublish' : 'Mark as published'}
            </Button>
          )}
          {can(user, 'reports', 'export') && (
            <Button
              variant="secondary"
              type="button"
              disabled={action.busy}
              onClick={() => action.run(exportReport, 'Report exported.')}
            >
              Export CSV
            </Button>
          )}
        </div>
      </div>
      <ActionNotice action={action} />
      <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
        {Object.entries(record.totals ?? {}).map(([key, value]) => (
          <div key={key}>
            <dt>{humanize(key)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {record.gaps?.map((gap) => (
        <Notice key={gap}>{gap}</Notice>
      ))}
      {record.rows?.length ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <Table>
            <thead>
              <tr>
                {[
                  'Service',
                  'Frequency',
                  'Expected',
                  'Logged',
                  'Verified',
                  ...metricNames.map(humanize),
                ].map((item) => (
                  <th key={item} scope="col">
                    {item}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {record.rows.map((row) => (
                <tr key={row.serviceId}>
                  <td>{row.service}</td>
                  <td>{humanize(row.frequency) || '—'}</td>
                  <td>{row.expected ?? '—'}</td>
                  <td>{row.logged}</td>
                  <td>{row.verified}</td>
                  {metricNames.map((metric) => (
                    <td key={metric}>{row.metrics?.[metric] ?? '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      ) : (
        <EmptyState>No service rows for this period.</EmptyState>
      )}
    </Card>
  );
}

export function MeetingActions({ record, user, refresh }) {
  const path = '/meetings/' + record.id;
  const action = useAction(refresh);
  const [itemRevision, setItemRevision] = useState(0);
  const [actionKey, setActionKey] = useState('');
  const actionItems = useResource(path + '/action-items', itemRevision);
  const people = useLookups('meetings', record, user, ['people']);
  const participant = record.participants.find(
    ({ userId }) => userId === user.id,
  );
  const canComplete =
    record.organizerId === user.id &&
    can(user, 'meetings', 'edit') &&
    record.status === 'scheduled';
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2>Participants</h2>
        <div className="flex flex-wrap items-center gap-2">
          <a
            className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border border-transparent px-3 py-2 text-sm font-semibold text-primary bg-transparent hover:bg-primary-soft aria-pressed:bg-primary-soft aria-pressed:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-55 border-border bg-primary-soft text-primary hover:bg-primary-soft"
            href={record.link}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open meeting link
          </a>
          {record.status === 'scheduled' &&
            participant &&
            !participant.joinedAt && (
              <Button
                variant="primary"
                type="button"
                disabled={action.busy}
                onClick={() =>
                  action.run(
                    () => api.post(path + '/join'),
                    'Your join confirmation was recorded.',
                  )
                }
              >
                Confirm I joined
              </Button>
            )}
          {canComplete && (
            <Button
              variant="secondary"
              type="button"
              disabled={action.busy}
              onClick={() =>
                action.run(
                  () => api.post(path + '/complete'),
                  'Meeting marked complete.',
                )
              }
            >
              Mark complete
            </Button>
          )}
        </div>
      </div>
      <p className="text-sm text-muted">
        Joining is self-reported. Reminders depend on the enabled notification
        channel.
      </p>
      <ul className="m-0 list-none p-0">
        {record.participants.map(({ userId, name, joinedAt }) => (
          <li key={userId}>
            <strong>{name}</strong>
            <span>
              {joinedAt
                ? 'Self-reported joined · ' + showDate(joinedAt)
                : 'Awaiting confirmation'}
            </span>
          </li>
        ))}
      </ul>
      <div className="grid gap-3 border-t border-border pt-4">
        <h3>Action items</h3>
        <LoadState resource={actionItems} empty="No action items yet." />
        {actionItems.data?.length > 0 && (
          <ul className="m-0 list-none p-0 [&>li+li]:border-t [&>li+li]:border-border [&>li+li]:pt-2">
            {actionItems.data.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-2">
                <Link to={'/tasks?record=' + item.id}>{item.name}</Link>
                <Badge tone={item.status === 'done' ? 'success' : 'info'}>
                  {humanize(item.status)}
                </Badge>
                {item.dueAt && <small>Due {showDate(item.dueAt)}</small>}
              </li>
            ))}
          </ul>
        )}
        {canComplete &&
          can(user, 'tasks', 'create') &&
          record.status === 'scheduled' && (
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const values = Object.fromEntries(new FormData(form));
                const key = actionKey || globalThis.crypto.randomUUID();
                setActionKey(key);
                void action.run(
                  () =>
                    api.post(path + '/action-items', {
                      ...values,
                      dueAt: values.dueAt
                        ? new Date(values.dueAt).toISOString()
                        : null,
                      key,
                    }),
                  'Action item added as a task.',
                  () => {
                    form.reset();
                    setActionKey('');
                    setItemRevision((value) => value + 1);
                  },
                );
              }}
            >
              <Field label="Action item">
                <input name="name" required maxLength={120} />
              </Field>
              <Field label="Assigned to">
                <Select name="assigneeId" defaultValue="">
                  <option value="">Unassigned</option>
                  {(people.people ?? []).map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Deadline">
                <input name="dueAt" type="datetime-local" />
              </Field>
              <Field label="Details">
                <Textarea name="description" rows={2} maxLength={4000} />
              </Field>
              <Button variant="secondary" disabled={action.busy}>
                Add action item
              </Button>
            </form>
          )}
      </div>
      <ActionNotice action={action} />
    </Card>
  );
}
