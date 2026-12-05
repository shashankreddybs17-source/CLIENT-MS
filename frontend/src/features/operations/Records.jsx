import api from '../../api/client.js';
import { useSearchParams } from 'react-router-dom';
import { useRef, useState } from 'react';
import {
  CircleDashed,
  ClipboardList,
  Clock3,
  TriangleAlert,
} from 'lucide-react';
import {
  EmptyState,
  Notice,
  PageHeading,
  Button,
  Table,
  Card,
  Field,
  Input,
  Select,
  Badge,
  Textarea,
  Modal,
  SideDrawer,
  FilterToolbar,
  SearchInput,
  FilterSelect,
  TableDensityToggle,
  Pagination,
  StatCard,
  focusFirstInvalidField,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import WorkTrendChart from './WorkTrendChart.jsx';
import { can } from '../auth/access.js';
import { humanize, labels, modules } from './definitions.js';
import {
  ActionNotice,
  archiveRecord,
  FormFields,
  formValues,
  LoadState,
  ScopeSelect,
  scopeKey,
  scopeOf,
  scopeParams,
  showDate,
  apiLink,
  showValue,
  useAction,
  useLookups,
} from './shared.jsx';

const columnLabels = {
  dueAt: 'Deadline',
  overdue: 'Overdue',
  performedAt: 'Performed at',
  beginsAt: 'Begins at',
  startsAt: 'Starts at',
  endsAt: 'Ends at',
  gmbReview: 'GMB review',
  clientRequired: 'Client approval',
  published: 'Published',
  shared: 'Visibility',
};
const categoryKeys = new Set([
  'approval',
  'category',
  'frequency',
  'gmbReview',
  'kind',
  'period',
  'priority',
  'stage',
  'status',
]);

function display(value, key, lookups, source) {
  return value && categoryKeys.has(key)
    ? humanize(value)
    : showValue(value, key, lookups, source);
}

export function RecordEditor({
  collection,
  scope,
  record,
  user,
  refresh,
  close,
  onCreated,
  onSaved,
  initialValues = {},
  compactWork = false,
  closeAfterSave = close,
  onDirtyChange,
}) {
  const preset = modules[collection];
  const module = preset.module ?? collection;
  const editing = Boolean(record);
  const [selectedCategory, setSelectedCategory] = useState(
    () => record?.category ?? initialValues.category ?? 'seo',
  );
  const categoryResource = useResource(
    collection === 'work' ? '/work-tracker/categories' : null,
  );
  const fields = preset.fields
    .filter(
      ({ name }) =>
        (editing || name !== 'parentId') &&
        !(initialValues.parentId && name === 'recurrence'),
    )
    .map((descriptor) =>
      collection === 'work' && descriptor.name === 'category'
        ? {
            ...descriptor,
            options:
              categoryResource.data?.map(({ key, label }) => ({
                id: key,
                name: label,
              })) ?? descriptor.options,
          }
        : collection === 'work' && descriptor.name === 'subCategory'
          ? {
              ...descriptor,
              type: 'select',
              options:
                categoryResource.data?.find(
                  ({ key }) => key === selectedCategory,
                )?.subcategories ?? [],
            }
          : descriptor,
    )
    .map((descriptor) => {
      if (collection !== 'work') return descriptor;
      if (descriptor.name === 'name')
        return {
          ...descriptor,
          label: 'Work summary',
          type: 'textarea',
          maxLength: 120,
        };
      if (descriptor.name === 'performedAt')
        return { ...descriptor, label: 'Work date', type: 'date' };
      if (descriptor.name === 'description')
        return { ...descriptor, label: 'Additional notes' };
      if (descriptor.name === 'hours')
        return {
          ...descriptor,
          max: 24,
          ...(compactWork && !editing && { required: true }),
        };
      return descriptor;
    });
  const lookups = useLookups(
    module,
    scope,
    user,
    fields.map(({ source }) => source),
  );
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const action = useAction(refresh, (failure) => {
    const message = failure.response?.data?.message ?? '';
    const field = message.match(/^([\w.]+):\s*(.+)$/);
    if (
      failure.response?.data?.code === 'INVALID_INPUT' &&
      field &&
      fields.some(({ name }) => name === field[1])
    ) {
      const next = { [field[1]]: field[2] };
      setFieldErrors(next);
      requestAnimationFrame(() =>
        focusFirstInvalidField(editorForm.current, next),
      );
    }
  });
  const [conflictCheck, setConflictCheck] = useState(null);
  const [pendingConflictSave, setPendingConflictSave] = useState(null);
  const [checkingConflicts, setCheckingConflicts] = useState(false);
  const editorForm = useRef(null);
  const values = record
    ? {
        ...record,
        participantIds:
          record.participants?.map(({ userId }) => userId) ??
          record.participantIds,
      }
    : initialValues;

  function persist(body) {
    const path = '/' + collection + (record ? '/' + record.id : '');
    const change = editing
      ? () => api[preset.updateMethod ?? 'patch'](path, body)
      : () =>
          api.post(path, {
            ...body,
            ...scopeOf(scope),
          });
    void action.run(
      change,
      editing ? 'Changes saved.' : 'Record created.',
      ({ data }) => {
        if (!editing) onCreated?.(data.id);
        else onSaved?.(data);
        closeAfterSave();
      },
    );
  }

  async function checkAndSave(body, { skipConflictCheck = false } = {}) {
    const participantIds = body.participantIds ?? [];
    if (
      !skipConflictCheck &&
      ['calendar', 'meetings'].includes(collection) &&
      participantIds.length &&
      body.startsAt
    ) {
      const start = new Date(body.startsAt);
      const fallbackDuration = body.allDay ? 24 * 60 : 60;
      const end = body.endsAt
        ? new Date(body.endsAt)
        : new Date(start.getTime() + fallbackDuration * 60_000);
      setCheckingConflicts(true);
      setFormError('');
      try {
        const { data } = await api.post('/calendar-conflicts/check', {
          module: collection,
          clientId: String(scope.clientId),
          projectId: scope.projectId ? String(scope.projectId) : null,
          participantIds,
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
          timeZone:
            body.timezone ||
            Intl.DateTimeFormat().resolvedOptions().timeZone ||
            'UTC',
          ...(record?.id && { recordId: record.id }),
        });
        const conflicts = data.participants?.some(
          (participant) => participant.conflicts?.length,
        );
        if (conflicts) {
          setConflictCheck({
            participants: data.participants,
            freeSlots: [],
            body,
            timeZone: data.timeZone,
          });
          setPendingConflictSave(body);
          return;
        }
        setConflictCheck(null);
        setPendingConflictSave(null);
      } catch (error) {
        setFormError(
          error.response?.data?.message ??
            'Could not check participant availability. Retry the check or save anyway.',
        );
        setConflictCheck({
          participants: [],
          freeSlots: [],
          body,
          checkFailed: true,
        });
        setPendingConflictSave(body);
        return;
      } finally {
        setCheckingConflicts(false);
      }
    }
    persist(body);
  }

  function submit(event) {
    event.preventDefault();
    if (action.busy || checkingConflicts) return;
    let body;
    try {
      body = formValues(event.currentTarget, fields);
      if (collection === 'work' && body.performedAt)
        body.performedAt = new Date(body.performedAt).toISOString();
      setFormError('');
      setFieldErrors({});
    } catch (error) {
      setFormError(error.message);
      return;
    }
    if (collection === 'work' && compactWork && !editing) {
      const errors = {};
      if (!String(body.name ?? '').trim())
        errors.name = 'Work summary is required.';
      else if (String(body.name).trim().length > 120)
        errors.name = 'Work summary must be 120 characters or fewer.';
      if (!body.performedAt) errors.performedAt = 'Work date is required.';
      if (!Number.isFinite(body.hours) || body.hours < 0.01)
        errors.hours = 'Hours must be greater than zero.';
      else if (body.hours > 24)
        errors.hours = 'Hours cannot exceed 24 for one work entry.';
      if (Object.keys(errors).length) {
        setFieldErrors(errors);
        focusFirstInvalidField(event.currentTarget, errors);
        return;
      }
    }
    if (!editing) Object.assign(body, initialValues);
    void checkAndSave(body);
  }

  async function findConflictFreeTimes() {
    const body = conflictCheck?.body;
    if (!body) return;
    const startsAt = new Date(body.startsAt);
    const endsAt = body.endsAt
      ? new Date(body.endsAt)
      : new Date(startsAt.getTime() + (body.allDay ? 1440 : 60) * 60_000);
    setCheckingConflicts(true);
    try {
      const { data } = await api.post('/calendar-conflicts/check', {
        module: collection,
        clientId: String(scope.clientId),
        projectId: scope.projectId ? String(scope.projectId) : null,
        participantIds: body.participantIds,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        timeZone:
          body.timezone ||
          Intl.DateTimeFormat().resolvedOptions().timeZone ||
          'UTC',
        ...(record?.id && { recordId: record.id }),
        durationMinutes: Math.max(
          15,
          Math.min(1440, Math.round((endsAt - startsAt) / 60_000)),
        ),
        findTime: true,
      });
      setConflictCheck((current) => ({
        ...current,
        freeSlots: data.freeSlots ?? [],
        timeZone: data.timeZone,
      }));
    } catch (error) {
      setFormError(
        error.response?.data?.message ?? 'Could not find free times.',
      );
    } finally {
      setCheckingConflicts(false);
    }
  }

  function applySuggestedTime(slot) {
    const inputValue = (value) => {
      const date = new Date(value);
      return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
        .toISOString()
        .slice(0, 16);
    };
    const starts = editorForm.current?.elements.namedItem('startsAt');
    const ends = editorForm.current?.elements.namedItem('endsAt');
    if (starts) starts.value = inputValue(slot.startsAt);
    if (ends) ends.value = inputValue(slot.endsAt);
    setConflictCheck(null);
    setPendingConflictSave(null);
    setFormError('');
  }

  return (
    <Card className="grid gap-4">
      {!compactWork && (
        <h2>
          {editing ? 'Edit ' + preset.singular : 'Create ' + preset.singular}
        </h2>
      )}
      <form
        ref={editorForm}
        className="grid gap-4"
        noValidate={collection === 'work' && compactWork && !editing}
        onSubmit={submit}
        onChange={(event) => {
          onDirtyChange?.(true);
          const name = event.target?.name;
          if (name && fieldErrors[name])
            setFieldErrors((current) => {
              const next = { ...current };
              delete next[name];
              return next;
            });
        }}
      >
        {collection === 'work' && categoryResource.pending && (
          <Notice>Loading delivery categories…</Notice>
        )}
        <fieldset
          disabled={collection === 'work' && categoryResource.pending}
          className="grid gap-3 border-0 p-0"
        >
          {compactWork ? (
            <>
              <FormFields
                key={record?.id}
                fields={fields.filter(({ name }) =>
                  ['name', 'performedAt', 'hours'].includes(name),
                )}
                record={values}
                lookups={lookups}
                errors={fieldErrors}
                className="grid gap-3 sm:grid-cols-2"
              />
              <details className="rounded-xl border border-border bg-page/50 p-3.5">
                <summary className="cursor-pointer font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-primary">
                  More details
                </summary>
                <FormFields
                  key={(record?.id ?? 'new') + '-details'}
                  className="mt-3"
                  fields={fields.filter(
                    ({ name }) =>
                      !['name', 'performedAt', 'hours'].includes(name),
                  )}
                  record={values}
                  lookups={lookups}
                  errors={fieldErrors}
                  onFieldChange={(name, value) => {
                    if (name === 'category') {
                      setSelectedCategory(value);
                      const subcategory =
                        editorForm.current?.elements.namedItem('subCategory');
                      if (subcategory) subcategory.value = '';
                    }
                  }}
                />
              </details>
            </>
          ) : (
            <FormFields
              key={record?.id}
              fields={fields}
              record={values}
              lookups={lookups}
              onFieldChange={(name, value) => {
                if (name === 'category') {
                  setSelectedCategory(value);
                  const subcategory =
                    editorForm.current?.elements.namedItem('subCategory');
                  if (subcategory) subcategory.value = '';
                }
              }}
            />
          )}
        </fieldset>
        <Notice error={categoryResource.error} />
        <Notice error={formError} />
        <ActionNotice action={action} />
        {conflictCheck && (
          <section
            className="grid gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3"
            role="alert"
            aria-label="Participant conflict warning"
          >
            <div>
              <h3 className="m-0 text-sm font-semibold text-amber-950">
                {conflictCheck.checkFailed
                  ? 'Availability could not be checked'
                  : 'Participant conflicts found'}
              </h3>
              {!conflictCheck.checkFailed && (
                <ul className="mb-0 mt-2 grid gap-2 pl-5 text-sm text-amber-950">
                  {conflictCheck.participants.flatMap((participant) =>
                    participant.conflicts.map((conflict, index) => (
                      <li key={`${participant.participantId}-${index}`}>
                        <strong>{participant.participantName}</strong> is busy
                        with{' '}
                        {conflict.visible ? (
                          <>
                            {conflict.title} (
                            {new Intl.DateTimeFormat([], {
                              hour: 'numeric',
                              minute: '2-digit',
                              timeZone: conflictCheck.timeZone,
                            }).format(new Date(conflict.startsAt))}
                            –
                            {new Intl.DateTimeFormat([], {
                              hour: 'numeric',
                              minute: '2-digit',
                              timeZone: conflictCheck.timeZone,
                            }).format(new Date(conflict.endsAt))}
                            )
                          </>
                        ) : (
                          'busy'
                        )}{' '}
                        for {conflict.overlapMinutes} minutes.
                      </li>
                    )),
                  )}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={checkingConflicts}
                onClick={findConflictFreeTimes}
              >
                {checkingConflicts ? 'Finding times…' : 'Find a time'}
              </Button>
              {pendingConflictSave && (
                <Button
                  type="button"
                  variant="primary"
                  disabled={checkingConflicts || action.busy}
                  onClick={() => {
                    const body = pendingConflictSave;
                    setPendingConflictSave(null);
                    setConflictCheck(null);
                    persist(body);
                  }}
                >
                  Save anyway
                </Button>
              )}
            </div>
            {!!conflictCheck.freeSlots?.length && (
              <ul className="m-0 grid gap-1.5 p-0 text-sm">
                {conflictCheck.freeSlots.map((slot, index) => (
                  <li
                    key={slot.startsAt}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5"
                  >
                    <span>
                      {new Intl.DateTimeFormat([], {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                        timeZone: conflictCheck.timeZone,
                      }).format(new Date(slot.startsAt))}{' '}
                      –{' '}
                      {new Intl.DateTimeFormat([], {
                        hour: 'numeric',
                        minute: '2-digit',
                        timeZone: conflictCheck.timeZone,
                      }).format(new Date(slot.endsAt))}
                    </span>
                    <Button
                      type="button"
                      variant="quiet"
                      onClick={() => applySuggestedTime(slot)}
                    >
                      Use time {index + 1}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {compactWork ? (
          <div className="sticky bottom-0 -mx-4 mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-border bg-card/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
            <Button variant="quiet" type="button" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={action.busy || categoryResource.pending}
              loading={action.busy}
            >
              Save entry
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              disabled={
                action.busy ||
                checkingConflicts ||
                (collection === 'work' && categoryResource.pending)
              }
            >
              {editing ? 'Save changes' : 'Create ' + preset.singular}
            </Button>
            <Button variant="quiet" type="button" onClick={close}>
              Cancel
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

export function RecordDetails({
  collection,
  record,
  user,
  refresh,
  extras: Extras,
  clear,
}) {
  const [editing, setEditing] = useState(false);
  const [editingDirty, setEditingDirty] = useState(false);
  const preset = modules[collection];
  const module = preset.module ?? collection;
  const scope = scopeOf(record);
  const lookups = useLookups(
    module,
    scope,
    user,
    preset.fields.map(({ source }) => source),
  );
  const action = useAction(refresh);
  const ownsMeeting =
    collection !== 'meetings' ||
    (record.organizerId === user.id && record.status === 'scheduled');
  const canEdit = can(user, module, 'edit') && !preset.noEdit && ownsMeeting;
  const canArchive =
    can(user, module, 'delete') && !preset.noArchive && ownsMeeting;
  async function closeEdit() {
    if (editingDirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard changes?',
        message: `Your unsaved ${preset.singular.toLowerCase()} changes will be lost.`,
        confirmLabel: 'Discard changes',
        danger: true,
      });
      if (!confirmed) return;
    }
    setEditingDirty(false);
    setEditing(false);
  }
  return (
    <>
      <Card className="grid gap-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2>{record.name}</h2>
            {record.description && (
              <p className="whitespace-pre-wrap break-words">
                {record.description}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <Button
                variant="secondary"
                type="button"
                onClick={() => setEditing(true)}
              >
                Edit
              </Button>
            )}
            {canArchive && (
              <Button
                variant="danger"
                type="button"
                disabled={action.busy}
                onClick={() =>
                  archiveRecord(
                    '/' + collection + '/' + record.id,
                    action,
                    clear,
                  )
                }
              >
                Archive
              </Button>
            )}
          </div>
        </header>
        <ActionNotice action={action} />
        {collection === 'tasks' && record.overdue && <Notice>Overdue</Notice>}
        <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
          {preset.fields
            .filter(
              ({ name, type }) =>
                !['name', 'description'].includes(name) &&
                type !== 'metrics' &&
                name !== 'link' &&
                name !== 'participantIds',
            )
            .map(({ name, label, source }) => (
              <div key={name}>
                <dt>{label}</dt>
                <dd>{display(record[name], name, lookups, source)}</dd>
              </div>
            ))}
          {record.stage && (
            <div>
              <dt>Review status</dt>
              <dd>{humanize(record.stage)}</dd>
            </div>
          )}
        </dl>
      </Card>
      {collection === 'tasks' && (
        <>
          <TaskChecklist record={record} user={user} refresh={refresh} />
          <TaskSubtasks record={record} user={user} refresh={refresh} />
          <TaskCollaboration record={record} user={user} refresh={refresh} />
          <TaskActivity record={record} />
          <TaskScopeLinks record={record} />
          <TaskOverride record={record} user={user} refresh={refresh} />
          <TaskWorkload record={record} />
          <TaskTimePanel record={record} user={user} refresh={refresh} />
          <TaskSource record={record} />
        </>
      )}
      {collection === 'work' && (
        <WorkHistory record={record} user={user} refresh={refresh} />
      )}
      {['requests', 'meetings', 'approvals'].includes(collection) && (
        <LinkedSourceTasks
          collection={collection}
          record={record}
          user={user}
          refresh={refresh}
        />
      )}
      <Modal
        title={'Edit ' + preset.singular}
        open={editing}
        onClose={closeEdit}
        width="max-w-4xl"
      >
        {editing && (
          <RecordEditor
            key={record.id + String(record.updatedAt)}
            collection={collection}
            scope={scope}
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
      {Extras && <Extras record={record} user={user} refresh={refresh} />}
    </>
  );
}

function LinkedSourceTasks({ collection, record, user, refresh }) {
  const tasks = useResource('/' + collection + '/' + record.id + '/tasks');
  const action = useAction(refresh);
  return (
    <Card className="grid gap-2">
      <h2>Linked tasks</h2>
      <Notice error={tasks.error} />
      {tasks.pending && <Notice>Loading linked tasks…</Notice>}
      {tasks.data?.length ? (
        <ul className="m-0 list-disc pl-5">
          {tasks.data.map((task) => (
            <li key={task.id}>
              <a href={'/tasks?record=' + task.id}>{task.name}</a>
            </li>
          ))}
        </ul>
      ) : (
        !tasks.pending &&
        !tasks.error && <p className="m-0 text-sm">No linked tasks.</p>
      )}
      {collection === 'approvals' &&
        record.stage === 'changes_requested' &&
        can(user, 'tasks', 'create') && (
          <Button
            variant="secondary"
            type="button"
            disabled={action.busy}
            onClick={() =>
              void action.run(
                () => api.post('/approvals/' + record.id + '/tasks', {}),
                'Task linked to approval.',
              )
            }
          >
            Create task for requested changes
          </Button>
        )}
      <ActionNotice action={action} />
    </Card>
  );
}

function TaskWorkload({ record }) {
  const query = new URLSearchParams({
    assigneeId: record.assigneeId ?? '',
    clientId: record.clientId ?? '',
    ...(record.projectId && { projectId: record.projectId }),
  });
  const workload = useResource(
    record.assigneeId ? '/tasks/workload?' + query : null,
  );
  if (!record.assigneeId) return null;
  return (
    <Card className="grid gap-2">
      <h2>Assignee workload</h2>
      <Notice error={workload.error} />
      {workload.data && (
        <p className="m-0 text-sm">
          {workload.data.open} open · {workload.data.overdue} overdue ·{' '}
          {workload.data.dueNext7} due in 7 days
        </p>
      )}
      {workload.data?.warnings &&
        (workload.data.warnings.open || workload.data.warnings.overdue) && (
          <Notice>
            Workload is above the configured limit; assignment is still allowed.
          </Notice>
        )}
    </Card>
  );
}

function TaskOverride({ record, user, refresh }) {
  const action = useAction(refresh);
  if (
    user.userType !== 'admin' ||
    record.status === 'done' ||
    !record.serviceId ||
    !can(user, 'tasks', 'override_done')
  )
    return null;
  return (
    <Card className="grid gap-2">
      <h2>Completion override</h2>
      <p className="m-0 text-sm text-secondary">
        Use only when the linked service requirements cannot be completed.
      </p>
      <Button
        variant="danger"
        type="button"
        disabled={action.busy}
        onClick={() => {
          const reason = window.prompt(
            'Explain why this task must be completed despite outstanding requirements:',
          );
          if (reason?.trim())
            void action.run(
              () =>
                api.patch('/tasks/' + record.id, {
                  status: 'done',
                  overrideDoneReason: reason.trim(),
                }),
              'Task completed with an audited override.',
            );
        }}
      >
        Complete with reason
      </Button>
      <ActionNotice action={action} />
    </Card>
  );
}

function TaskTimePanel({ record, user, refresh }) {
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  const [timeRevision, setTimeRevision] = useState(0);
  const time = useResource('/tasks/' + record.id + '/time', timeRevision);
  const action = useAction(() => {
    setTimeRevision((value) => value + 1);
    refresh();
  });
  const entries = Array.isArray(time.data?.entries) ? time.data.entries : [];
  const running = entries.find(
    (entry) => entry.running && entry.userId === user.id,
  );
  const editable = can(user, 'tasks', 'time.edit');
  const addManual = (event) => {
    event.preventDefault();
    void action.run(
      () =>
        api.post('/tasks/' + record.id + '/time', {
          minutes: Number(minutes),
          note,
          ...(date && { startedAt: new Date(date).toISOString() }),
        }),
      'Time logged.',
      () => {
        setMinutes('');
        setNote('');
      },
    );
  };
  return (
    <Card className="grid gap-3">
      <h2>Time</h2>
      <Notice error={time.error} />
      <p className="m-0 text-sm">
        Estimate: {record.estimateMinutes ?? '—'} min · Actual:{' '}
        {time.data?.actualMinutes ?? 0} min
      </p>
      {entries.length ? (
        <ul className="m-0 grid list-none gap-1 p-0 text-sm">
          {entries.map((entry) => (
            <li key={entry.id}>
              {entry.minutes ?? 'Running'} min · {entry.userName} ·{' '}
              {entry.note || 'No note'}
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-sm text-secondary">No time logged.</p>
      )}
      {editable && (
        <div className="flex flex-wrap gap-2">
          {running ? (
            <Button
              variant="secondary"
              type="button"
              disabled={action.busy}
              onClick={() =>
                void action.run(
                  () =>
                    api.post(
                      '/tasks/' + record.id + '/time/' + running.id + '/stop',
                      {},
                    ),
                  'Timer stopped.',
                )
              }
            >
              Stop timer
            </Button>
          ) : (
            <Button
              variant="secondary"
              type="button"
              disabled={action.busy}
              onClick={() =>
                void action.run(
                  () =>
                    api.post('/tasks/' + record.id + '/time/start', { note }),
                  'Timer started.',
                )
              }
            >
              Start timer
            </Button>
          )}
        </div>
      )}
      {editable && (
        <form
          className="grid gap-2 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end"
          onSubmit={addManual}
        >
          <Field label="Minutes">
            <Input
              type="number"
              min="1"
              max="1440"
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
              required
            />
          </Field>
          <Field label="Date">
            <Input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </Field>
          <Field label="Note">
            <Input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={2000}
            />
          </Field>
          <Button variant="secondary" disabled={action.busy}>
            Log time
          </Button>
        </form>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

function TaskSource({ record }) {
  const source = useResource('/tasks/' + record.id + '/source');
  if (!source.data) return null;
  const path = {
    message: '/messages',
    request: '/requests',
    meeting_action: '/meetings',
    approval_change: '/approvals',
  }[source.data.type];
  return (
    <Card>
      <h2>Source</h2>
      <p className="m-0 text-sm">
        {path ? (
          <a href={path + '?record=' + source.data.linkId}>
            {source.data.label}
          </a>
        ) : (
          source.data.label
        )}
      </p>
    </Card>
  );
}

function WorkHistory({ record, user, refresh }) {
  const [verification, setVerification] = useState(null);
  const history = useResource(
    '/work/' + record.id + '/history',
    record.updatedAt,
  );
  const action = useAction();
  return (
    <Card className="grid gap-2">
      <h2>History</h2>
      <Notice error={history.error} />
      {history.data?.length ? (
        <ol className="m-0 grid gap-2 pl-5">
          {history.data.map((item) => (
            <li key={item.id ?? item._id}>
              v{item.version} · {item.actorName} ·{' '}
              {new Date(item.createdAt).toLocaleString()} ·{' '}
              {item.reason || 'Entry created'}
            </li>
          ))}
        </ol>
      ) : (
        <p className="m-0 text-sm">No history yet.</p>
      )}
      <Button
        variant="secondary"
        type="button"
        disabled={action.busy}
        onClick={() =>
          void action.run(
            () => api.post('/work/' + record.id + '/verify-history', {}),
            'History verification finished.',
            ({ data }) => setVerification(data),
          )
        }
      >
        Verify history
      </Button>
      {verification && (
        <Notice error={!verification.intact}>
          {verification.intact
            ? 'History chain is intact.'
            : verification.reason || 'History chain failed verification.'}
        </Notice>
      )}
      {can(user, 'work', 'edit') && record.status !== 'void' && (
        <Button
          variant="danger"
          type="button"
          onClick={() => {
            const reason = window.prompt('Why must this work entry be voided?');
            if (reason?.trim())
              void action.run(
                () =>
                  api.post('/work/' + record.id + '/void', {
                    reason: reason.trim(),
                  }),
                'Work entry voided.',
                refresh,
              );
          }}
        >
          Void entry
        </Button>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

export function ScorecardsPanel({ clientId, user, refresh }) {
  const [revision, setRevision] = useState(0);
  const [notes, setNotes] = useState({});
  const [monthKey, setMonthKey] = useState(() => {
    const date = new Date();
    date.setMonth(date.getMonth() - 1);
    return date.toISOString().slice(0, 7);
  });
  const resource = useResource(
    clientId && can(user, 'workTracker', 'scorecard.view')
      ? '/work-tracker/scorecards?clientId=' + clientId
      : null,
    revision,
  );
  const action = useAction(() => {
    setRevision((value) => value + 1);
    refresh?.();
  });
  const editable = can(user, 'workTracker', 'scorecard.publish');
  return (
    <Card className="grid gap-3">
      <h2>Monthly delivery scorecards</h2>
      <Notice error={resource.error} />
      {!clientId && (
        <p className="m-0 text-sm text-secondary">
          Choose a client-level scope to review scorecards.
        </p>
      )}
      {clientId && can(user, 'workTracker', 'scorecard.view') && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(
              () =>
                api.post('/work-tracker/scorecards/generate', {
                  clientId,
                  monthKey,
                }),
              'Scorecard draft generated.',
            );
          }}
        >
          <Field label="Scorecard month">
            <Input
              type="month"
              value={monthKey}
              onChange={(event) => setMonthKey(event.target.value)}
              required
            />
          </Field>
          <Button variant="secondary" disabled={action.busy}>
            Generate draft
          </Button>
        </form>
      )}
      {resource.data?.length ? (
        <div className="grid gap-3">
          {resource.data.map((scorecard) => (
            <article
              key={scorecard.id}
              className="rounded-xl border border-border p-3"
            >
              <header className="flex flex-wrap items-center justify-between gap-2">
                <strong>
                  {scorecard.monthKey} · {scorecard.totals?.percentage ?? 0}%
                  delivered
                </strong>
                <Badge tone={scorecard.published ? 'success' : 'info'}>
                  {scorecard.published ? 'Published' : 'Internal draft'}
                </Badge>
              </header>
              <p className="text-sm">
                Target {scorecard.totals?.proratedTarget ?? 0} · Delivered{' '}
                {scorecard.totals?.delivered ?? 0}
              </p>
              {scorecard.rows?.map((row) => (
                <p
                  key={row.serviceId + row.deliverableId}
                  className="my-1 text-sm"
                >
                  {row.service} · {row.deliverable}: {row.delivered}/
                  {row.proratedTarget}
                </p>
              ))}
              {!scorecard.published && (
                <form
                  className="grid gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void action.run(
                      () =>
                        api.put(
                          '/work-tracker/scorecards/' + scorecard.id + '/note',
                          { note: notes[scorecard.id] ?? scorecard.note ?? '' },
                        ),
                      'Scorecard note saved.',
                    );
                  }}
                >
                  <Field label="Internal scorecard note">
                    <Textarea
                      rows={2}
                      value={notes[scorecard.id] ?? scorecard.note ?? ''}
                      onChange={(event) =>
                        setNotes((current) => ({
                          ...current,
                          [scorecard.id]: event.target.value,
                        }))
                      }
                      maxLength={4000}
                    />
                  </Field>
                  <Button variant="quiet" disabled={action.busy}>
                    Save note
                  </Button>
                </form>
              )}
              <div className="flex flex-wrap gap-2">
                {!scorecard.published && editable && (
                  <Button
                    variant="secondary"
                    type="button"
                    disabled={action.busy}
                    onClick={() =>
                      void action.run(
                        () =>
                          api.post(
                            '/work-tracker/scorecards/' +
                              scorecard.id +
                              '/publish',
                            {},
                          ),
                        'Scorecard published.',
                      )
                    }
                  >
                    Publish
                  </Button>
                )}
                <a
                  className="inline-flex min-h-10 items-center px-3 text-sm font-medium text-primary underline"
                  href={apiLink(
                    '/work-tracker/scorecards/' + scorecard.id + '/csv',
                  )}
                >
                  Download CSV
                </a>
              </div>
            </article>
          ))}
        </div>
      ) : resource.pending ? (
        <Notice>Loading scorecards…</Notice>
      ) : (
        clientId &&
        !resource.error && (
          <EmptyState>No scorecards for this client yet.</EmptyState>
        )
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

function TaskChecklist({ record, user, refresh }) {
  const [text, setText] = useState('');
  const action = useAction(refresh);
  const editable = can(user, 'tasks', 'edit');

  function add(event) {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    void action.run(
      () => api.post('/tasks/' + record.id + '/checklist', { text: value }),
      'Checklist item added.',
      () => setText(''),
    );
  }

  function toggle(item) {
    void action.run(
      () =>
        api.patch(
          '/tasks/' + record.id + '/checklist/' + (item.id ?? item._id),
          {
            done: !item.done,
          },
        ),
      'Checklist updated.',
    );
  }

  return (
    <Card className="grid gap-3">
      <h2>
        Checklist{' '}
        {record.checklist?.length
          ? `(${record.checklist.filter((item) => item.done).length}/${record.checklist.length})`
          : ''}
      </h2>
      {record.checklist?.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {record.checklist.map((item) => (
            <li key={item.id}>
              <label className="flex items-center gap-2">
                <Input
                  type="checkbox"
                  checked={item.done}
                  disabled={!editable || action.busy}
                  onChange={() => toggle(item)}
                />
                <span className={item.done ? 'text-muted line-through' : ''}>
                  {item.text}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-sm text-secondary">No checklist items yet.</p>
      )}
      {editable && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={add}>
          <div className="min-w-56 flex-1">
            <Field label="New checklist item">
              <Input
                value={text}
                maxLength={300}
                onChange={(event) => setText(event.target.value)}
              />
            </Field>
          </div>
          <Button variant="secondary" disabled={action.busy || !text.trim()}>
            Add item
          </Button>
        </form>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

export function TaskSubtasks({ record, user, refresh }) {
  const subtasks = useResource(
    '/tasks/' + record.id + '/subtasks',
    record.updatedAt,
  );
  const action = useAction(refresh);
  return (
    <Card className="grid gap-2">
      <h2>Subtasks</h2>
      <Notice error={subtasks.error} />
      {subtasks.data?.length ? (
        <ul className="m-0 list-disc pl-5">
          {subtasks.data.map((task) => (
            <li key={task.id}>
              <a href={'/tasks?record=' + task.id}>{task.name}</a> ·{' '}
              {humanize(task.status)}
            </li>
          ))}
        </ul>
      ) : (
        !subtasks.pending && <p className="m-0 text-sm">No subtasks.</p>
      )}
      {can(user, 'tasks', 'create') && !record.parentId && (
        <Button
          variant="secondary"
          type="button"
          disabled={action.busy}
          onClick={() => {
            const name = window.prompt('Subtask name:');
            if (name?.trim())
              void action.run(
                () =>
                  api.post('/tasks', {
                    ...scopeOf(record),
                    name: name.trim(),
                    parentId: record.id,
                  }),
                'Subtask created.',
              );
          }}
        >
          Add subtask
        </Button>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

export function TaskActivity({ record }) {
  const activity = useResource(
    '/tasks/' + record.id + '/activity',
    record.updatedAt,
  );
  return (
    <Card className="grid gap-2">
      <h2>Activity</h2>
      <Notice error={activity.error} />
      {activity.data?.length ? (
        <ol className="m-0 grid gap-2 pl-5">
          {activity.data.map((item) => (
            <li key={item.id}>
              <strong>{humanize(item.action)}</strong> ·{' '}
              {item.actorName || 'Team member'} ·{' '}
              {new Date(item.createdAt).toLocaleString()}
            </li>
          ))}
        </ol>
      ) : (
        !activity.pending && (
          <p className="m-0 text-sm">No activity recorded yet.</p>
        )
      )}
    </Card>
  );
}

export function TaskCollaboration({ record, user, refresh }) {
  const [revision, setRevision] = useState(0);
  const [body, setBody] = useState('');
  const comments = useResource(
    '/tasks/' + record.id + '/comments',
    revision + record.updatedAt,
  );
  const action = useAction(() => {
    setRevision((value) => value + 1);
    refresh();
  });
  const following = (record.followerIds ?? []).includes(user.id);
  function submit(event) {
    event.preventDefault();
    const text = body.trim();
    if (!text) return;
    void action.run(
      () => api.post('/tasks/' + record.id + '/comments', { body: text }),
      'Comment added.',
      () => setBody(''),
    );
  }
  return (
    <Card className="grid gap-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="m-0">Team discussion</h2>
          <p className="mb-0 mt-1 text-xs text-text-secondary">
            Internal to authorized staff on this task.
          </p>
        </div>
        {can(user, 'tasks', 'follow') && (
          <Button
            type="button"
            variant="secondary"
            disabled={action.busy}
            onClick={() =>
              void action.run(
                () =>
                  following
                    ? api.delete('/tasks/' + record.id + '/follow')
                    : api.post('/tasks/' + record.id + '/follow', {}),
                following ? 'Task unfollowed.' : 'Task followed.',
                refresh,
              )
            }
          >
            {following ? 'Following' : 'Follow task'}
            {(record.followerIds?.length ?? 0) > 0 &&
              ` · ${record.followerIds.length}`}
          </Button>
        )}
      </header>
      <Notice error={comments.error} />
      {comments.pending && <Notice>Loading discussion…</Notice>}
      {comments.data?.length ? (
        <ol className="m-0 grid list-none gap-2 p-0">
          {[...comments.data].reverse().map((comment) => (
            <li
              key={comment.id}
              className="rounded-lg border border-border bg-slate-50 px-3 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary">
                <strong className="text-text-primary">
                  {comment.authorName}
                </strong>
                <time dateTime={comment.createdAt}>
                  {new Date(comment.createdAt).toLocaleString()}
                </time>
              </div>
              <p className="mb-0 mt-1 whitespace-pre-wrap break-words text-sm">
                {comment.body}
              </p>
            </li>
          ))}
        </ol>
      ) : (
        !comments.pending && (
          <p className="m-0 text-sm text-text-secondary">No discussion yet.</p>
        )
      )}
      {can(user, 'tasks', 'comment') && (
        <form className="grid gap-2" onSubmit={submit}>
          <Field label="Add an internal comment">
            <Textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
              maxLength={4000}
              rows={3}
              required
            />
          </Field>
          <div>
            <Button variant="primary" disabled={action.busy || !body.trim()}>
              Add comment
            </Button>
          </div>
        </form>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

export function TaskMoreDetails({ record, user, refresh }) {
  return (
    <div className="grid gap-3">
      <Card title="Schedule and recurrence" className="grid gap-3">
        <dl className="m-0 grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-text-secondary">Repeat</dt>
            <dd className="m-0 font-medium">
              {humanize(record.recurrence ?? 'none')}
            </dd>
          </div>
          <div>
            <dt className="text-text-secondary">Repeat until</dt>
            <dd className="m-0 font-medium">
              {record.recurrenceUntil
                ? showDate(record.recurrenceUntil)
                : 'No end date'}
            </dd>
          </div>
          <div>
            <dt className="text-text-secondary">Recurrence</dt>
            <dd className="m-0 font-medium">
              {record.recurrencePaused ? 'Paused' : 'Active'}
            </dd>
          </div>
          <div>
            <dt className="text-text-secondary">Extra work</dt>
            <dd className="m-0 font-medium">
              {record.extraWork ? 'Yes' : 'No'}
            </dd>
          </div>
        </dl>
      </Card>
      <TaskSubtasks record={record} user={user} refresh={refresh} />
      <TaskScopeLinks record={record} />
      <TaskWorkload record={record} />
      <TaskTimePanel record={record} user={user} refresh={refresh} />
      <TaskSource record={record} />
      <TaskOverride record={record} user={user} refresh={refresh} />
    </div>
  );
}

function TaskScopeLinks({ record }) {
  const scopes = useResource('/scope-options?module=tasks');
  const selected = scopes.data?.scopes?.find(
    (item) =>
      item.projectId === record.projectId && item.clientId === record.clientId,
  );
  return (
    <Card>
      <h2>Linked client and project</h2>
      <p className="m-0 text-sm">{selected?.label ?? 'Assigned scope'}</p>
      <div className="flex gap-3 text-sm">
        <a href={'/clients?record=' + record.clientId}>Client profile</a>
        {record.projectId && (
          <a href={'/projects?record=' + record.projectId}>Project</a>
        )}
      </div>
    </Card>
  );
}

function TaskTimeSummaryPanel({ scope }) {
  const query = new URLSearchParams(scopeParams(scope));
  const summary = useResource('/task-time/summary?' + query);
  return (
    <Card className="grid gap-2">
      <h2>Scope time totals</h2>
      <Notice error={summary.error} />
      {summary.pending && <Notice>Loading time totals…</Notice>}
      {summary.data && (
        <>
          <p className="m-0">
            Estimated {summary.data.estimateMinutes} min · Logged{' '}
            {summary.data.actualMinutes} min
          </p>
          <Table>
            <thead>
              <tr>
                <th>Task</th>
                <th>Estimate</th>
                <th>Actual</th>
              </tr>
            </thead>
            <tbody>
              {summary.data.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.name}</td>
                  <td>{item.estimateMinutes ?? '—'}</td>
                  <td>{item.actualMinutes}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}
    </Card>
  );
}

export function Records({
  collection,
  user,
  fixedScope,
  embedded = false,
  extras,
  onChange,
}) {
  const preset = modules[collection];
  const module = preset.module ?? collection;
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState('');
  const [taskQuery, setTaskQuery] = useState('');
  const [taskStatus, setTaskStatus] = useState('');
  const [taskPriority, setTaskPriority] = useState('');
  const [taskAssignee, setTaskAssignee] = useState(() =>
    collection === 'tasks' ? (params.get('assigneeId') ?? '') : '',
  );
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [taskView, setTaskView] = useState('list');
  const [density, setDensity] = useState('compact');
  const [pacePeriod, setPacePeriod] = useState('');
  const [paceFrequency, setPaceFrequency] = useState('');
  const [workStatus, setWorkStatus] = useState('');
  const [workService, setWorkService] = useState('');
  const [listPage, setListPage] = useState(1);
  const [schedulePage, setSchedulePage] = useState(1);
  const [scopeId, setScopeId] = useState('');
  const [creating, setCreating] = useState(false);
  const [initialValues, setInitialValues] = useState({});
  const [revision, setRevision] = useState(0);
  const refresh = () => {
    setRevision((value) => value + 1);
    onChange?.();
  };
  const scopes = useResource(
    fixedScope ? null : '/scope-options?module=' + module,
  );
  const options = scopes.data?.scopes ?? [];
  const filterScope =
    fixedScope ?? options.find((scope) => scopeKey(scope) === filter);
  const newScope =
    fixedScope ?? options.find((scope) => scopeKey(scope) === scopeId);
  const base = '/' + collection;
  const selection = params.get('record');
  const listQuery = new URLSearchParams(scopeParams(filterScope));
  const pagedList = ['tasks', 'work'].includes(collection);
  if (pagedList) {
    listQuery.set('page', String(listPage));
    listQuery.set('pageSize', '25');
    if (collection === 'tasks') {
      if (taskQuery.trim()) listQuery.set('search', taskQuery.trim());
      if (taskStatus) listQuery.set('status', taskStatus);
      if (taskPriority) listQuery.set('priority', taskPriority);
      if (taskAssignee) listQuery.set('assigneeId', taskAssignee);
      if (overdueOnly) listQuery.set('overdue', 'true');
    } else {
      if (workStatus) listQuery.set('status', workStatus);
      if (workService) listQuery.set('serviceId', workService);
    }
  }
  const records = useResource(
    base + (listQuery.size ? '?' + listQuery : ''),
    revision,
  );
  const recordRows = Array.isArray(records.data)
    ? records.data
    : (records.data?.items ?? []);
  const totalRecords = records.data?.total ?? recordRows.length;
  const listResource = { ...records, data: recordRows };
  const serviceSlots = useResource(
    collection === 'work'
      ? (() => {
          const query = new URLSearchParams(scopeParams(filterScope));
          query.set('page', String(schedulePage));
          query.set('pageSize', '25');
          return '/work/schedule-slots?' + query;
        })()
      : null,
    revision,
  );
  const scheduleSlots = Array.isArray(serviceSlots.data)
    ? serviceSlots.data
    : (serviceSlots.data?.items ?? []);
  const pace = useResource(
    collection === 'work'
      ? (() => {
          const query = new URLSearchParams(scopeParams(filterScope));
          if (pacePeriod) query.set('periodKey', pacePeriod);
          if (paceFrequency) query.set('frequency', paceFrequency);
          return '/work-tracker/pace' + (query.size ? '?' + query : '');
        })()
      : null,
    revision,
  );
  const selected = useResource(
    selection ? base + '/' + selection : null,
    revision,
  );
  const visibleRecords = recordRows;
  const scopeName = (record) =>
    options.find((scope) => scopeKey(scope) === scopeKey(record))?.label ??
    'Assigned scope';

  function open(id) {
    const next = new URLSearchParams(params);
    if (id) next.set('record', id);
    else next.delete('record');
    setParams(next);
  }

  return (
    <div className="grid gap-4">
      {!embedded && (
        <PageHeading
          title={labels[collection]}
          description={
            collection === 'tasks'
              ? 'Plan assignments, track completion and review logged effort.'
              : collection === 'work'
                ? 'Review service delivery, evidence and progress against targets.'
                : undefined
          }
          action={
            collection === 'tasks' && can(user, module, 'create') ? (
              <Button type="button" onClick={() => setCreating(true)}>
                New task
              </Button>
            ) : null
          }
        />
      )}
      <Notice error={scopes.error} />
      <FilterToolbar>
        <div className="flex flex-wrap items-end gap-3">
          {!fixedScope && (
            <ScopeSelect
              scopes={options}
              filter
              label="Filter by client or project"
              value={filter}
              onChange={(next) => {
                setFilter(next);
                setScopeId(next);
                setListPage(1);
                setSchedulePage(1);
                open(null);
              }}
            />
          )}
          {can(user, module, 'create') &&
            (collection !== 'tasks' || embedded) && (
              <Button
                type="button"
                variant="primary"
                onClick={() => setCreating(!creating)}
              >
                {creating
                  ? 'Close form'
                  : collection === 'reports'
                    ? 'Generate report'
                    : 'New ' + preset.singular}
              </Button>
            )}
        </div>
      </FilterToolbar>
      {creating && collection === 'tasks' && (
        <Modal
          title="New task"
          open
          onClose={() => setCreating(false)}
          width="max-w-4xl"
        >
          {!fixedScope && (
            <ScopeSelect
              scopes={options}
              label="Scope for new task"
              value={scopeId}
              onChange={setScopeId}
            />
          )}
          {newScope && (
            <RecordEditor
              key={scopeKey(newScope)}
              collection={collection}
              scope={newScope}
              user={user}
              refresh={refresh}
              onCreated={open}
              initialValues={initialValues}
              close={() => setCreating(false)}
            />
          )}
        </Modal>
      )}
      {creating && collection !== 'tasks' && (
        <Modal
          title={'New ' + preset.singular}
          open
          onClose={() => setCreating(false)}
          width="max-w-4xl"
        >
          {!fixedScope && (
            <ScopeSelect
              scopes={options}
              label={'Scope for new ' + preset.singular}
              value={scopeId}
              onChange={setScopeId}
            />
          )}
          {newScope && (
            <RecordEditor
              key={scopeKey(newScope)}
              collection={collection}
              scope={newScope}
              user={user}
              refresh={refresh}
              onCreated={open}
              initialValues={initialValues}
              close={() => setCreating(false)}
            />
          )}
        </Modal>
      )}
      {collection === 'work' && (
        <Card title="Delivery pace" className="shadow-sm">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Period start">
              <Input
                type="date"
                value={pacePeriod}
                onChange={(event) => setPacePeriod(event.target.value)}
              />
            </Field>
            <Field label="Frequency">
              <Select
                value={paceFrequency}
                onChange={(event) => setPaceFrequency(event.target.value)}
              >
                <option value="">All frequencies</option>
                {['daily', 'weekly', 'monthly'].map((value) => (
                  <option key={value} value={value}>
                    {humanize(value)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Notice error={pace.error} />
          {pace.pending && <Notice>Loading delivery pace…</Notice>}
          {pace.data?.length ? (
            <div className="grid items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {pace.data.map((item) => (
                <article
                  key={item.id}
                  className="flex h-full flex-col rounded-xl border border-border bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
                >
                  <header className="flex justify-between gap-2">
                    <strong>
                      {item.serviceName} · {item.deliverableName}
                    </strong>
                    <Badge
                      tone={
                        item.paceStatus === 'on_track'
                          ? 'success'
                          : item.paceStatus === 'at_risk'
                            ? 'warning'
                            : 'danger'
                      }
                    >
                      {humanize(item.paceStatus)}
                    </Badge>
                  </header>
                  <p className="mb-1 mt-2 text-sm">
                    {item.delivered} of {item.target} delivered ·{' '}
                    {item.neededPerRemainingDay ?? '—'} per remaining day
                  </p>
                  <progress
                    className="w-full accent-primary"
                    max="100"
                    value={item.progressPercent}
                    aria-label={
                      'Delivery progress ' + item.progressPercent + '%'
                    }
                  />
                  <WorkTrendChart points={item.trend} />
                </article>
              ))}
            </div>
          ) : (
            !pace.pending &&
            !pace.error && (
              <EmptyState>No active service periods to forecast.</EmptyState>
            )
          )}
        </Card>
      )}
      {collection === 'work' && (
        <Card
          className="grid gap-3"
          title={`Scheduled service work · ${serviceSlots.data?.total ?? scheduleSlots.length}`}
        >
          <Notice error={serviceSlots.error} />
          {serviceSlots.pending && <Notice>Loading scheduled slots…</Notice>}
          {!serviceSlots.pending &&
            !serviceSlots.error &&
            !scheduleSlots.length && (
              <EmptyState>No scheduled service slots are pending.</EmptyState>
            )}
          {!!scheduleSlots.length && (
            <Table>
              <thead>
                <tr>
                  <th>Deliverable</th>
                  <th>Due</th>
                  <th>Period</th>
                  <th>Client or project</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {scheduleSlots.map((slot) => (
                  <tr key={slot.id}>
                    <td>{slot.name}</td>
                    <td>{new Date(slot.dueAt).toLocaleDateString()}</td>
                    <td>{slot.periodKey}</td>
                    <td>{scopeName(slot)}</td>
                    <td>
                      <Button
                        variant="secondary"
                        type="button"
                        onClick={() => {
                          const key = scopeKey(slot);
                          if (!fixedScope) {
                            setFilter(key);
                            setScopeId(key);
                          }
                          setInitialValues({
                            serviceId: slot.serviceId,
                            serviceDeliverableId: slot.deliverableId,
                            servicePeriodKey: slot.periodKey,
                            serviceScheduleSlotId: slot.id,
                          });
                          setCreating(true);
                        }}
                      >
                        Log work
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {(serviceSlots.data?.total ?? 0) > 25 && (
            <Pagination
              page={serviceSlots.data.page}
              pages={Math.ceil(
                serviceSlots.data.total / serviceSlots.data.pageSize,
              )}
              onPageChange={setSchedulePage}
              label="Scheduled service work pages"
            />
          )}
        </Card>
      )}
      {collection === 'work' &&
        !filterScope?.projectId &&
        can(user, 'workTracker', 'scorecard.view') && (
          <ScorecardsPanel
            clientId={filterScope?.clientId}
            user={user}
            refresh={refresh}
          />
        )}
      {collection === 'tasks' && (
        <FilterToolbar>
          <div className="flex flex-wrap items-end gap-3">
            <SearchInput
              aria-label="Search tasks"
              value={taskQuery}
              onChange={(event) => {
                setListPage(1);
                setTaskQuery(event.target.value);
              }}
              placeholder="Search tasks"
              className="max-w-sm"
            />
            <FilterSelect
              label="Status"
              value={taskStatus}
              onChange={(event) => {
                setListPage(1);
                setTaskStatus(event.target.value);
              }}
            >
              <option value="">All statuses</option>
              {['todo', 'in_progress', 'blocked', 'done'].map((value) => (
                <option key={value} value={value}>
                  {humanize(value)}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect
              label="Priority"
              value={taskPriority}
              onChange={(event) => {
                setListPage(1);
                setTaskPriority(event.target.value);
              }}
            >
              <option value="">All priorities</option>
              {['low', 'normal', 'high', 'urgent'].map((value) => (
                <option key={value} value={value}>
                  {humanize(value)}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect
              label="Assignee"
              value={taskAssignee}
              onChange={(event) => {
                setListPage(1);
                setTaskAssignee(event.target.value);
              }}
            >
              <option value="">All assignees</option>
              {user?.id && (
                <option value={user.id}>My tasks ({user.name})</option>
              )}
              {(records.data?.assignees ?? [])
                .filter(({ id }) => id !== user?.id)
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </FilterSelect>
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <Input
                type="checkbox"
                checked={overdueOnly}
                onChange={(event) => {
                  setListPage(1);
                  setOverdueOnly(event.target.checked);
                }}
              />
              Overdue only
            </label>
            <FilterSelect
              label="View"
              value={taskView}
              onChange={(event) => setTaskView(event.target.value)}
            >
              <option value="list">List</option>
              <option value="board">Board</option>
            </FilterSelect>
          </div>
        </FilterToolbar>
      )}
      {collection === 'work' && (
        <FilterToolbar>
          <div className="flex flex-wrap items-end gap-3">
            <FilterSelect
              label="Status"
              value={workStatus}
              onChange={(event) => {
                setListPage(1);
                setWorkStatus(event.target.value);
              }}
            >
              <option value="">All statuses</option>
              {['draft', 'delivered', 'void'].map((value) => (
                <option key={value} value={value}>
                  {humanize(value)}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect
              label="Service"
              value={workService}
              onChange={(event) => {
                setListPage(1);
                setWorkService(event.target.value);
              }}
            >
              <option value="">All services</option>
              {(records.data?.services ?? []).map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </FilterSelect>
          </div>
        </FilterToolbar>
      )}
      {['tasks', 'work'].includes(collection) && records.data?.summary && (
        <section
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
          aria-label={
            collection === 'tasks' ? 'Task totals' : 'Delivery totals'
          }
        >
          {collection === 'tasks' ? (
            <>
              <StatCard
                label="Matching tasks"
                value={records.data.summary.total}
                icon={ClipboardList}
                tone="primary"
                note="Search, assignee, priority and scope applied; status and overdue filters are excluded"
              />
              <StatCard
                label="Open tasks"
                value={records.data.summary.open}
                icon={Clock3}
                tone="info"
              />
              <StatCard
                label="Blocked"
                value={records.data.summary.blocked}
                icon={TriangleAlert}
                tone="danger"
              />
              <StatCard
                label="Overdue"
                value={records.data.summary.overdue}
                icon={TriangleAlert}
                tone="warning"
              />
            </>
          ) : (
            <>
              <StatCard
                label="Matching work entries"
                value={records.data.summary.total}
                icon={ClipboardList}
                tone="primary"
                note="All matching records; the status filter is excluded"
              />
              <StatCard
                label="Delivered"
                value={records.data.summary.delivered}
                icon={ClipboardList}
                tone="success"
              />
              <StatCard
                label="Draft entries"
                value={records.data.summary.draft}
                icon={CircleDashed}
                tone="warning"
              />
              <StatCard
                label="Void"
                value={records.data.summary.void}
                icon={TriangleAlert}
                tone="danger"
              />
            </>
          )}
        </section>
      )}
      {collection !== 'tasks' && (
        <LoadState
          resource={listResource}
          empty={'No ' + labels[collection].toLowerCase() + ' records to show.'}
        />
      )}
      {collection === 'tasks' && (
        <LoadState resource={listResource} empty="No tasks to show." />
      )}
      {collection === 'tasks' &&
        filterScope &&
        can(user, 'tasks', 'time.view_all') && (
          <TaskTimeSummaryPanel scope={filterScope} />
        )}
      {collection !== 'tasks' && !!visibleRecords?.length && (
        <Card
          title={`${labels[collection]} · ${totalRecords}`}
          action={
            collection === 'work' ? (
              <TableDensityToggle value={density} onChange={setDensity} />
            ) : undefined
          }
          className="shadow-sm"
        >
          <Table density={collection === 'work' ? density : 'comfortable'}>
            <thead>
              <tr>
                <th scope="col">Name</th>
                {!fixedScope && <th scope="col">Client or project</th>}
                {preset.columns.map((key) => (
                  <th key={key} scope="col">
                    {columnLabels[key] ?? humanize(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRecords.map((row) => (
                <tr
                  key={row.id}
                  className={
                    selection === row.id ? 'bg-primary-soft' : undefined
                  }
                >
                  <td>
                    <Button
                      variant="quiet"
                      type="button"
                      onClick={() => open(row.id)}
                    >
                      {row.name}
                    </Button>
                  </td>
                  {!fixedScope && <td>{scopeName(row)}</td>}
                  {preset.columns.map((key) => (
                    <td key={key}>{display(row[key], key)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {collection === 'tasks' &&
        recordRows.length > 0 &&
        (() => {
          const visible = recordRows;
          return taskView === 'board' ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {['todo', 'in_progress', 'blocked', 'done'].map((status) => (
                <Card
                  key={status}
                  title={`${humanize(status)} (${visible.filter((item) => item.status === status).length})`}
                  className="h-full shadow-sm"
                >
                  <div className="grid content-start gap-2">
                    {visible
                      .filter((item) => item.status === status)
                      .map((row) => (
                        <button
                          key={row.id}
                          className="rounded-lg border border-border p-3 text-left hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
                          onClick={() => open(row.id)}
                        >
                          <strong>{row.name}</strong>
                          <span className="block text-xs text-secondary">
                            {row.priority} ·{' '}
                            {row.dueAt
                              ? new Date(row.dueAt).toLocaleDateString()
                              : 'No deadline'}
                          </span>
                          {row.overdue && <Badge tone="danger">Overdue</Badge>}
                        </button>
                      ))}
                  </div>
                </Card>
              ))}
            </div>
          ) : (
            <Card
              title={`Tasks · ${totalRecords}`}
              action={
                <TableDensityToggle value={density} onChange={setDensity} />
              }
              className="shadow-sm"
            >
              <Table density={density}>
                <thead>
                  <tr>
                    <th>Task</th>
                    <th>Status</th>
                    <th>Priority</th>
                    <th>Deadline</th>
                    <th>Assignee</th>
                    <th>State</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <Button
                          variant="quiet"
                          type="button"
                          onClick={() => open(row.id)}
                        >
                          {row.name}
                        </Button>
                      </td>
                      <td>{humanize(row.status)}</td>
                      <td>{humanize(row.priority)}</td>
                      <td>
                        {row.dueAt
                          ? new Date(row.dueAt).toLocaleDateString()
                          : '—'}
                      </td>
                      <td>{display(row.assigneeId, 'assigneeId')}</td>
                      <td>
                        {row.overdue ? (
                          <Badge tone="danger">Overdue</Badge>
                        ) : row.status === 'blocked' ? (
                          <Badge tone="warning">Blocked</Badge>
                        ) : (
                          ''
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          );
        })()}
      {pagedList && totalRecords > 0 && (
        <Pagination
          page={listPage}
          pages={Math.ceil(totalRecords / 25)}
          onPageChange={setListPage}
          label={labels[collection] + ' pages'}
        />
      )}
      <Notice error={selected.error} />
      {selected.pending && <Notice>Loading details…</Notice>}
      {selected.data && ['tasks', 'work'].includes(collection) && (
        <SideDrawer title={selected.data.name} open onClose={() => open(null)}>
          <RecordDetails
            key={selected.data.id}
            collection={collection}
            record={selected.data}
            user={user}
            refresh={refresh}
            clear={() => open(null)}
            extras={extras}
          />
        </SideDrawer>
      )}
      {selected.data && !['tasks', 'work'].includes(collection) && (
        <RecordDetails
          key={selected.data.id}
          collection={collection}
          record={selected.data}
          user={user}
          refresh={refresh}
          clear={() => open(null)}
          extras={extras}
        />
      )}
      {fixedScope && !records.data && !records.pending && !records.error && (
        <EmptyState>Choose a record to view details.</EmptyState>
      )}
    </div>
  );
}
