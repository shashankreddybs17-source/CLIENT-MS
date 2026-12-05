import api from '../../api/client.js';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import {
  AlertTriangle,
  Activity as ActivityIcon,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Ellipsis,
  FileText,
  FolderKanban,
  ListChecks,
  Pencil,
  Plus,
  UsersRound,
} from 'lucide-react';
import {
  EmptyState,
  Notice,
  PageHeading,
  Button,
  Tabs,
  Badge,
  Card,
  Field,
  Input,
  Modal,
  ProgressBar,
  InitialsAvatar,
  StatusPill,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import {
  ActionNotice,
  archiveRecord,
  showDate,
  useAction,
} from '../operations/shared.jsx';
import { AssignmentRoster } from '../team/AssignmentRoster.jsx';
import { Records } from '../operations/Records.jsx';
import { ReportActions, TaskActions } from '../operations/Workflows.jsx';
import {
  confirmOpenMilestones,
  Deadline,
  ProjectForm,
} from './ProjectForm.jsx';
import { ProjectItems } from './ProjectItems.jsx';
import { FileWorkspace } from '../operations/FileWorkspace.jsx';
import { VersionLinks } from '../operations/FileWorkspace.jsx';
import { RiskList } from '../risks/RiskWorkspace.jsx';
import { TaskForm } from '../operations/TaskForm.jsx';

const sections = [
  'overview',
  'milestones',
  'tasks',
  'team',
  'files',
  'activity',
  'risks',
];
const extraSections = ['reports', 'snapshots'];
const projectStatusTone = (status) =>
  ({
    planned: 'neutral',
    active: 'info',
    on_hold: 'warning',
    completed: 'success',
    cancelled: 'danger',
    archived: 'neutral',
  })[status] ?? 'neutral';

function Overview({
  project,
  user,
  archived,
  refresh,
  afterArchive,
  health,
  editing,
  setEditing,
}) {
  const action = useAction(refresh);
  const [editingDirty, setEditingDirty] = useState(false);
  const profile = '/projects/' + project.id;
  const showNotes =
    can(user, 'projects', 'view_internal_notes') &&
    project.internalNotesVisibility === 'internal';
  const progress = project.progress;
  const timeline = useResource('/projects/' + project.id + '/milestones');

  async function closeEditor() {
    if (action.busy) return;
    if (editingDirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard project changes?',
        message: 'Your unsaved project changes will be lost.',
        confirmLabel: 'Discard changes',
        danger: true,
      });
      if (!confirmed) return;
    }
    setEditing(false);
    setEditingDirty(false);
  }

  function save(fields) {
    const send = (input) => api.patch(profile, input);
    void action.run(
      () => confirmOpenMilestones(send, fields),
      'Project profile saved.',
      () => {
        setEditing(false);
        setEditingDirty(false);
      },
    );
  }

  return (
    <>
      <Card className="grid gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2>Project details</h2>
          {!archived && (
            <div className="flex flex-wrap items-center gap-2">
              {can(user, 'projects', 'edit') && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    editing ? void closeEditor() : setEditing(true)
                  }
                >
                  {editing ? 'Close editor' : 'Edit profile'}
                </Button>
              )}
              {can(user, 'projects', 'delete') && (
                <Button
                  type="button"
                  variant="danger"
                  disabled={action.busy}
                  onClick={() => archiveRecord(profile, action, afterArchive)}
                >
                  Archive project
                </Button>
              )}
            </div>
          )}
        </div>
        {!editing && <ActionNotice action={action} />}
        <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
          <div>
            <dt>Client</dt>
            <dd>
              {project.clientName && can(user, 'clients', 'view') ? (
                <Link
                  to={'/clients/' + project.clientId}
                  className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                >
                  {project.clientName}
                </Link>
              ) : (
                project.clientName || '—'
              )}
            </dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <Badge
                tone={projectStatusTone(archived ? 'archived' : project.status)}
              >
                {archived ? 'Archived' : humanize(project.status)}
              </Badge>
            </dd>
          </div>
          <div>
            <dt>Priority</dt>
            <dd>{humanize(project.priority)}</dd>
          </div>
          <div>
            <dt>Start date</dt>
            <dd>{showDate(project.startsAt)}</dd>
          </div>
          <div>
            <dt>Due date</dt>
            <dd>{showDate(project.dueAt)}</dd>
          </div>
        </dl>
        {project.description && (
          <p className="whitespace-pre-wrap break-words">
            {project.description}
          </p>
        )}
      </Card>
      {can(user, 'projects', 'health.view') && (
        <Card className="grid gap-3">
          <h2>Why this status</h2>
          <Notice error={health.error} />
          {health.pending && <Notice>Loading health…</Notice>}
          {health.data && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    health.data.status === 'red'
                      ? 'danger'
                      : health.data.status === 'amber'
                        ? 'warning'
                        : 'success'
                  }
                >
                  {humanize(health.data.status)} · {health.data.score}/100
                </Badge>
              </div>
              {health.data.reasons.length ? (
                <ul className="m-0 grid gap-1 pl-5">
                  {health.data.reasons.map((reason) => (
                    <li key={reason.key}>
                      {reason.label} · −{reason.pointsLost} points
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No health deductions.</p>
              )}
            </>
          )}
        </Card>
      )}
      <ProjectOverviewWidgets
        project={project}
        user={user}
        health={health.data}
      />
      {can(user, 'projects', 'waiting.edit') && !archived && (
        <WaitingCard project={project} user={user} refresh={refresh} />
      )}
      <Modal
        title="Edit project profile"
        open={editing && !archived}
        onClose={closeEditor}
        width="max-w-4xl"
      >
        {editing && !archived && (
          <ProjectForm
            key={project.id}
            action={action}
            record={project}
            allowNotes={showNotes}
            save={save}
            cancel={closeEditor}
            onDirtyChange={setEditingDirty}
          />
        )}
      </Modal>
      <Card className="grid gap-4">
        <h2>Milestone timeline</h2>
        {progress.total > 0 ? (
          <>
            <p>
              {progress.completed +
                ' of ' +
                progress.total +
                ' milestones done (' +
                progress.percent +
                '%)'}
            </p>
            <progress
              aria-label="Milestone progress"
              max="100"
              value={progress.percent}
            />
          </>
        ) : (
          <p className="text-sm text-muted">No milestones yet.</p>
        )}
        {timeline.pending && <Notice>Loading milestone timeline…</Notice>}
        {timeline.error && <Notice error={timeline.error} />}
        {!!timeline.data?.length && (
          <ol className="m-0 grid gap-2 border-l-2 border-primary/30 pl-5">
            {timeline.data.map((milestone) => (
              <li key={milestone.id} className="grid gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong>{milestone.name}</strong>
                  <Badge
                    tone={
                      milestone.status === 'done'
                        ? 'success'
                        : milestone.overdue
                          ? 'danger'
                          : 'neutral'
                    }
                  >
                    {humanize(milestone.status)}
                  </Badge>
                </div>
                <span className="text-sm text-text-secondary">
                  Due {showDate(milestone.dueAt)}
                  {milestone.overdueSplit?.overdueDays > 0
                    ? ` · ${milestone.overdueSplit.ourDelayDays.toFixed(1)} days our delay · ${milestone.overdueSplit.waitingDays.toFixed(1)} days waiting`
                    : ''}
                </span>
              </li>
            ))}
          </ol>
        )}
        <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
          <div>
            <dt>Next milestone</dt>
            <dd>{progress.nextMilestone?.name ?? 'None'}</dd>
            {progress.nextMilestone?.dueAt && (
              <dd>
                <Deadline item={progress.nextMilestone} />
              </dd>
            )}
          </div>
          <div>
            <dt>Nearest deadline</dt>
            <dd>{progress.nearestDeadline?.name ?? 'None'}</dd>
            {progress.nearestDeadline && (
              <dd>
                <Deadline item={progress.nearestDeadline} />
              </dd>
            )}
          </div>
        </dl>
      </Card>
      {showNotes && (
        <Card className="grid gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2>Internal notes</h2>
            <Badge tone="success">Internal only</Badge>
          </div>
          <p className="whitespace-pre-wrap break-words">
            {project.internalNotes || 'No internal notes yet.'}
          </p>
        </Card>
      )}
    </>
  );
}

