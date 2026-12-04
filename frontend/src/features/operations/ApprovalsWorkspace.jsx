import api from '../../api/client.js';
import { useSearchParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Notice,
  PageHeading,
  Pagination,
  SearchInput,
  Select,
  SideDrawer,
  Skeleton,
  StatCard,
  Table,
  Tabs,
  Textarea,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { ApprovalActions } from './Workflows.jsx';
import { RecordDetails } from './Records.jsx';
import { humanize } from './definitions.js';
import { ActionNotice, showDate, useAction } from './shared.jsx';
import {
  AlertTriangle,
  Check,
  Clock3,
  FileCheck2,
  Pencil,
  X,
} from 'lucide-react';

const stages = [
  { value: '', label: 'All approvals' },
  { value: 'assigned_me', label: 'Assigned to me' },
  { value: 'submitted_by_me', label: 'Submitted by me' },
  { value: 'pending', label: 'Pending' },
  { value: 'completed', label: 'Completed' },
  { value: 'draft', label: 'Drafts' },
  { value: 'archived', label: 'Archived' },
];
const tones = {
  approved: 'success',
  pending_internal: 'warning',
  pending_client: 'warning',
  changes_requested: 'info',
  rejected: 'danger',
  draft: 'neutral',
};

function ApprovalForm({ scopes, close, onCreated, refresh, initialRecord }) {
  const [scopeKey, setScopeKey] = useState(
    initialRecord
      ? `${initialRecord.clientId}:${initialRecord.projectId ?? ''}`
      : '',
  );
  const scope = scopes.data?.scopes?.find(
    (item) => `${item.clientId}:${item.projectId ?? ''}` === scopeKey,
  );
  const options = useResource(
    scope
      ? `/scope-options?module=approvals&clientId=${scope.clientId}${scope.projectId ? `&projectId=${scope.projectId}` : ''}`
      : null,
  );
  const files = useResource(
    scope
      ? `/files?clientId=${scope.clientId}${scope.projectId ? `&projectId=${scope.projectId}` : ''}`
      : null,
  );
  const [reviewMode, setReviewMode] = useState(
    initialRecord?.reviewMode ?? 'single',
  );
  const [reviewerIds, setReviewerIds] = useState(
    (initialRecord?.reviewerIds ?? []).map(String),
  );
  const [checklist, setChecklist] = useState(initialRecord?.checklist ?? []);
  const [newChecklistItem, setNewChecklistItem] = useState('');
  const action = useAction(refresh);

  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const draft = event.nativeEvent.submitter?.value === 'draft';
    const body = {
      clientId: scope.clientId,
      projectId: scope.projectId ?? null,
      name: String(form.get('name') ?? '').trim(),
      description: String(form.get('description') ?? '').trim(),
      approvalType: form.get('approvalType'),
      priority: form.get('priority'),
      dueAt: form.get('dueAt')
        ? new Date(form.get('dueAt')).toISOString()
        : null,
      fileId: form.get('fileId') || null,
      attachmentIds: form.getAll('attachmentIds').filter(Boolean),
      reviewerIds,
      reviewMode,
      clientRequired: form.get('clientRequired') === 'on',
      instructions: String(form.get('instructions') ?? '').trim(),
      checklist,
      internalNotes: String(form.get('internalNotes') ?? '').trim(),
      draft,
    };
    void action.run(
      async () => {
        if (!initialRecord) return api.post('/approvals', body);
        await api.patch(`/approvals/${initialRecord.id}`, {
          ...body,
          draft: true,
        });
        return draft
          ? { data: { id: initialRecord.id } }
          : api.post(`/approvals/${initialRecord.id}/submit`);
      },
      draft ? 'Approval draft saved.' : 'Approval submitted for review.',
      ({ data }) => onCreated(data.id),
    );
  }
  function addChecklistItem() {
    const label = newChecklistItem.trim();
    if (!label) return;
    setChecklist((items) => [...items, { label, complete: false }]);
    setNewChecklistItem('');
  }
  return (
    <form onSubmit={submit} className="grid gap-4">
      <section className="grid gap-3 rounded-xl border border-border bg-card p-4">
        <h3 className="m-0 font-display text-base font-semibold">
          Approval details
        </h3>
        <Field label="Client or project" required>
          <Select
            value={scopeKey}
            onChange={(event) => setScopeKey(event.target.value)}
            required
          >
            <option value="">Choose a client or project</option>
            {(scopes.data?.scopes ?? []).map((item) => (
              <option
                key={`${item.clientId}:${item.projectId ?? ''}`}
                value={`${item.clientId}:${item.projectId ?? ''}`}
              >
                {item.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Approval title" required>
            <Input
              name="name"
              required
              maxLength={120}
              defaultValue={initialRecord?.name ?? ''}
            />
          </Field>
          <Field label="Approval type" required>
            <Select
              name="approvalType"
              defaultValue={initialRecord?.approvalType ?? 'other'}
            >
              {['design', 'content', 'document', 'work', 'other'].map(
                (item) => (
                  <option key={item} value={item}>
                    {humanize(item)}
                  </option>
                ),
              )}
            </Select>
          </Field>
          <Field label="Linked file or document">
            <Select name="fileId" defaultValue={initialRecord?.fileId ?? ''}>
              <option value="">None</option>
              {(files.data?.items ?? files.data ?? []).map((file) => (
                <option key={file.id} value={file.id}>
                  {file.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" required>
            <Select
              name="priority"
              defaultValue={initialRecord?.priority ?? 'normal'}
            >
              {['low', 'normal', 'high', 'urgent'].map((item) => (
                <option key={item} value={item}>
                  {humanize(item)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Due date">
            <Input
              name="dueAt"
              type="datetime-local"
              defaultValue={
                initialRecord?.dueAt
                  ? new Date(initialRecord.dueAt).toISOString().slice(0, 16)
                  : ''
              }
            />
          </Field>
          <label className="flex min-h-10 items-center gap-2 text-sm sm:pt-6">
            <Input
              name="clientRequired"
              type="checkbox"
              defaultChecked={initialRecord?.clientRequired ?? false}
            />{' '}
            Client approval required
          </label>
        </div>
        <Field label="Description" required>
          <Textarea
            name="description"
            rows={3}
            maxLength={4000}
            required
            defaultValue={initialRecord?.description ?? ''}
          />
        </Field>
      </section>
      <section className="grid gap-3 rounded-xl border border-border bg-card p-4">
        <h3 className="m-0 font-display text-base font-semibold">
          Review configuration
        </h3>
        <Field label="Review mode" required>
          <Select
            value={reviewMode}
            onChange={(event) => {
              setReviewMode(event.target.value);
              setReviewerIds([]);
            }}
          >
            <option value="single">Single reviewer</option>
            <option value="sequential">Sequential review</option>
            <option value="parallel">Parallel review</option>
          </Select>
        </Field>
        <Field
          label="Reviewers"
          hint={
            reviewMode === 'sequential'
              ? 'Reviewers act in the order selected.'
              : reviewMode === 'parallel'
                ? 'Every reviewer must approve before the internal stage completes.'
                : 'Choose exactly one reviewer.'
          }
        >
          <Select
            multiple
            value={reviewerIds}
            onChange={(event) =>
              setReviewerIds(
                Array.from(
                  event.target.selectedOptions,
                  (option) => option.value,
                ),
              )
            }
          >
            {(options.data?.people ?? []).map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Instructions to reviewers">
          <Textarea
            name="instructions"
            rows={3}
            maxLength={4000}
            defaultValue={initialRecord?.instructions ?? ''}
          />
        </Field>
        <Field
          label="Internal notes"
          hint="Visible to staff who can access this approval."
        >
          <Textarea
            name="internalNotes"
            rows={2}
            maxLength={4000}
            defaultValue={initialRecord?.internalNotes ?? ''}
          />
        </Field>
        <div className="grid gap-2">
          <strong className="text-sm">Review checklist</strong>
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="New checklist item"
              value={newChecklistItem}
              onChange={(event) => setNewChecklistItem(event.target.value)}
              maxLength={240}
            />
            <Button
              type="button"
              variant="secondary"
              onClick={addChecklistItem}
            >
              Add item
            </Button>
          </div>
          {checklist.map((item, index) => (
            <label
              key={`${item.label}-${index}`}
              className="flex items-center gap-2 text-sm"
            >
              <Input
                type="checkbox"
                checked={item.complete}
                onChange={(event) =>
                  setChecklist((current) =>
                    current.map((row, rowIndex) =>
                      rowIndex === index
                        ? { ...row, complete: event.target.checked }
                        : row,
                    ),
                  )
                }
              />
              {item.label}
              <button
                type="button"
                className="ml-auto text-muted"
                aria-label={`Remove ${item.label}`}
                onClick={() =>
                  setChecklist((current) =>
                    current.filter((_, rowIndex) => rowIndex !== index),
                  )
                }
              >
                <X size={15} />
              </button>
            </label>
          ))}
        </div>
        <Field
          label="Additional attached files"
          hint="Files are selected from the authorized client or project file library."
        >
          <Select name="attachmentIds" multiple>
            {(files.data?.items ?? files.data ?? []).map((file) => (
              <option key={file.id} value={file.id}>
                {file.name}
              </option>
            ))}
          </Select>
        </Field>
        <Notice error={options.error || files.error} />
      </section>
      <ActionNotice action={action} />
      <footer className="sticky bottom-0 -mx-5 flex items-center justify-end gap-2 border-t border-border bg-card/95 px-5 py-3 backdrop-blur">
        <Button type="button" variant="quiet" onClick={close}>
          Cancel
        </Button>
        <Button
          type="submit"
          name="intent"
          value="draft"
          variant="secondary"
          disabled={action.busy || options.pending || !scope}
        >
          Save draft
        </Button>
        <Button
          disabled={
            action.busy || options.pending || !scope || !reviewerIds.length
          }
          icon={FileCheck2}
        >
          Send for approval
        </Button>
      </footer>
    </form>
  );
}

export function ApprovalsWorkspace({ user }) {
  const [params, setParams] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [page, setPage] = useState(Number(params.get('page')) || 1);
  const [pageSize, setPageSize] = useState(25);
  const [priority, setPriority] = useState(params.get('priority') ?? '');
  const [sort, setSort] = useState(params.get('sort') ?? 'updated_desc');
  const stage = params.get('view') ?? '';
  const scopeOptions = useResource('/scope-options?module=approvals', revision);
  const scopeValue = params.get('scope') ?? '';
  const scope = scopeOptions.data?.scopes?.find(
    (item) => `${item.clientId}:${item.projectId ?? ''}` === scopeValue,
  );
  const query = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    sort,
  });
  if (search.trim()) query.set('search', search.trim());
  if (stage) query.set('view', stage);
  if (priority) query.set('priority', priority);
  if (scope?.clientId) query.set('clientId', scope.clientId);
  if (scope?.projectId) query.set('projectId', scope.projectId);
  const list = useResource('/approvals?' + query, revision);
  const overviewQuery = new URLSearchParams();
  if (scope?.clientId) overviewQuery.set('clientId', scope.clientId);
  if (scope?.projectId) overviewQuery.set('projectId', scope.projectId);
  const overview = useResource(
    '/approvals/overview' + (overviewQuery.size ? `?${overviewQuery}` : ''),
    revision,
  );
  const [selectedId, setSelectedId] = useState(params.get('record') ?? '');
  const selected = useResource(
    selectedId ? `/approvals/${selectedId}` : null,
    revision,
  );
  const action = useAction(() => setRevision((value) => value + 1));
  const rows = list.data?.items ?? [];
  const pages = Math.max(
    1,
    Math.ceil((list.data?.total ?? 0) / (list.data?.pageSize ?? pageSize)),
  );
  const stats = overview.data ?? {};
  const tabs = useMemo(
    () => stages.map(({ value, label }) => ({ value, label })),
    [],
  );
  function updateParams(values) {
    const next = new URLSearchParams(params);
    Object.entries(values).forEach(([key, value]) =>
      value ? next.set(key, String(value)) : next.delete(key),
    );
    setParams(next);
  }
  function openRecord(id) {
    setSelectedId(id ?? '');
    updateParams({ record: id ?? '' });
  }
  const statusTone = (value) => tones[value] ?? 'neutral';
  return (
    <div className="grid gap-4">
      <PageHeading
        title="Approvals"
        description="Review and approve deliverables, documents and key submissions."
        action={
          can(user, 'approvals', 'create') ? (
            <Button icon={Pencil} onClick={() => setCreating(true)}>
              New approval
            </Button>
          ) : null
        }
      />
      <Notice error={scopeOptions.error || list.error || overview.error} />
      <section
        className="grid items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-6"
        aria-label="Approval totals"
      >
        {[
          ['Total approvals', stats.total, FileCheck2, 'primary'],
          ['Pending', stats.pending, Clock3, 'warning'],
          ['Approved', stats.approved, Check, 'success'],
          ['Changes requested', stats.changesRequested, Pencil, 'info'],
          ['Rejected', stats.rejected, X, 'danger'],
          ['Overdue', stats.overdue, AlertTriangle, 'danger'],
        ].map(([label, value, icon, tone]) => (
          <StatCard
            key={label}
            label={label}
            value={value ?? 0}
            icon={icon}
            tone={tone}
          />
        ))}
      </section>
      <Card className="grid gap-3 p-3 sm:p-4">
        <Tabs
          label="Approval status"
          tabs={tabs}
          value={stage}
          onChange={(value) => {
            setPage(1);
            updateParams({ view: value, page: '' });
          }}
        />
        <div className="flex flex-wrap items-end gap-3">
          <SearchInput
            aria-label="Search approvals"
            placeholder="Search title"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
              updateParams({ search: event.target.value, page: '' });
            }}
          />
          <Field label="Client or project">
            <Select
              value={scopeValue}
              onChange={(event) => {
                updateParams({ scope: event.target.value });
                setPage(1);
              }}
            >
              <option value="">All authorized scopes</option>
              {(scopeOptions.data?.scopes ?? []).map((item) => (
                <option
                  key={`${item.clientId}:${item.projectId ?? ''}`}
                  value={`${item.clientId}:${item.projectId ?? ''}`}
                >
                  {item.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Priority">
            <Select
              value={priority}
              onChange={(event) => {
                setPriority(event.target.value);
                setPage(1);
                updateParams({ priority: event.target.value, page: '' });
              }}
            >
              <option value="">All priorities</option>
              {['low', 'normal', 'high', 'urgent'].map((item) => (
                <option key={item} value={item}>
                  {humanize(item)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Sort by">
            <Select
              value={sort}
              onChange={(event) => {
                setSort(event.target.value);
                updateParams({ sort: event.target.value });
              }}
            >
              <option value="updated_desc">Recently updated</option>
              <option value="due_asc">Due date</option>
              <option value="name_asc">Title</option>
            </Select>
          </Field>
        </div>
      </Card>
      <Card title={`Approval queue · ${list.data?.total ?? 0}`}>
        {list.pending ? (
          <Skeleton className="h-48 rounded-xl" />
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <Table density="compact" className="min-w-[860px]">
              <thead>
                <tr>
                  <th>Approval</th>
                  <th>Client / project</th>
                  <th>Type</th>
                  <th>Reviewer progress</th>
                  <th>Due date</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const done = row.reviewerDecisions?.length ?? 0;
                  const total = row.reviewerIds?.length ?? 0;
                  const scopeName =
                    scopeOptions.data?.scopes?.find(
                      (item) =>
                        String(item.clientId) === String(row.clientId) &&
                        String(item.projectId ?? '') ===
                          String(row.projectId ?? ''),
                    )?.label ?? 'Authorized scope';
                  return (
                    <tr key={row.id}>
                      <td>
                        <button
                          type="button"
                          className="text-left font-semibold text-primary hover:underline"
                          onClick={() => openRecord(row.id)}
                        >
                          {row.name}
                        </button>
                      </td>
                      <td>{scopeName}</td>
                      <td>{humanize(row.approvalType ?? 'work')}</td>
                      <td>
                        {total
                          ? `${done} of ${total}`
                          : row.workId
                            ? 'Service review'
                            : 'Reviewer not assigned'}
                      </td>
                      <td>{row.dueAt ? showDate(row.dueAt) : '—'}</td>
                      <td>
                        <Badge
                          tone={
                            row.priority === 'urgent' || row.priority === 'high'
                              ? 'danger'
                              : row.priority === 'normal'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {humanize(row.priority ?? 'normal')}
                        </Badge>
                      </td>
                      <td>
                        <Badge tone={statusTone(row.stage)}>
                          {humanize(row.stage)}
                        </Badge>
                      </td>
                      <td>
                        {stage === 'archived' ? (
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={
                              !can(user, 'approvals', 'delete') || action.busy
                            }
                            onClick={() =>
                              void action.run(
                                () => api.post(`/approvals/${row.id}/restore`),
                                'Approval restored.',
                              )
                            }
                          >
                            Restore
                          </Button>
                        ) : (
                          <div className="flex items-center gap-1">
                            {row.stage === 'draft' &&
                              can(user, 'approvals', 'edit') && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  onClick={() => setEditingRecord(row)}
                                >
                                  Edit draft
                                </Button>
                              )}
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => openRecord(row.id)}
                            >
                              Review
                            </Button>
                            {can(user, 'approvals', 'delete') && (
                              <Button
                                type="button"
                                variant="ghost"
                                aria-label={`Archive ${row.name}`}
                                onClick={() => setArchiveTarget(row)}
                              >
                                Archive
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        ) : (
          <EmptyState icon={FileCheck2}>
            No approvals match this filter.
          </EmptyState>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-xs text-text-secondary">
            Showing {rows.length ? (page - 1) * pageSize + 1 : 0}–
            {Math.min(page * pageSize, list.data?.total ?? 0)} of{' '}
            {list.data?.total ?? 0} approvals
          </p>
          <div className="flex items-center gap-2">
            <Field label="Rows per page">
              <Select
                value={pageSize}
                onChange={(event) => {
                  setPageSize(Number(event.target.value));
                  setPage(1);
                }}
              >
                <option value="10">10</option>
                <option value="25">25</option>
                <option value="50">50</option>
              </Select>
            </Field>
            <Pagination
              page={page}
              pages={pages}
              onPageChange={(value) => {
                setPage(value);
                updateParams({ page: value === 1 ? '' : value });
              }}
              label="Approval pages"
            />
          </div>
        </div>
      </Card>
      {creating && (
        <Modal
          title="New approval"
          subtitle="Create an approval request with scoped reviewers and an auditable review flow."
          open
          onClose={() => setCreating(false)}
          width="max-w-5xl"
        >
          <ApprovalForm
            scopes={scopeOptions}
            close={() => setCreating(false)}
            onCreated={(id) => {
              setCreating(false);
              openRecord(id);
              setRevision((value) => value + 1);
            }}
            refresh={() => setRevision((value) => value + 1)}
          />
        </Modal>
      )}
      {editingRecord && (
        <Modal
          title="Edit approval draft"
          subtitle="Update the saved draft or submit it into the review workflow."
          open
          onClose={() => setEditingRecord(null)}
          width="max-w-5xl"
        >
          <ApprovalForm
            scopes={scopeOptions}
            initialRecord={editingRecord}
            close={() => setEditingRecord(null)}
            onCreated={(id) => {
              setEditingRecord(null);
              openRecord(id);
              setRevision((value) => value + 1);
            }}
            refresh={() => setRevision((value) => value + 1)}
          />
        </Modal>
      )}
      {archiveTarget && (
        <Modal
          title="Archive approval?"
          open
          onClose={() => setArchiveTarget(null)}
          width="max-w-md"
        >
          <p>
            Archive “{archiveTarget.name}”? You can restore it later from
            Archived approvals.
          </p>
          <ActionNotice action={action} />
          <div className="flex justify-end gap-2">
            <Button
              variant="quiet"
              type="button"
              onClick={() => setArchiveTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              type="button"
              disabled={action.busy}
              onClick={() =>
                void action.run(
                  () => api.delete(`/approvals/${archiveTarget.id}`),
                  'Approval archived.',
                  () => setArchiveTarget(null),
                )
              }
            >
              Archive approval
            </Button>
          </div>
        </Modal>
      )}
      {selectedId && selected.pending && (
        <SideDrawer
          title="Loading approval"
          open
          onClose={() => openRecord(null)}
        >
          <Skeleton className="h-60 rounded-xl" />
        </SideDrawer>
      )}
      {selected.data && (
        <SideDrawer
          title="Approval review"
          open
          onClose={() => openRecord(null)}
        >
          <RecordDetails
            collection="approvals"
            record={selected.data}
            user={user}
            refresh={() => setRevision((value) => value + 1)}
            extras={ApprovalActions}
            clear={() => openRecord(null)}
          />
        </SideDrawer>
      )}
      <ActionNotice action={action} />
    </div>
  );
}
