import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api/client.js';
import {
  AlertCircle,
  ArrowDownUp,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  ClipboardList,
  Filter,
  List,
  LayoutGrid,
  Plus,
  RefreshCw,
  TriangleAlert,
  UserRound,
} from 'lucide-react';
import {
  Button,
  Card,
  CountTabs,
  EmptyState,
  FilterSelect,
  InitialsAvatar,
  KpiCard,
  Notice,
  PageHeading,
  Pagination,
  SearchInput,
  SideDrawer,
  Skeleton,
  StatusPill,
  Table,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { TaskForm } from '../operations/TaskForm.jsx';
import { humanize } from '../operations/definitions.js';
import { showDate } from '../operations/shared.jsx';
import { PriorityPill } from './PriorityPill.jsx';
import { TaskDetailDrawer } from './TaskDetailDrawer.jsx';

const tabDefinitions = [
  ['all', 'All tasks'],
  ['mine', 'My tasks'],
  ['created', 'Created by me'],
  ['due_today', 'Due today'],
  ['upcoming', 'Upcoming'],
  ['overdue', 'Overdue'],
  ['recurring', 'Recurring'],
  ['completed', 'Completed'],
];

const statusTone = {
  todo: 'neutral',
  in_progress: 'info',
  blocked: 'danger',
  done: 'success',
};

const localDayKey = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function monthGrid(cursor) {
  const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
}

function dateQuery(date) {
  const value = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  return value.toISOString();
}

function ViewSwitch({ value, onChange }) {
  const choices = [
    { value: 'list', label: 'List', icon: List },
    { value: 'board', label: 'Board', icon: LayoutGrid },
    { value: 'calendar', label: 'Calendar', icon: CalendarDays },
  ];
  return (
    <div
      className="inline-flex h-10 items-center gap-1 rounded-xl border border-border bg-card p-1"
      role="group"
      aria-label="Task view"
    >
      {choices.map(({ value: choice, label, icon: Icon }) => (
        <button
          key={choice}
          aria-pressed={value === choice}
          className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-primary ${value === choice ? 'bg-accent text-sidebar-active-text shadow-sm' : 'text-text-secondary hover:bg-page'}`}
          onClick={() => onChange(choice)}
          type="button"
        >
          <Icon size={14} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}

function TaskPagination({ page, pages, onChange }) {
  const visible = new Set(
    [1, pages, page - 1, page, page + 1].filter(
      (value) => value >= 1 && value <= pages,
    ),
  );
  const numbers = [...visible].sort((left, right) => left - right);
  return (
    <nav aria-label="Task pages" className="flex items-center gap-1">
      <Button
        aria-label="Previous page"
        icon={ChevronLeft}
        variant="ghost"
        className="min-h-8 px-2"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        type="button"
      />
      {numbers.map((number, index) => (
        <span className="contents" key={number}>
          {index > 0 && number - numbers[index - 1] > 1 && (
            <span className="px-1 text-muted" aria-hidden="true">
              …
            </span>
          )}
          <button
            aria-current={page === number ? 'page' : undefined}
            className={`grid size-8 place-items-center rounded-lg text-xs font-medium focus-visible:outline-2 focus-visible:outline-primary ${page === number ? 'bg-primary text-white' : 'text-text-secondary hover:bg-primary-soft hover:text-primary'}`}
            onClick={() => onChange(number)}
            type="button"
          >
            {number}
          </button>
        </span>
      ))}
      <Button
        aria-label="Next page"
        icon={ChevronRight}
        variant="ghost"
        className="min-h-8 px-2"
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
        type="button"
      />
    </nav>
  );
}

function TaskCalendar({ tasks, cursor, onCursorChange, onOpen }) {
  const [selectedDay, setSelectedDay] = useState('');
  const today = localDayKey(new Date());
  const cells = useMemo(() => monthGrid(cursor), [cursor]);
  const byDay = useMemo(() => {
    const groups = new Map();
    for (const task of tasks) {
      if (!task.dueAt) continue;
      const key = localDayKey(new Date(task.dueAt));
      groups.set(key, [...(groups.get(key) ?? []), task]);
    }
    return groups;
  }, [tasks]);
  const selectedTasks = byDay.get(selectedDay) ?? [];
  const label = new Intl.DateTimeFormat(undefined, {
    month: 'long',
    year: 'numeric',
  }).format(cursor);

  function moveMonth(amount) {
    onCursorChange(
      new Date(cursor.getFullYear(), cursor.getMonth() + amount, 1),
    );
    setSelectedDay('');
  }

  return (
    <Card
      title="Task deadlines"
      icon={CalendarRange}
      action={
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            className="min-h-8 px-2.5 py-1 text-xs"
            onClick={() => onCursorChange(new Date())}
            type="button"
          >
            Today
          </Button>
          <Button
            aria-label="Previous month"
            icon={ChevronLeft}
            variant="ghost"
            className="min-h-8 px-2"
            onClick={() => moveMonth(-1)}
            type="button"
          />
          <Button
            aria-label="Next month"
            icon={ChevronRight}
            variant="ghost"
            className="min-h-8 px-2"
            onClick={() => moveMonth(1)}
            type="button"
          />
        </div>
      }
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="m-0 font-display text-base font-semibold">{label}</h2>
        <span className="text-xs text-muted">Deadlines only</span>
      </div>
      <div className="grid grid-cols-7 overflow-hidden rounded-xl border border-border">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => (
          <div
            key={day}
            className="border-b border-border bg-page/70 px-2 py-2 text-center text-xs font-semibold text-text-secondary"
          >
            {day}
          </div>
        ))}
        {cells.map((date) => {
          const key = localDayKey(date);
          const dayTasks = byDay.get(key) ?? [];
          const inMonth = date.getMonth() === cursor.getMonth();
          return (
            <div
              key={key}
              className={`relative min-h-24 border-b border-r border-border p-1.5 ${inMonth ? 'bg-card' : 'bg-page/50'} ${key === selectedDay ? 'ring-2 ring-inset ring-primary' : ''}`}
            >
              <button
                aria-label={`${date.toLocaleDateString()}, ${dayTasks.length} tasks due`}
                className={`mb-1 grid size-7 place-items-center rounded-full text-xs focus-visible:outline-2 focus-visible:outline-primary ${key === today ? 'bg-primary text-white' : inMonth ? 'text-text-primary hover:bg-page' : 'text-muted'}`}
                onClick={() => setSelectedDay(key === selectedDay ? '' : key)}
                type="button"
              >
                {date.getDate()}
              </button>
              <div className="grid gap-1">
                {dayTasks.slice(0, 2).map((task) => (
                  <button
                    key={task.id}
                    className={`truncate rounded-md px-1.5 py-1 text-left text-[10px] font-medium ${task.status === 'done' ? 'bg-success-soft text-success-ink' : task.status === 'blocked' ? 'bg-danger-soft text-danger-ink' : task.priority === 'urgent' || task.priority === 'high' ? 'bg-warning-soft text-warning-ink' : 'bg-primary-soft text-primary'}`}
                    onClick={() => onOpen(task.id)}
                    type="button"
                  >
                    {task.name}
                  </button>
                ))}
                {dayTasks.length > 2 && (
                  <button
                    className="text-left text-[10px] font-semibold text-primary hover:underline"
                    onClick={() => setSelectedDay(key)}
                    type="button"
                  >
                    +{dayTasks.length - 2} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {selectedDay && (
        <div
          className="mt-3 rounded-xl border border-border bg-page/60 p-3"
          aria-live="polite"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="m-0 text-sm font-semibold">
              {new Date(selectedDay + 'T12:00:00').toLocaleDateString(
                undefined,
                { dateStyle: 'full' },
              )}
            </h3>
            <Button
              variant="ghost"
              onClick={() => setSelectedDay('')}
              type="button"
            >
              Close
            </Button>
          </div>
          {selectedTasks.length ? (
            <ul className="m-0 grid gap-1.5 p-0">
              {selectedTasks.map((task) => (
                <li key={task.id}>
                  <button
                    className="w-full rounded-lg bg-card px-3 py-2 text-left text-sm hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
                    onClick={() => onOpen(task.id)}
                    type="button"
                  >
                    {task.name}{' '}
                    <span className="text-muted">
                      · {humanize(task.status)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-sm text-text-secondary">
              No task deadlines on this day.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

export function TaskDirectory({ user, extras }) {
  const [params, setParams] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const [selectedTaskIds, setSelectedTaskIds] = useState(() => new Set());
  const [bulkStatus, setBulkStatus] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMessage, setBulkMessage] = useState('');
  const [bulkError, setBulkError] = useState('');
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [priority, setPriority] = useState(params.get('priority') ?? '');
  const [assignee, setAssignee] = useState(params.get('assigneeId') ?? '');
  const [scopeFilter, setScopeFilter] = useState(params.get('scope') ?? '');
  const [sort, setSort] = useState(params.get('sort') ?? 'updated_desc');
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(() => Number(params.get('page')) || 1);
  const [pageSize, setPageSize] = useState(
    () => Number(params.get('pageSize')) || 10,
  );
  const [creating, setCreating] = useState(false);
  const [calendarCursor, setCalendarCursor] = useState(() => {
    const month = params.get('month');
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const [year, monthNumber] = month.split('-').map(Number);
      return new Date(year, monthNumber - 1, 1);
    }
    return new Date();
  });
  const [calendarRange, setCalendarRange] = useState(() =>
    monthGrid(new Date()),
  );
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const activeTab = tabDefinitions.some(
    ([value]) => value === params.get('tab'),
  )
    ? params.get('tab')
    : 'all';
  const view = ['list', 'board', 'calendar'].includes(params.get('view'))
    ? params.get('view')
    : 'list';
  const taskId = params.get('task') ?? params.get('record');
  const scopeResource = useResource('/scope-options?module=tasks', revision);
  const scopes = scopeResource.data?.scopes ?? [];
  const overviewPath =
    '/tasks/overview?timeZone=' + encodeURIComponent(timezone);
  const overview = useResource(overviewPath, revision);
  const calendarDates =
    view === 'calendar' ? monthGrid(calendarCursor) : calendarRange;
  const calendarStart = calendarDates[0];
  const calendarEnd = new Date(calendarDates.at(-1));
  calendarEnd.setDate(calendarEnd.getDate() + 1);
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(view === 'list' ? pageSize : 100),
    tab: activeTab,
    timeZone: timezone,
    sort,
  });
  if (search.trim()) query.set('search', search.trim());
  if (status) query.set('status', status);
  if (priority) query.set('priority', priority);
  if (assignee) query.set('assigneeId', assignee);
  if (scopeFilter) {
    query.set('scope', scopeFilter);
    const selected = scopes.find(
      (scope) => `${scope.clientId}:${scope.projectId ?? ''}` === scopeFilter,
    );
    if (selected?.clientId) query.set('clientId', selected.clientId);
    if (selected?.projectId) query.set('projectId', selected.projectId);
  }
  if (view === 'calendar') {
    query.set('dueFrom', dateQuery(calendarStart));
    query.set('dueTo', dateQuery(calendarEnd));
  }
  const listPath = '/tasks?' + query.toString();
  const records = useResource(listPath, revision);
  const selected = useResource(
    taskId ? `/tasks/${encodeURIComponent(taskId)}` : null,
    revision,
  );
  const tasks = Array.isArray(records.data?.items) ? records.data.items : [];
  const total = records.data?.total ?? 0;
  const assignees = records.data?.assignees ?? [];
  const assigneeNames = new Map(assignees.map((item) => [item.id, item.name]));

  function updateParams(nextValues) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(nextValues)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next);
  }

  function selectTab(value) {
    setPage(1);
    setSelectedTaskIds(new Set());
    updateParams({ tab: value === 'all' ? '' : value, page: '' });
  }

  function selectView(value) {
    setPage(1);
    setSelectedTaskIds(new Set());
    updateParams({ view: value === 'list' ? '' : value, page: '' });
  }

  function openTask(id) {
    updateParams({ task: id, record: '' });
  }

  function closeTask() {
    updateParams({ task: '', record: '' });
    setRevision((value) => value + 1);
  }

  function setFilter(setter, key, value) {
    setter(value);
    setPage(1);
    setSelectedTaskIds(new Set());
    updateParams({ [key]: value, page: '' });
  }

  function changePage(value) {
    setPage(value);
    setSelectedTaskIds(new Set());
    updateParams({ page: value === 1 ? '' : String(value) });
  }

  function changePageSize(value) {
    setPageSize(value);
    setPage(1);
    setSelectedTaskIds(new Set());
    updateParams({ pageSize: value === 10 ? '' : String(value), page: '' });
  }

  function changeMonth(value) {
    setCalendarCursor(value);
    const month = `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`;
    updateParams({ month });
  }

  async function applyBulkStatus() {
    if (!bulkStatus || selectedTaskIds.size === 0) return;
    setBulkBusy(true);
    setBulkError('');
    setBulkMessage('');
    const results = await Promise.allSettled(
      [...selectedTaskIds].map((id) =>
        api.patch(`/tasks/${id}`, { status: bulkStatus }),
      ),
    );
    const failed = results.filter(
      (result) => result.status === 'rejected',
    ).length;
    setBulkBusy(false);
    setSelectedTaskIds(new Set());
    setBulkStatus('');
    setRevision((value) => value + 1);
    if (failed)
      setBulkError(
        `${failed} selected task${failed === 1 ? '' : 's'} could not be updated. Check the tasks and your access, then retry.`,
      );
    else setBulkMessage('Selected tasks updated.');
  }

  const counts = overview.data?.counts ?? {};
  const tabCounts = overview.data?.tabs ?? {};
  const statCards = [
    ['Total open', counts.totalOpen, ClipboardList, 'primary'],
    ['Assigned to me', counts.assignedToMe, UserRound, 'info'],
    ['Due today', counts.dueToday, CalendarDays, 'gold'],
    ['Due this week', counts.dueThisWeek, CalendarRange, 'warning'],
    ['Overdue', counts.overdue, TriangleAlert, 'danger'],
    ['Blocked', counts.blocked, AlertCircle, 'danger'],
    ['Awaiting review', counts.awaitingReview, CircleDashed, 'purple'],
    ['Completed', counts.completed, CheckCircle2, 'success'],
  ];

  return (
    <div className="grid content-start gap-4">
      <PageHeading
        title="Task Management"
        description="Plan assignments, track completion and review logged effort."
        action={
          can(user, 'tasks', 'create') ? (
            <Button onClick={() => setCreating(true)} icon={Plus}>
              New task
            </Button>
          ) : null
        }
      />
      <Notice error={scopeResource.error || overview.error} />
      {overview.pending ? (
        <div
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
          aria-label="Loading task metrics"
          role="status"
        >
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-24 rounded-2xl" />
          ))}
        </div>
      ) : (
        <section
          className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-4"
          aria-label="Task summary"
        >
          {statCards.map(([label, value, icon, tone]) => (
            <KpiCard
              key={label}
              label={label}
              value={value ?? (label === 'Awaiting review' ? '—' : 0)}
              icon={icon}
              tone={tone}
            />
          ))}
        </section>
      )}
      <Card className="p-3 sm:p-4">
        <CountTabs
          label="Task filters"
          value={activeTab}
          onChange={selectTab}
          tabs={tabDefinitions.map(([value, label]) => ({
            value,
            label,
            count: tabCounts[value],
          }))}
        />
      </Card>
      <Card className="grid gap-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-2.5">
          <SearchInput
            aria-label="Search tasks"
            placeholder="Search tasks…"
            value={search}
            onChange={(event) =>
              setFilter(setSearch, 'search', event.target.value)
            }
            className="min-w-56 max-w-md"
          />
          <FilterSelect
            label="Status"
            value={status}
            onChange={(event) =>
              setFilter(setStatus, 'status', event.target.value)
            }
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
            value={priority}
            onChange={(event) =>
              setFilter(setPriority, 'priority', event.target.value)
            }
          >
            <option value="">All priorities</option>
            {['urgent', 'high', 'normal', 'low'].map((value) => (
              <option key={value} value={value}>
                {humanize(value)}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect
            label="Assignee"
            value={assignee}
            onChange={(event) =>
              setFilter(setAssignee, 'assigneeId', event.target.value)
            }
          >
            <option value="">All assignees</option>
            {user?.id && <option value={user.id}>Me · {user.name}</option>}
            {assignees
              .filter((item) => item.id !== user?.id)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
          </FilterSelect>
          <Button
            variant={showFilters ? 'primary' : 'secondary'}
            icon={Filter}
            onClick={() => setShowFilters((value) => !value)}
            type="button"
          >
            Filters
          </Button>
          <FilterSelect
            label="Sort"
            value={sort}
            onChange={(event) => {
              setSort(event.target.value);
              setPage(1);
              updateParams({ sort: event.target.value, page: '' });
            }}
          >
            <option value="updated_desc">Recently updated</option>
            <option value="due_asc">Due date, earliest</option>
            <option value="due_desc">Due date, latest</option>
            <option value="name_asc">Task name, A–Z</option>
          </FilterSelect>
          <div className="ml-auto">
            <ViewSwitch value={view} onChange={selectView} />
          </div>
        </div>
        {showFilters && (
          <div className="flex flex-wrap items-end gap-2.5 border-t border-border pt-3">
            <FilterSelect
              label="Client or project"
              value={scopeFilter}
              onChange={(event) => {
                setScopeFilter(event.target.value);
                setPage(1);
                setSelectedTaskIds(new Set());
                const selected = scopes.find(
                  (scope) =>
                    `${scope.clientId}:${scope.projectId ?? ''}` ===
                    event.target.value,
                );
                updateParams({
                  scope: event.target.value,
                  clientId: selected?.clientId ?? '',
                  projectId: selected?.projectId ?? '',
                  page: '',
                });
              }}
            >
              <option value="">All authorized scope</option>
              {scopes.map((scope) => (
                <option
                  key={`${scope.clientId}:${scope.projectId ?? ''}`}
                  value={`${scope.clientId}:${scope.projectId ?? ''}`}
                >
                  {scope.label}
                </option>
              ))}
            </FilterSelect>
            <Button
              variant="ghost"
              onClick={() => {
                setScopeFilter('');
                setSearch('');
                setStatus('');
                setPriority('');
                setAssignee('');
                setSort('updated_desc');
                setPage(1);
                setPageSize(10);
                setSelectedTaskIds(new Set());
                updateParams({
                  search: '',
                  status: '',
                  priority: '',
                  assigneeId: '',
                  scope: '',
                  clientId: '',
                  projectId: '',
                  sort: '',
                  page: '',
                  pageSize: '',
                });
              }}
              type="button"
            >
              Clear filters
            </Button>
          </div>
        )}
      </Card>

      {records.error && <Notice error={records.error} />}
      {bulkMessage && <Notice>{bulkMessage}</Notice>}
      {bulkError && <Notice error={bulkError} />}
      {records.pending && (
        <Card title="Loading tasks">
          <div className="grid gap-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        </Card>
      )}
      {!records.pending && !records.error && tasks.length === 0 && (
        <EmptyState
          icon={ClipboardList}
          action={
            can(user, 'tasks', 'create') ? (
              <Button onClick={() => setCreating(true)}>New task</Button>
            ) : undefined
          }
        >
          No tasks match this view and filter set.
        </EmptyState>
      )}
      {!records.pending && tasks.length > 0 && view === 'list' && (
        <Card
          title={`Tasks · ${total}`}
          icon={ClipboardList}
          action={
            <Button
              icon={RefreshCw}
              variant="ghost"
              onClick={() => setRevision((value) => value + 1)}
              type="button"
            >
              Refresh
            </Button>
          }
        >
          {selectedTaskIds.size > 0 && (
            <div className="mb-3 flex flex-wrap items-end gap-2 rounded-xl border border-border bg-page/60 p-3">
              <p className="m-0 mr-auto self-center text-sm font-medium text-text-primary">
                {selectedTaskIds.size} task
                {selectedTaskIds.size === 1 ? '' : 's'} selected on this page
              </p>
              {can(user, 'tasks', 'edit') && (
                <>
                  <FilterSelect
                    label="Set selected status"
                    value={bulkStatus}
                    onChange={(event) => setBulkStatus(event.target.value)}
                  >
                    <option value="">Choose status</option>
                    {['todo', 'in_progress', 'blocked', 'done'].map((value) => (
                      <option key={value} value={value}>
                        {humanize(value)}
                      </option>
                    ))}
                  </FilterSelect>
                  <Button
                    type="button"
                    disabled={!bulkStatus || bulkBusy}
                    loading={bulkBusy}
                    onClick={() => void applyBulkStatus()}
                  >
                    Apply to selected
                  </Button>
                </>
              )}
              <Button
                variant="ghost"
                type="button"
                onClick={() => setSelectedTaskIds(new Set())}
              >
                Clear selection
              </Button>
            </div>
          )}
          <Table density="compact" className="min-w-[900px]">
            <thead>
              <tr>
                <th scope="col" className="w-10">
                  <input
                    type="checkbox"
                    aria-label="Select all tasks on this page"
                    checked={
                      tasks.length > 0 &&
                      tasks.every((task) => selectedTaskIds.has(task.id))
                    }
                    onChange={(event) =>
                      setSelectedTaskIds((current) => {
                        const next = new Set(current);
                        for (const task of tasks) {
                          if (event.target.checked) next.add(task.id);
                          else next.delete(task.id);
                        }
                        return next;
                      })
                    }
                  />
                </th>
                <th>Task</th>
                <th>Client / Project</th>
                <th>Priority</th>
                <th>Due date</th>
                <th>Assignee</th>
                <th>Status</th>
                <th className="w-20">Actions</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => {
                const scope = scopes.find(
                  (item) =>
                    String(item.clientId) === String(task.clientId) &&
                    String(item.projectId ?? '') ===
                      String(task.projectId ?? ''),
                );
                const isOverdue = task.overdue;
                return (
                  <tr
                    key={task.id}
                    className={`${selectedTaskIds.has(task.id) ? 'bg-primary-soft/30' : ''} hover:bg-primary-soft/30`}
                    onDoubleClick={() => openTask(task.id)}
                  >
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${task.name}`}
                        checked={selectedTaskIds.has(task.id)}
                        onChange={(event) =>
                          setSelectedTaskIds((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(task.id);
                            else next.delete(task.id);
                            return next;
                          })
                        }
                        onClick={(event) => event.stopPropagation()}
                      />
                    </td>
                    <td>
                      <button
                        className="text-left font-medium text-text-primary hover:text-primary focus-visible:outline-2 focus-visible:outline-primary"
                        onClick={() => openTask(task.id)}
                        type="button"
                      >
                        {task.name}
                        <span className="mt-0.5 block text-xs text-muted">
                          {task.code}
                        </span>
                      </button>
                    </td>
                    <td>
                      <span className="block font-medium">
                        {scope?.label
                          ?.replace(/^Project · /, '')
                          .split(' / ')[0] ?? 'Assigned client'}
                      </span>
                      <span className="block text-xs text-text-secondary">
                        {task.projectId
                          ? (scope?.label?.split(' / ').slice(1).join(' / ') ??
                            'Project')
                          : task.serviceId
                            ? 'Service work'
                            : 'No project'}
                      </span>
                    </td>
                    <td>
                      <PriorityPill priority={task.priority} />
                    </td>
                    <td
                      className={
                        isOverdue
                          ? 'font-semibold text-danger'
                          : 'text-text-secondary'
                      }
                    >
                      {task.dueAt ? showDate(task.dueAt) : 'No deadline'}
                    </td>
                    <td>
                      {task.assigneeId ? (
                        <span className="inline-flex items-center gap-2">
                          <InitialsAvatar
                            name={assigneeNames.get(task.assigneeId) ?? 'Staff'}
                            size="xs"
                          />
                          {assigneeNames.get(task.assigneeId) ?? 'Assigned'}
                        </span>
                      ) : (
                        <span className="text-muted">Unassigned</span>
                      )}
                    </td>
                    <td>
                      <StatusPill
                        status={task.status}
                        tone={statusTone[task.status]}
                      >
                        {humanize(task.status)}
                      </StatusPill>
                    </td>
                    <td>
                      <Button
                        aria-label={`Open ${task.name} actions`}
                        icon={ChevronRight}
                        variant="ghost"
                        className="min-h-8 px-2"
                        onClick={() => openTask(task.id)}
                        type="button"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-xs text-text-secondary">
              Showing {(page - 1) * pageSize + 1}–
              {Math.min(page * pageSize, total)} of {total} tasks
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-text-secondary">
                Rows per page{' '}
                <FilterSelect
                  label="Rows per page"
                  value={String(pageSize)}
                  onChange={(event) => {
                    changePageSize(Number(event.target.value));
                  }}
                >
                  <option value="10">10</option>
                  <option value="25">25</option>
                  <option value="50">50</option>
                </FilterSelect>
              </label>
              <TaskPagination
                page={page}
                pages={Math.max(1, Math.ceil(total / pageSize))}
                onChange={changePage}
              />
            </div>
          </div>
        </Card>
      )}
      {!records.pending && tasks.length > 0 && view === 'board' && (
        <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
          {['todo', 'in_progress', 'blocked', 'done'].map((taskStatus) => {
            const items = tasks.filter((task) => task.status === taskStatus);
            return (
              <Card
                key={taskStatus}
                title={`${humanize(taskStatus)} · ${records.data?.summary?.[{ todo: 'todo', in_progress: 'inProgress', blocked: 'blocked', done: 'done' }[taskStatus]] ?? items.length}`}
                className="min-h-52"
              >
                {items.length ? (
                  <div className="grid gap-2">
                    {items.map((task) => (
                      <button
                        key={task.id}
                        className="grid gap-2 rounded-xl border border-border bg-card p-3 text-left shadow-sm hover:border-primary/40 hover:bg-primary-soft/20 focus-visible:outline-2 focus-visible:outline-primary"
                        onClick={() => openTask(task.id)}
                        type="button"
                      >
                        <span className="flex items-start justify-between gap-2">
                          <strong className="text-sm">{task.name}</strong>
                          <PriorityPill priority={task.priority} />
                        </span>
                        <span className="flex items-center justify-between gap-2 text-xs text-text-secondary">
                          <span>{task.code}</span>
                          <span>
                            {task.dueAt ? showDate(task.dueAt) : 'No deadline'}
                          </span>
                        </span>
                        <span className="flex items-center gap-2 text-xs">
                          <InitialsAvatar
                            name={
                              assigneeNames.get(task.assigneeId) ?? 'Unassigned'
                            }
                            size="xs"
                          />
                          {assigneeNames.get(task.assigneeId) ?? 'Unassigned'}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <EmptyState compact>
                    No tasks in this status on this page.
                  </EmptyState>
                )}
              </Card>
            );
          })}
          <div className="md:col-span-2 2xl:col-span-4">
            <TaskPagination
              page={page}
              pages={Math.max(1, Math.ceil(total / 100))}
              onChange={changePage}
            />
          </div>
        </div>
      )}
      {!records.pending && tasks.length > 0 && view === 'calendar' && (
        <>
          <TaskCalendar
            tasks={tasks}
            cursor={calendarCursor}
            onCursorChange={(next) => {
              changeMonth(next);
              setCalendarRange(monthGrid(next));
            }}
            onOpen={openTask}
          />
          {total > tasks.length && (
            <Notice>
              Showing the first {tasks.length} matching deadlines for this
              month. Narrow the filters to see more.
            </Notice>
          )}
        </>
      )}

      {creating && (
        <TaskForm
          key="task-create"
          scopeOptions={scopes}
          user={user}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setRevision((value) => value + 1);
            openTask(id);
          }}
        />
      )}
      <Notice error={selected.error} />
      {taskId && selected.pending && (
        <SideDrawer title="Loading task" open onClose={closeTask} trapFocus>
          <div role="status" className="grid gap-3">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        </SideDrawer>
      )}
      {taskId && selected.error && !selected.data && !selected.pending && (
        <SideDrawer
          title="Task details unavailable"
          open
          onClose={closeTask}
          trapFocus
        >
          <div className="grid gap-4">
            <Notice error={selected.error} />
            <div className="flex flex-wrap gap-2">
              <Button
                icon={RefreshCw}
                onClick={() => setRevision((value) => value + 1)}
                type="button"
              >
                Retry
              </Button>
              <Button variant="secondary" onClick={closeTask} type="button">
                Close
              </Button>
            </div>
          </div>
        </SideDrawer>
      )}
      {selected.data && (
        <SideDrawer
          title="Task details"
          open
          onClose={closeTask}
          width="max-w-xl"
          trapFocus
        >
          <TaskDetailDrawer
            key={selected.data.id}
            record={selected.data}
            user={user}
            refresh={() => setRevision((value) => value + 1)}
            close={closeTask}
            extras={extras}
          />
        </SideDrawer>
      )}
    </div>
  );
}