function ProjectOverviewWidgets({ project, user, health }) {
  const scope = new URLSearchParams({
    clientId: project.clientId,
    projectId: project.id,
  });
  const taskQuery = new URLSearchParams({
    ...Object.fromEntries(scope),
    page: '1',
    pageSize: '25',
  });
  const tasks = useResource('/tasks?' + taskQuery);
  const team = useResource('/projects/' + project.id + '/team');
  const milestones = useResource('/projects/' + project.id + '/milestones');
  const deliverables = useResource('/projects/' + project.id + '/deliverables');
  const files = useResource(
    can(user, 'files', 'view') ? '/files?' + scope : null,
  );
  const activityQuery = new URLSearchParams({ page: '1', pageSize: '5' });
  const activity = useResource(
    '/projects/' + project.id + '/activity?' + activityQuery,
  );
  const risks = useResource(
    can(user, 'risks', 'view')
      ? '/risks?scopeType=project&scopeId=' + project.id
      : null,
  );
  const taskRows =
    tasks.data?.items ?? (Array.isArray(tasks.data) ? tasks.data : []);
  const taskSummary = tasks.data?.summary ?? {};
  const milestoneRows = Array.isArray(milestones.data) ? milestones.data : [];
  const deliverableRows = Array.isArray(deliverables.data)
    ? deliverables.data
    : [];
  const teamRows = team.data?.assigned ?? [];
  const deadlineRows = [
    ...milestoneRows.map((item) => ({ ...item, kind: 'Milestone' })),
    ...deliverableRows.map((item) => ({ ...item, kind: 'Deliverable' })),
  ]
    .filter((item) => item.status !== 'done' && item.dueAt)
    .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))
    .slice(0, 4);
  const recentFiles = (files.data ?? []).slice(0, 4);
  const recentActivity = activity.data?.items ?? [];

  return (
    <div className="grid gap-4 xl:grid-cols-3">
      <Card title="Project summary" icon={FolderKanban} className="h-full">
        <p className="whitespace-pre-wrap text-sm text-text-secondary">
          {project.description || 'No project description has been added.'}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <StatusPill status={project.status} />
          <Badge
            tone={
              project.priority === 'urgent' || project.priority === 'high'
                ? 'warning'
                : 'neutral'
            }
          >
            {humanize(project.priority)} priority
          </Badge>
          {health && (
            <Badge
              tone={
                health.status === 'red'
                  ? 'danger'
                  : health.status === 'amber'
                    ? 'warning'
                    : 'success'
              }
            >
              {humanize(health.status)} health
            </Badge>
          )}
        </div>
        {project.goals?.length > 0 && (
          <div className="mt-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
              Goals
            </p>
            <ul className="m-0 grid gap-1 pl-5 text-sm">
              {project.goals.slice(0, 4).map((goal) => (
                <li key={goal}>{goal}</li>
              ))}
            </ul>
          </div>
        )}
      </Card>
      <Card title="Key metrics" icon={ListChecks} className="h-full">
        {tasks.error && <Notice error={tasks.error} />}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4">
          {[
            ['Total tasks', taskSummary.total],
            ['Completed', taskSummary.done],
            ['In progress', taskSummary.inProgress],
            ['Pending', taskSummary.todo],
          ].map(([label, value]) => (
            <div
              key={label}
              className="rounded-xl border border-border bg-page/70 p-3"
            >
              <p className="m-0 text-xs text-text-secondary">{label}</p>
              <p className="mb-0 mt-1 font-display text-2xl font-semibold tabular-nums">
                {value ?? '—'}
              </p>
            </div>
          ))}
        </div>
      </Card>
      <Card
        title={`Milestones · ${milestoneRows.filter(({ status }) => status === 'done').length}/${milestoneRows.length}`}
        icon={CheckCircle2}
        action={
          <Link
            to="?tab=milestones"
            className="text-sm font-semibold text-primary"
          >
            View all
          </Link>
        }
        className="h-full"
      >
        {milestones.error && <Notice error={milestones.error} />}
        {milestones.pending && (
          <div className="h-20 animate-pulse rounded-xl bg-primary-soft/60" />
        )}
        {milestoneRows.length ? (
          <ol className="m-0 grid gap-3 border-l-2 border-primary/20 pl-5">
            {milestoneRows.slice(0, 5).map((item) => (
              <li key={item.id} className="relative grid gap-1">
                <span
                  className={`absolute -left-[1.55rem] top-1 size-3 rounded-full border-2 border-white ${item.status === 'done' ? 'bg-success' : item.overdue ? 'bg-danger' : 'bg-primary'}`}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{item.name}</span>
                  <StatusPill
                    status={item.status}
                    tone={
                      item.overdue
                        ? 'danger'
                        : item.status === 'done'
                          ? 'success'
                          : 'neutral'
                    }
                  />
                </div>
                <span className="text-xs text-muted">
                  {showDate(item.dueAt)}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          !milestones.pending && (
            <EmptyState>No milestones have been added.</EmptyState>
          )
        )}
      </Card>
      <Card
        title="Recent tasks"
        icon={Clock3}
        action={
          <Link to="?tab=tasks" className="text-sm font-semibold text-primary">
            View all
          </Link>
        }
        className="h-full"
      >
        {tasks.error && <Notice error={tasks.error} />}
        {taskRows.length ? (
          <div className="grid gap-2">
            {taskRows.slice(0, 5).map((task) => (
              <Link
                key={task.id}
                to={`/tasks?record=${task.id}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-border p-2 text-sm no-underline hover:bg-primary-soft/40"
              >
                <span className="truncate font-medium">{task.name}</span>
                <StatusPill status={task.status} />
              </Link>
            ))}
          </div>
        ) : (
          !tasks.pending && <EmptyState>No project tasks yet.</EmptyState>
        )}
      </Card>
      <Card
        title={`Team members · ${teamRows.length}`}
        icon={UsersRound}
        action={
          <Link to="?tab=team" className="text-sm font-semibold text-primary">
            Manage
          </Link>
        }
        className="h-full"
      >
        {team.error && <Notice error={team.error} />}
        {teamRows.length ? (
          <div className="flex flex-wrap items-center gap-3">
            {teamRows.slice(0, 5).map((person) => (
              <div key={person.id} className="grid justify-items-center gap-1">
                <InitialsAvatar name={person.name} size="md" />
                <span className="max-w-20 truncate text-xs">{person.name}</span>
              </div>
            ))}
            {teamRows.length > 5 && (
              <span className="grid size-10 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                +{teamRows.length - 5}
              </span>
            )}
          </div>
        ) : (
          !team.pending && <EmptyState>No team members assigned.</EmptyState>
        )}
      </Card>
      <Card title="Upcoming deadlines" icon={CalendarDays} className="h-full">
        {deadlineRows.length ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {deadlineRows.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border p-2"
              >
                <div className="min-w-0">
                  <p className="m-0 truncate text-sm font-medium">
                    {item.name}
                  </p>
                  <p className="m-0 text-xs text-muted">
                    {item.kind} · {showDate(item.dueAt)}
                  </p>
                </div>
                <Badge tone={item.overdue ? 'danger' : 'neutral'}>
                  {item.overdue
                    ? 'Overdue'
                    : `${Math.max(0, item.daysUntil ?? 0)} days`}
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState>No upcoming deadlines.</EmptyState>
        )}
      </Card>
      {can(user, 'risks', 'view') && (
        <Card
          title="Risks"
          icon={AlertTriangle}
          action={
            <Link
              to="?tab=risks"
              className="text-sm font-semibold text-primary"
            >
              View all
            </Link>
          }
          className="h-full"
        >
          {risks.error && <Notice error={risks.error} />}
          {risks.data?.length ? (
            <ul className="m-0 grid list-none gap-2 p-0">
              {risks.data.slice(0, 3).map((risk) => (
                <li
                  key={risk.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border p-2"
                >
                  <span className="truncate text-sm font-medium">
                    {risk.title}
                  </span>
                  <Badge
                    tone={
                      risk.severity === 'high'
                        ? 'danger'
                        : risk.severity === 'medium'
                          ? 'warning'
                          : 'info'
                    }
                  >
                    {humanize(risk.severity)}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            !risks.pending && <EmptyState>No open project risks.</EmptyState>
          )}
        </Card>
      )}
      {can(user, 'files', 'view') && (
        <Card title="Recent files" icon={FileText} className="h-full">
          {files.error && <Notice error={files.error} />}
          {recentFiles.length ? (
            <ul className="m-0 grid list-none gap-2 p-0">
              {recentFiles.map((file) => (
                <li
                  key={file.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2"
                >
                  <div className="min-w-0">
                    <p className="m-0 truncate text-sm font-medium">
                      {file.name}
                    </p>
                    <p className="m-0 text-xs text-muted">
                      Version {file.lastVersion} · {showDate(file.updatedAt)}
                    </p>
                  </div>
                  <VersionLinks module="files" fileId={file.id} compact />
                </li>
              ))}
            </ul>
          ) : (
            !files.pending && (
              <EmptyState>No project files have been uploaded.</EmptyState>
            )
          )}
        </Card>
      )}
      <Card
        title="Recent activity"
        icon={ActivityIcon}
        action={
          <Link
            to="?tab=activity"
            className="text-sm font-semibold text-primary"
          >
            View all
          </Link>
        }
        className="h-full"
      >
        {activity.error && <Notice error={activity.error} />}
        {recentActivity.length ? (
          <ol className="m-0 grid list-none gap-3 border-l-2 border-primary/20 pl-4">
            {recentActivity.slice(0, 5).map((entry) => (
              <li key={entry.id}>
                <p className="m-0 text-sm font-medium">
                  {humanize(entry.action.replaceAll('_', ' '))}
                  {entry.subject ? ` · ${entry.subject}` : ''}
                </p>
                <p className="m-0 text-xs text-muted">
                  {entry.actor ? `${entry.actor} · ` : ''}
                  {showDate(entry.createdAt)}
                </p>
              </li>
            ))}
          </ol>
        ) : (
          !activity.pending && (
            <EmptyState>No activity recorded yet.</EmptyState>
          )
        )}
      </Card>
    </div>
  );
}

function WaitingCard({ project, user, refresh }) {
  const [editing, setEditing] = useState(false);
  const action = useAction(refresh);
  const waiting = project.waitingOnClient?.active;
  return (
    <Card className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2>Waiting on client</h2>
          <p>{project.waitingDays?.toFixed(1) ?? '0.0'} total days</p>
        </div>
        {waiting && <Badge tone="warning">Waiting</Badge>}
      </div>
      {waiting && (
        <p>
          {project.waitingOnClient.whatNeeded} · asked by{' '}
          {project.waitingOnClient.askedByName || 'staff'} on{' '}
          {showDate(project.waitingOnClient.askedAt)}
        </p>
      )}
      {!waiting && !editing && (
        <Button
          variant="secondary"
          type="button"
          onClick={() => setEditing(true)}
        >
          Mark waiting on client
        </Button>
      )}
      {editing && (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);
            void action.run(
              () =>
                api.post('/projects/' + project.id + '/waiting', {
                  waiting: true,
                  whatNeeded: data.get('whatNeeded'),
                  createRequest: data.has('createRequest'),
                }),
              'Waiting state recorded.',
              () => setEditing(false),
            );
          }}
        >
          <Field label="What is needed">
            <Input name="whatNeeded" required maxLength={2000} />
          </Field>
          {can(user, 'requests', 'create') && (
            <label className="flex items-center gap-2 text-sm">
              <Input type="checkbox" name="createRequest" />
              Create a linked support request
            </label>
          )}
          <div className="flex gap-2">
            <Button disabled={action.busy}>Save waiting state</Button>
            <Button
              type="button"
              variant="quiet"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
      {waiting && (
        <Button
          variant="secondary"
          type="button"
          disabled={action.busy}
          onClick={() =>
            void action.run(
              () =>
                api.post('/projects/' + project.id + '/waiting', {
                  waiting: false,
                }),
              'Waiting state cleared.',
            )
          }
        >
          Clear waiting state
        </Button>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

function Snapshots({ project, user }) {
  const [revision, setRevision] = useState(0);
  const resource = useResource(
    '/projects/' + project.id + '/snapshots',
    revision,
  );
  const action = useAction(() => setRevision((value) => value + 1));
  return (
    <Card className="grid gap-4">
      <h2>Weekly status snapshots</h2>
      <Notice error={resource.error} />
      {resource.pending && <Notice>Loading snapshots…</Notice>}
      {resource.data?.length === 0 && (
        <EmptyState>No weekly snapshots have been generated.</EmptyState>
      )}
      {resource.data?.map((snapshot) => (
        <article
          key={snapshot.id}
          className="grid gap-2 rounded-xl border border-border p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>Week of {showDate(snapshot.weekStart)}</h3>
            <Badge tone={snapshot.shared ? 'success' : 'neutral'}>
              {snapshot.shared ? 'Published' : 'Internal draft'}
            </Badge>
          </div>
          <p>
            {snapshot.progressPercent}% progress ·{' '}
            {snapshot.milestonesCompleted} milestones complete ·{' '}
            {snapshot.waitingDays.toFixed(1)} waiting days ·{' '}
            {snapshot.openApprovals} open approvals
          </p>
          <p>
            {snapshot.overdueItems.length} overdue items ·{' '}
            {snapshot.deliveryFigures
              ? Object.values(snapshot.deliveryFigures).reduce(
                  (total, count) => total + count,
                  0,
                )
              : 0}{' '}
            delivered units
          </p>
          {snapshot.milestonesUpcoming.length > 0 && (
            <p>
              Upcoming:{' '}
              {snapshot.milestonesUpcoming.map((item) => item.name).join(', ')}
            </p>
          )}
          {snapshot.shared ? (
            <p className="whitespace-pre-wrap">{snapshot.note || 'No note.'}</p>
          ) : (
            <form
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const note = new FormData(event.currentTarget).get('note');
                void action.run(
                  () =>
                    api.patch(
                      '/projects/' +
                        project.id +
                        '/snapshots/' +
                        snapshot.weekKey,
                      { note },
                    ),
                  'Snapshot note saved.',
                );
              }}
            >
              <Field label="Staff note">
                <Input
                  name="note"
                  maxLength={4000}
                  defaultValue={snapshot.note}
                />
              </Field>
              <div className="flex gap-2">
                {can(user, 'projects', 'snapshots.publish') && (
                  <>
                    <Button variant="secondary" disabled={action.busy}>
                      Save note
                    </Button>
                    <Button
                      type="button"
                      disabled={action.busy}
                      onClick={() =>
                        void action.run(
                          () =>
                            api.post(
                              '/projects/' +
                                project.id +
                                '/snapshots/' +
                                snapshot.weekKey +
                                '/publish',
                            ),
                          'Snapshot published.',
                        )
                      }
                    >
                      Publish snapshot
                    </Button>
                  </>
                )}
              </div>
            </form>
          )}
        </article>
      ))}
      <ActionNotice action={action} />
    </Card>
  );
}

const labels = {
  create: 'Project created',
  edit: 'Project profile updated',
  status_change: 'Project status changed',
  archive: 'Project archived',
  milestone_added: 'Milestone added',
  milestone_changed: 'Milestone changed',
  milestone_completed: 'Milestone completed',
  milestone_archived: 'Milestone archived',
  milestones_reordered: 'Milestones reordered',
  deliverable_added: 'Deliverable added',
  deliverable_changed: 'Deliverable changed',
  deliverable_archived: 'Deliverable archived',
  assignment_create: 'Staff member assigned',
  assignment_delete: 'Staff member removed',
  waiting_on_client_started: 'Waiting on client started',
  waiting_on_client_cleared: 'Waiting on client cleared',
  milestone_waiting_started: 'Milestone waiting on client',
  milestone_waiting_cleared: 'Milestone waiting cleared',
  task_waiting_started: 'Task waiting on client',
  task_waiting_cleared: 'Task waiting cleared',
  template_applied: 'Project template applied',
  snapshot_note_changed: 'Snapshot note changed',
  snapshot_published: 'Snapshot published',
};

function Activity({ project, archived }) {
  const [page, setPage] = useState(1);
  const query = new URLSearchParams({
    page,
    ...(archived && { archived: 'true' }),
  });
  const resource = useResource(
    '/projects/' + project.id + '/activity?' + query,
  );
  const { items, total, pageSize } = resource.data ?? {};
  return (
    <Card className="grid gap-4">
      <h2>Activity history</h2>
      <Notice error={resource.error} />
      {resource.pending && <Notice>Loading activity…</Notice>}
      {items?.length === 0 && (
        <EmptyState>No activity has been recorded.</EmptyState>
      )}
      {!!items?.length && (
        <ol
          className="m-0 list-none p-0 [&>li]:border-l-2 [&>li]:border-primary/30 [&>li]:bg-page/70 [&>li]:px-3 [&>li]:py-2.5 [&>li+li]:mt-2 [&_p]:mt-2 [&_small]:mt-1 [&_small]:block"
          aria-label="Project activity, newest first"
        >
          {items.map((item) => (
            <li key={item.id}>
              <strong>{labels[item.action] ?? humanize(item.action)}</strong>
              {item.subject && <p>{item.subject}</p>}
              {item.from && item.to && (
                <p>
                  {humanize(item.from)} → {humanize(item.to)}
                </p>
              )}
              <small>
                {item.actor ? item.actor + ' · ' : ''}
                <time dateTime={item.createdAt}>
                  {showDate(item.createdAt)}
                </time>
              </small>
            </li>
          ))}
        </ol>
      )}
      {resource.data && (page > 1 || total > pageSize) && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            type="button"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            Newer
          </Button>
          <Button
            variant="secondary"
            type="button"
            disabled={page * pageSize >= total}
            onClick={() => setPage(page + 1)}
          >
            Older
          </Button>
        </div>
      )}
    </Card>
  );
}

export function ProjectProfile({ user }) {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [creatingTask, setCreatingTask] = useState(false);
  const filterArchived = params.get('archived') === 'true';
  const resource = useResource(
    '/projects/' +
      encodeURIComponent(id) +
      (filterArchived ? '?archived=true' : ''),
    revision,
  );
  const project = resource.data;
  const archived = Boolean(project?.archivedAt);
  const health = useResource(
    project && !archived && can(user, 'projects', 'health.view')
      ? '/projects/' + project.id + '/health'
      : null,
    revision,
  );
  const requested = params.get('tab');
  const extras = archived
    ? []
    : extraSections.filter((value) =>
        value === 'reports'
          ? can(user, 'reports', 'view')
          : can(user, 'projects', 'snapshots.view'),
      );
  const tabs = archived
    ? ['overview', 'activity']
    : sections.filter(
        (value) => value !== 'risks' || can(user, 'risks', 'view'),
      );
  const legacyFileTab = ['deliverables', 'documents'].includes(requested)
    ? requested
    : null;
  const tab = tabs.includes(requested)
    ? requested
    : extras.includes(requested)
      ? requested
      : legacyFileTab
        ? 'files'
        : 'overview';
  const fileTab = params.get('fileTab') ?? legacyFileTab ?? 'deliverables';
  const newMilestone = params.get('new') === 'milestone';
  const refresh = () => setRevision((value) => value + 1);

  return (
    <>
      <Link
        className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
        to={filterArchived ? '/projects?status=archived' : '/projects'}
      >
        Back to Project Management
      </Link>
      <Notice error={resource.error} />
      {resource.pending && <Notice>Loading project…</Notice>}
      {project && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              aria-label="Back to projects"
              className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-white text-primary no-underline shadow-sm hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
              to={filterArchived ? '/projects?status=archived' : '/projects'}
            >
              <ArrowLeft size={18} />
            </Link>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <FolderKanban className="text-primary" size={19} />
                <h1 className="m-0 truncate font-display text-2xl font-semibold">
                  {project.name}
                </h1>
                <StatusPill
                  status={project.archivedAt ? 'archived' : project.status}
                  tone={projectStatusTone(
                    project.archivedAt ? 'archived' : project.status,
                  )}
                />
              </div>
              <p className="m-0 mt-1 truncate text-sm text-text-secondary">
                {project.description || project.code || 'Project workspace'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!archived && can(user, 'projects', 'edit') && (
                <Button
                  type="button"
                  variant="secondary"
                  icon={Pencil}
                  onClick={() => {
                    setParams({ tab: 'overview' });
                    setEditing(true);
                  }}
                >
                  Edit project
                </Button>
              )}
              {!archived && can(user, 'projects', 'edit') && (
                <Button
                  type="button"
                  variant="secondary"
                  icon={Plus}
                  onClick={() =>
                    setParams({ tab: 'milestones', new: 'milestone' })
                  }
                >
                  Add milestone
                </Button>
              )}
              {!archived && can(user, 'tasks', 'create') && (
                <Button
                  type="button"
                  variant="primary"
                  icon={Plus}
                  onClick={() => setCreatingTask(true)}
                >
                  Create task
                </Button>
              )}
            </div>
          </div>
          <Card className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1fr_1.4fr]">
            <div className="min-w-0">
              <span className="text-xs text-muted">Client</span>
              <p className="m-0 mt-1 truncate font-medium">
                {project.clientName && can(user, 'clients', 'view') ? (
                  <Link
                    to={'/clients/' + project.clientId}
                    className="font-semibold text-primary"
                  >
                    {project.clientName}
                  </Link>
                ) : (
                  project.clientName || '—'
                )}
              </p>
            </div>
            <div className="min-w-0">
              <span className="text-xs text-muted">Project manager</span>
              <p className="m-0 mt-1 flex items-center gap-2 font-medium">
                {project.managerName ? (
                  <>
                    <InitialsAvatar name={project.managerName} size="xs" />
                    {project.managerName}
                  </>
                ) : (
                  'Unassigned'
                )}
              </p>
            </div>
            <div>
              <span className="text-xs text-muted">Duration</span>
              <p className="m-0 mt-1 font-medium">
                {showDate(project.startsAt)} – {showDate(project.dueAt)}
              </p>
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted">Milestone progress</span>
                <span className="text-sm font-semibold tabular-nums">
                  {project.progress?.percent ?? 0}%
                </span>
              </div>
              <ProgressBar
                value={project.progress?.percent ?? 0}
                label="Project milestone progress"
              />
            </div>
          </Card>
          <Tabs
            label="Project profile sections"
            tabs={[
              ...tabs.map((value) => ({ value, label: humanize(value) })),
              ...(extras.length ? [{ value: 'more', label: 'More' }] : []),
            ]}
            value={extras.includes(tab) ? 'more' : tab}
            onChange={(value) => {
              if (value === 'more') {
                setMoreOpen((open) => !open);
                return;
              }
              setMoreOpen(false);
              setParams({
                ...(value !== 'overview' && { tab: value }),
                ...(archived && { archived: 'true' }),
              });
            }}
          />
          {extras.length > 0 && (moreOpen || extras.includes(tab)) && (
            <div
              className="flex flex-wrap gap-2 rounded-xl border border-border bg-white p-2"
              aria-label="More project sections"
            >
              {extras.map((value) => (
                <Button
                  key={value}
                  type="button"
                  variant={tab === value ? 'primary' : 'ghost'}
                  onClick={() => {
                    setParams({ tab: value });
                    setMoreOpen(false);
                  }}
                >
                  {humanize(value)}
                </Button>
              ))}
            </div>
          )}
          {tab === 'overview' && (
            <Overview
              key={project.id}
              project={project}
              user={user}
              archived={archived}
              refresh={refresh}
              health={health}
              editing={editing}
              setEditing={setEditing}
              afterArchive={() =>
                setParams({ archived: 'true' }, { replace: true })
              }
            />
          )}
          {tab === 'milestones' && (
            <ProjectItems
              key="milestones"
              tab="milestones"
              project={project}
              user={user}
              refreshProject={refresh}
              initialCreate={newMilestone}
            />
          )}
          {tab === 'team' && (
            <AssignmentRoster
              key={project.id}
              path={'/projects/' + project.id + '/team'}
              scope="project"
              editable={can(user, 'projects', 'edit')}
              availabilityMessage="No additional client-assigned staff are available."
            />
          )}
          {tab === 'files' && (
            <div className="grid gap-4">
              <Tabs
                label="Project files"
                tabs={[
                  { value: 'files', label: 'Files' },
                  { value: 'deliverables', label: 'Deliverables' },
                  { value: 'documents', label: 'Documents' },
                ]}
                value={fileTab}
                onChange={(value) =>
                  setParams({ tab: 'files', fileTab: value })
                }
              />
              {fileTab === 'deliverables' && (
                <ProjectItems
                  key="deliverables"
                  tab="deliverables"
                  project={project}
                  user={user}
                  refreshProject={refresh}
                />
              )}
              {fileTab === 'files' &&
                (can(user, 'files', 'view') ? (
                  <FileWorkspace
                    key="files"
                    user={user}
                    module="files"
                    fixedClientId={project.clientId}
                    fixedProjectId={project.id}
                    embedded
                  />
                ) : (
                  <EmptyState>
                    Your role does not have access to project files.
                  </EmptyState>
                ))}
              {fileTab === 'documents' &&
                (can(user, 'documents', 'view') ? (
                  <FileWorkspace
                    key="documents"
                    user={user}
                    module="documents"
                    fixedClientId={project.clientId}
                    fixedProjectId={project.id}
                    embedded
                  />
                ) : (
                  <EmptyState>
                    Your role does not have access to project documents.
                  </EmptyState>
                ))}
            </div>
          )}
          {tab === 'tasks' && (
            <Records
              collection="tasks"
              user={user}
              fixedScope={{ clientId: project.clientId, projectId: project.id }}
              embedded
              extras={TaskActions}
              onChange={refresh}
            />
          )}
          {tab === 'reports' && (
            <Records
              collection="reports"
              user={user}
              fixedScope={{ clientId: project.clientId, projectId: project.id }}
              embedded
              extras={ReportActions}
              onChange={refresh}
            />
          )}
          {tab === 'snapshots' && can(user, 'projects', 'snapshots.view') && (
            <Snapshots key={project.id} project={project} user={user} />
          )}
          {tab === 'risks' && can(user, 'risks', 'view') && (
            <RiskList
              key={project.id}
              project={project}
              user={user}
              health={health.data}
            />
          )}
          {tab === 'activity' && (
            <Activity key={project.id} project={project} archived={archived} />
          )}
          {creatingTask && !archived && (
            <TaskForm
              project={project}
              user={user}
              onClose={() => setCreatingTask(false)}
              onCreated={() => {
                setCreatingTask(false);
                refresh();
                setParams({ tab: 'tasks' });
              }}
            />
          )}
        </>
      )}
    </>
  );
}
