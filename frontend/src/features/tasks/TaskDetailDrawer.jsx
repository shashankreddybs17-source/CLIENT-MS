import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Archive,
  Check,
  CheckCircle2,
  Ellipsis,
  ExternalLink,
  FileText,
  ListChecks,
  MessageCircle,
  Paperclip,
  Pencil,
  Send,
  UserRound,
} from 'lucide-react';
import api from '../../api/client.js';
import {
  Button,
  Card,
  EmptyState,
  Field,
  InitialsAvatar,
  Input,
  Modal,
  Notice,
  ProgressBar,
  Select,
  StatusPill,
  Tabs,
  Textarea,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import {
  RecordEditor,
  TaskActivity,
  TaskMoreDetails,
} from '../operations/Records.jsx';
import { humanize } from '../operations/definitions.js';
import {
  ActionNotice,
  apiLink,
  archiveRecord,
  scopeParams,
  scopeOf,
  showDate,
  useAction,
} from '../operations/shared.jsx';
import { PriorityPill } from './PriorityPill.jsx';

const statusTone = {
  todo: 'neutral',
  in_progress: 'info',
  blocked: 'danger',
  done: 'success',
};

function ChecklistCard({ record, user, refresh }) {
  const recordVersion = `${record.id}:${record.updatedAt}`;
  const [checklistState, setChecklistState] = useState(() => ({
    version: recordVersion,
    items: record.checklist ?? [],
  }));
  const items =
    checklistState.version === recordVersion
      ? checklistState.items
      : (record.checklist ?? []);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const editable = can(user, 'tasks', 'edit');
  const done = items.filter((item) => item.done).length;
  const progress = items.length ? Math.round((done / items.length) * 100) : 0;

  async function toggle(item) {
    const id = item.id ?? item._id;
    const prior = items;
    setBusyId(id);
    setError('');
    setChecklistState({
      version: recordVersion,
      items: items.map((entry) =>
        String(entry.id ?? entry._id) === String(id)
          ? { ...entry, done: !entry.done }
          : entry,
      ),
    });
    try {
      await api.patch(`/tasks/${record.id}/checklist/${id}`, {
        done: !item.done,
      });
      refresh();
    } catch (failure) {
      setChecklistState({ version: recordVersion, items: prior });
      setError(
        failure.response?.data?.message ??
          'Checklist update failed. Try again.',
      );
    } finally {
      setBusyId('');
    }
  }

  async function add(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setError('');
    try {
      await api.post(`/tasks/${record.id}/checklist`, { text });
      setDraft('');
      refresh();
    } catch (failure) {
      setError(
        failure.response?.data?.message ?? 'Checklist item could not be added.',
      );
    }
  }

  return (
    <Card
      title={`Checklist (${done}/${items.length})`}
      icon={ListChecks}
      className="grid content-start gap-3"
    >
      {error && <Notice error={error} />}
      <div className="flex items-center gap-3">
        <ProgressBar
          value={progress}
          label={`Checklist ${progress}% complete`}
          tone="warning"
        />
        <span className="w-10 shrink-0 text-right text-xs font-semibold tabular-nums text-text-secondary">
          {progress}%
        </span>
      </div>
      {items.length ? (
        <ul className="m-0 grid list-none gap-1 p-0">
          {items.map((item) => {
            const id = item.id ?? item._id;
            return (
              <li
                key={id}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-page/70"
              >
                <Input
                  aria-label={`Mark ${item.text} ${item.done ? 'incomplete' : 'complete'}`}
                  type="checkbox"
                  checked={item.done}
                  disabled={!editable || busyId === id}
                  onChange={() => void toggle(item)}
                />
                <span
                  className={`min-w-0 flex-1 text-sm ${item.done ? 'text-muted line-through' : 'text-text-primary'}`}
                >
                  {item.text}
                  {item.required && (
                    <span className="ml-1 text-[10px] text-warning-ink">
                      Required
                    </span>
                  )}
                </span>
                {item.done && (
                  <CheckCircle2
                    size={15}
                    className="text-success"
                    aria-hidden="true"
                  />
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState compact icon={ListChecks}>
          No checklist items yet.
        </EmptyState>
      )}
      {editable && (
        <form
          className="flex items-end gap-2 border-t border-border pt-3"
          onSubmit={add}
        >
          <Field label="Add checklist item">
            <Input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              maxLength={300}
            />
          </Field>
          <Button
            type="submit"
            variant="secondary"
            disabled={!draft.trim()}
            icon={Check}
          >
            Add item
          </Button>
        </form>
      )}
    </Card>
  );
}

function AttachmentRow({ item, user }) {
  const fileId = item.fileId;
  const versions = useResource(
    fileId && can(user, 'files', 'view') ? `/files/${fileId}/versions` : null,
  );
  const version = versions.data?.[0];
  if (!can(user, 'files', 'view'))
    return (
      <li className="rounded-lg border border-border px-3 py-2 text-sm text-text-secondary">
        Attachment access is restricted by your role.
      </li>
    );
  return (
    <li className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
        <FileText size={16} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block truncate text-sm">
          {version?.fileName ?? item.caption ?? 'Task attachment'}
        </strong>
        <small className="block text-xs text-muted">
          {versions.pending
            ? 'Loading file…'
            : version
              ? `${Math.ceil(version.size / 1024)} KB · v${version.number}`
              : item.type === 'screenshot'
                ? 'Screenshot'
                : 'File'}
        </small>
      </span>
      {version?.previewType && (
        <a
          className="text-xs font-medium text-primary hover:underline"
          href={apiLink(`/files/${fileId}/versions/${version.id}/preview`)}
          target="_blank"
          rel="noreferrer"
        >
          Preview
        </a>
      )}
      {version && (
        <a
          className="text-xs font-medium text-primary hover:underline"
          href={apiLink(`/files/${fileId}/versions/${version.id}/download`)}
        >
          Download
        </a>
      )}
      {versions.error && (
        <span className="text-xs text-danger" role="status">
          Unavailable
        </span>
      )}
    </li>
  );
}

function AttachmentsCard({ record, user, onEdit }) {
  const items = (record.evidenceItems ?? []).filter((item) => item.fileId);
  return (
    <Card
      title={`Attachments (${items.length})`}
      icon={Paperclip}
      action={
        can(user, 'tasks', 'edit') ? (
          <Button
            variant="ghost"
            className="min-h-8 px-2 text-xs"
            onClick={onEdit}
            type="button"
          >
            Manage
          </Button>
        ) : null
      }
    >
      {items.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {items.map((item, index) => (
            <AttachmentRow key={item.fileId + index} item={item} user={user} />
          ))}
        </ul>
      ) : (
        <EmptyState compact icon={Paperclip}>
          No attachments on this task.
        </EmptyState>
      )}
    </Card>
  );
}

function DependenciesCard({ record }) {
  const tasks = useResource(`/tasks?${scopeParams(record)}`);
  const byId = new Map((tasks.data ?? []).map((task) => [task.id, task]));
  const dependencies = (record.dependencies ?? [])
    .map((id) => byId.get(String(id)))
    .filter(Boolean);
  return (
    <Card
      title={`Dependencies (${record.dependencies?.length ?? 0})`}
      icon={Activity}
    >
      {tasks.error && <Notice error={tasks.error} />}
      {tasks.pending && (
        <div role="status" className="text-sm text-muted">
          Loading dependencies…
        </div>
      )}
      {!tasks.pending && dependencies.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {dependencies.map((task) => (
            <li
              key={task.id}
              className="flex items-center gap-2 rounded-lg border border-border px-3 py-2"
            >
              <span className="min-w-0 flex-1">
                <strong className="block truncate text-sm">
                  {task.code ?? task.name}
                </strong>
                <small className="block truncate text-xs text-text-secondary">
                  {task.name}
                </small>
              </span>
              <StatusPill
                status={task.status}
                tone={task.status === 'done' ? 'success' : 'warning'}
              >
                {task.status === 'done' ? 'Done' : 'Blocked'}
              </StatusPill>
            </li>
          ))}
        </ul>
      ) : (
        !tasks.pending && (
          <EmptyState compact icon={Activity}>
            No task dependencies.
          </EmptyState>
        )
      )}
    </Card>
  );
}

function CommentsPanel({ record, user, refresh, onCount }) {
  const [revision, setRevision] = useState(0);
  const [body, setBody] = useState('');
  const action = useAction(() => {
    setRevision((value) => value + 1);
    refresh();
  });
  const comments = useResource(`/tasks/${record.id}/comments`, revision);
  useEffect(
    () => onCount?.(comments.data?.length ?? 0),
    [comments.data, onCount],
  );
  async function submit(event) {
    event.preventDefault();
    const text = body.trim();
    if (!text) return;
    await action.run(
      () => api.post(`/tasks/${record.id}/comments`, { body: text }),
      'Comment added.',
      () => setBody(''),
    );
  }
  return (
    <Card title="Comments" icon={MessageCircle}>
      <p className="-mt-1 text-xs text-text-secondary">
        Internal to staff authorized for this task.
      </p>
      <Notice error={comments.error} />
      {comments.pending && (
        <div role="status" className="grid gap-2">
          <div className="h-12 animate-pulse rounded-lg bg-page" />
          <div className="h-12 animate-pulse rounded-lg bg-page" />
        </div>
      )}
      {comments.data?.length ? (
        <ol className="m-0 grid list-none gap-3 p-0">
          {[...comments.data].reverse().map((comment) => (
            <li
              key={comment.id}
              className="flex gap-2.5 rounded-xl border border-border bg-page/50 p-3"
            >
              <InitialsAvatar name={comment.authorName} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <strong>{comment.authorName}</strong>
                  <time className="text-muted" dateTime={comment.createdAt}>
                    {new Date(comment.createdAt).toLocaleString()}
                  </time>
                </div>
                <p className="mb-0 mt-1 whitespace-pre-wrap break-words text-sm">
                  {comment.body}
                </p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        !comments.pending && (
          <EmptyState compact icon={MessageCircle}>
            No comments yet.
          </EmptyState>
        )
      )}
      {can(user, 'tasks', 'comment') && (
        <form
          className="mt-3 grid gap-2 border-t border-border pt-3"
          onSubmit={submit}
        >
          <Field label="Add an internal comment">
            <Textarea
              rows={2}
              maxLength={4000}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              required
            />
          </Field>
          <div className="flex justify-end">
            <Button icon={Send} disabled={action.busy || !body.trim()}>
              Add comment
            </Button>
          </div>
        </form>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

export function TaskDetailDrawer({
  record,
  user,
  refresh,
  close,
  extras: Extras,
}) {
  const [editing, setEditing] = useState(false);
  const [editingDirty, setEditingDirty] = useState(false);
  const [reassigning, setReassigning] = useState(false);
  const [reassignDirty, setReassignDirty] = useState(false);
  const [assigneeId, setAssigneeId] = useState(record.assigneeId ?? '');
  const [section, setSection] = useState('comments');
  const [commentCount, setCommentCount] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const canEdit = can(user, 'tasks', 'edit');
  const actions = useAction(refresh);
  const assignmentPath = `/scope-options?module=tasks&clientId=${encodeURIComponent(record.clientId)}${record.projectId ? `&projectId=${encodeURIComponent(record.projectId)}` : ''}`;
  const assignment = useResource(assignmentPath);
  const scopedTasks = useResource(`/tasks?${scopeParams(record)}`);
  const scope = (assignment.data?.scopes ?? []).find(
    (item) =>
      String(item.clientId) === String(record.clientId) &&
      String(item.projectId ?? '') === String(record.projectId ?? ''),
  );
  async function closeEdit() {
    if (editingDirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard task changes?',
        message: 'Your unsaved task changes will be lost.',
        confirmLabel: 'Discard changes',
        danger: true,
      });
      if (!confirmed) return;
    }
    setEditingDirty(false);
    setEditing(false);
  }
  async function closeReassignment() {
    if (reassignDirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard reassignment?',
        message: 'The assignee change has not been saved.',
        confirmLabel: 'Discard change',
        danger: true,
      });
      if (!confirmed) return;
    }
    setReassignDirty(false);
    setAssigneeId(record.assigneeId ?? '');
    setReassigning(false);
  }
  const linkedService = (assignment.data?.services ?? []).find(
    (item) => String(item.id) === String(record.serviceId),
  );
  const linkedTasks = new Map(
    (scopedTasks.data ?? []).map((task) => [String(task.id), task]),
  );
  const openDependency = (record.dependencies ?? [])
    .map((id) => linkedTasks.get(String(id)))
    .find((task) => !task || task.status !== 'done');
  const canComplete =
    record.status !== 'done' && !openDependency && !scopedTasks.pending;
  const completionReason =
    record.status === 'done'
      ? 'This task is already complete.'
      : scopedTasks.pending
        ? 'Checking task dependencies…'
        : openDependency
          ? `Complete “${openDependency.name ?? 'the dependency'}” first.`
          : '';
  const assignee = (assignment.data?.people ?? []).find(
    (person) => person.id === record.assigneeId,
  );
  const clientLabel =
    scope?.label?.replace(/^Project · /, '').split(' / ')[0] ??
    'Assigned client';
  const projectLabel = record.projectId
    ? (scope?.label?.split(' / ').slice(1).join(' / ') ?? 'Linked project')
    : '';
  const tabItems = useMemo(
    () => [
      { value: 'comments', label: 'Comments', count: commentCount },
      { value: 'activity', label: 'Activity' },
    ],
    [commentCount],
  );

  function complete() {
    void actions.run(
      () => api.patch(`/tasks/${record.id}`, { status: 'done' }),
      'Task marked complete.',
    );
  }

  function reassign(event) {
    event.preventDefault();
    void actions.run(
      () =>
        api.patch(`/tasks/${record.id}`, { assigneeId: assigneeId || null }),
      'Task reassigned.',
      () => {
        setReassignDirty(false);
        setReassigning(false);
      },
    );
  }

  return (
    <div className="grid gap-4">
      <header className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted">
            Task · {record.code}
          </span>
          <StatusPill status={record.status} tone={statusTone[record.status]}>
            {humanize(record.status)}
          </StatusPill>
        </div>
        <h2 className="m-0 font-display text-xl font-semibold tracking-tight">
          {record.name}
        </h2>
        {record.description && (
          <p className="m-0 whitespace-pre-wrap text-sm leading-6 text-text-secondary">
            {record.description}
          </p>
        )}
      </header>
      <div className="flex flex-wrap gap-2 border-b border-border pb-4">
        {canEdit && (
          <Button icon={Pencil} onClick={() => setEditing(true)} type="button">
            Edit task
          </Button>
        )}
        {canEdit && (
          <Button
            icon={CheckCircle2}
            variant="secondary"
            disabled={!canComplete || actions.busy}
            onClick={complete}
            type="button"
          >
            Mark complete
          </Button>
        )}
        {canEdit && (
          <Button
            icon={UserRound}
            variant="ghost"
            onClick={() => setReassigning(true)}
            type="button"
          >
            Reassign
          </Button>
        )}
        {can(user, 'tasks', 'comment') && (
          <Button
            icon={MessageCircle}
            variant="ghost"
            onClick={() => setSection('comments')}
            type="button"
          >
            Add comment
          </Button>
        )}
        <Button
          icon={Ellipsis}
          variant="ghost"
          onClick={() => setMoreOpen((value) => !value)}
          type="button"
        >
          {moreOpen ? 'Less details' : 'More details'}
        </Button>
      </div>
      {completionReason && record.status !== 'done' && (
        <p className="-mt-3 m-0 text-xs text-warning-ink">{completionReason}</p>
      )}
      <Notice error={actions.error} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Card
          title="Client and delivery"
          icon={FileText}
          className="grid content-start gap-2"
        >
          <a
            className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
            href={`/clients?record=${record.clientId}`}
          >
            {clientLabel}
            <ExternalLink size={13} aria-hidden="true" />
          </a>
          {record.projectId && (
            <a
              className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
              href={`/projects?record=${record.projectId}`}
            >
              {projectLabel}
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          )}
          {record.serviceId && (
            <a
              className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
              href={`/services?record=${record.serviceId}`}
            >
              {linkedService?.name ?? 'Linked service'}
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          )}
          <dl className="m-0 grid gap-2 border-t border-border pt-2 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-text-secondary">Started</dt>
              <dd className="m-0">{showDate(record.startsAt)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-text-secondary">Due date</dt>
              <dd
                className={`m-0 ${record.overdue ? 'font-semibold text-danger' : ''}`}
              >
                {showDate(record.dueAt)}
              </dd>
            </div>
          </dl>
        </Card>
        <Card
          title="Assignment"
          icon={UserRound}
          className="grid content-start gap-2"
        >
          <div className="flex items-center gap-2">
            <InitialsAvatar name={assignee?.name ?? 'Unassigned'} />
            <span>
              <strong className="block text-sm">
                {assignee?.name ?? 'Unassigned'}
              </strong>
              <small className="text-xs text-text-secondary">Assignee</small>
            </span>
          </div>
          {record.collaborators?.length > 0 && (
            <p className="m-0 text-xs text-text-secondary">
              {record.collaborators.length} collaborator
              {record.collaborators.length === 1 ? '' : 's'}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
            <PriorityPill priority={record.priority} />
            <span className="text-xs text-text-secondary">
              Estimate ·{' '}
              {record.estimateMinutes == null
                ? '—'
                : `${(record.estimateMinutes / 60).toFixed(2)} hours`}
            </span>
          </div>
        </Card>
      </div>
      <ChecklistCard record={record} user={user} refresh={refresh} />
      <div className="grid gap-3 sm:grid-cols-2">
        <DependenciesCard record={record} />
        <AttachmentsCard
          record={record}
          user={user}
          onEdit={() => setEditing(true)}
        />
      </div>
      <Card className="p-3 sm:p-4">
        <Tabs
          label="Task discussion and history"
          tabs={tabItems}
          value={section}
          onChange={setSection}
        />
        <div className="pt-3">
          {section === 'comments' ? (
            <CommentsPanel
              record={record}
              user={user}
              refresh={refresh}
              onCount={setCommentCount}
            />
          ) : (
            <TaskActivity record={record} />
          )}
        </div>
      </Card>
      {moreOpen && (
        <div className="grid gap-3">
          <TaskMoreDetails record={record} user={user} refresh={refresh} />
          {can(user, 'tasks', 'delete') && (
            <Button
              icon={Archive}
              variant="danger"
              type="button"
              onClick={() =>
                archiveRecord(`/tasks/${record.id}`, actions, close)
              }
            >
              Archive task
            </Button>
          )}
        </div>
      )}
      {Extras && <Extras record={record} user={user} refresh={refresh} />}
      <ActionNotice action={actions} />

      <Modal
        title="Edit task"
        subtitle="Update task fields and delivery requirements."
        open={editing}
        onClose={closeEdit}
        width="max-w-4xl"
      >
        {editing && (
          <RecordEditor
            collection="tasks"
            scope={scopeOf(record)}
            record={record}
            user={user}
            refresh={refresh}
            close={closeEdit}
            closeAfterSave={() => {
              setEditingDirty(false);
              setEditing(false);
            }}
            onDirtyChange={setEditingDirty}
          />
        )}
      </Modal>
      <Modal
        title="Reassign task"
        subtitle="Choose an authorized team member in this client or project scope."
        open={reassigning}
        onClose={closeReassignment}
        width="max-w-lg"
        footer={
          <>
            <Button variant="ghost" onClick={closeReassignment} type="button">
              Cancel
            </Button>
            <Button
              form="task-reassign-form"
              disabled={
                actions.busy ||
                assignment.pending ||
                assigneeId === (record.assigneeId ?? '')
              }
            >
              Save assignment
            </Button>
          </>
        }
      >
        <Notice error={assignment.error} />
        {assignment.pending ? (
          <p role="status" className="text-sm text-muted">
            Loading authorized team…
          </p>
        ) : (
          <form
            id="task-reassign-form"
            className="grid gap-3"
            onSubmit={reassign}
          >
            <Field label="Assignee">
              <Select
                value={assigneeId}
                onChange={(event) => {
                  setAssigneeId(event.target.value);
                  setReassignDirty(true);
                }}
              >
                <option value="">Unassigned</option>
                {(assignment.data?.people ?? []).map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            </Field>
            <p className="m-0 text-xs text-text-secondary">
              Only team members assigned to this scope are available.
            </p>
          </form>
        )}
      </Modal>
    </div>
  );
}
