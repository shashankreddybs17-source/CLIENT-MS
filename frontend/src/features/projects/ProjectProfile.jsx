import api from '../../api/client.js';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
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

const sections = [
  'overview',
  'milestones',
  'deliverables',
  'team',
  'documents',
  'tasks',
  'reports',
  'snapshots',
  'activity',
];
const projectStatusTone = (status) =>
  ({
    planned: 'neutral',
    active: 'info',
    on_hold: 'warning',
    completed: 'success',
    cancelled: 'danger',
    archived: 'neutral',
  })[status] ?? 'neutral';

function Overview({ project, user, archived, refresh, afterArchive, health }) {
  const [editing, setEditing] = useState(false);
  const action = useAction(refresh);
  const profile = '/projects/' + project.id;
  const showNotes =
    can(user, 'projects', 'view_internal_notes') &&
    project.internalNotesVisibility === 'internal';
  const progress = project.progress;
  const timeline = useResource('/projects/' + project.id + '/milestones');

  function save(fields) {
    const send = (input) => api.patch(profile, input);
    void action.run(
      () => confirmOpenMilestones(send, fields),
      'Project profile saved.',
      () => setEditing(false),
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
                  onClick={() => setEditing(!editing)}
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
      {can(user, 'projects', 'waiting.edit') && !archived && (
        <WaitingCard project={project} user={user} refresh={refresh} />
      )}
      <Modal
        title="Edit project profile"
        open={editing && !archived}
        onClose={() => setEditing(false)}
        width="max-w-4xl"
      >
        {editing && !archived && (
          <ProjectForm
            key={project.id}
            action={action}
            record={project}
            allowNotes={showNotes}
            save={save}
            cancel={() => setEditing(false)}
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
  const tabs = archived
    ? ['overview', 'activity']
    : sections.filter(
        (value) =>
          value !== 'snapshots' || can(user, 'projects', 'snapshots.view'),
      );
  const requested = params.get('tab');
  const tab = tabs.includes(requested) ? requested : 'overview';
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
          <PageHeading title={project.name} />
          <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <span className="text-xs text-muted">Client</span>
              <p>{project.clientName || '—'}</p>
            </div>
            <div>
              <span className="text-xs text-muted">Health</span>
              <p>
                {health.data ? (
                  <Badge
                    tone={
                      health.data.status === 'red'
                        ? 'danger'
                        : health.data.status === 'amber'
                          ? 'warning'
                          : 'success'
                    }
                  >
                    {humanize(health.data.status)} · {health.data.score}
                  </Badge>
                ) : (
                  '—'
                )}
              </p>
            </div>
            <div>
              <span className="text-xs text-muted">Status</span>
              <p>
                <Badge
                  tone={projectStatusTone(
                    project.archivedAt ? 'archived' : project.status,
                  )}
                >
                  {project.archivedAt ? 'Archived' : humanize(project.status)}
                </Badge>
              </p>
            </div>
            <div>
              <span className="text-xs text-muted">Progress</span>
              <p>{project.progress?.percent ?? 0}%</p>
            </div>
            <div>
              <span className="text-xs text-muted">Due date</span>
              <p>{showDate(project.dueAt)}</p>
            </div>
          </Card>
          <Tabs
            label="Project profile sections"
            tabs={tabs.map((value) => ({ value, label: humanize(value) }))}
            value={tab}
            onChange={(value) =>
              setParams({
                ...(value !== 'overview' && { tab: value }),
                ...(archived && { archived: 'true' }),
              })
            }
          />
          {tab === 'overview' && (
            <Overview
              key={project.id}
              project={project}
              user={user}
              archived={archived}
              refresh={refresh}
              health={health}
              afterArchive={() =>
                setParams({ archived: 'true' }, { replace: true })
              }
            />
          )}
          {['milestones', 'deliverables'].includes(tab) && (
            <ProjectItems
              key={tab}
              tab={tab}
              project={project}
              user={user}
              refreshProject={refresh}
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
          {tab === 'documents' &&
            (can(user, 'documents', 'view') ? (
              <FileWorkspace
                key={project.id}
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
          {tab === 'activity' && (
            <Activity key={project.id} project={project} archived={archived} />
          )}
        </>
      )}
    </>
  );
}
