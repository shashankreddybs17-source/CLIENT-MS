import api from '../../api/client.js';
import { useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import { FileText } from 'lucide-react';
import { useDropzone } from 'react-dropzone';
import {
  EmptyState,
  Field,
  Notice,
  PageHeading,
  Button,
  Input,
  Table,
  Badge,
  Card,
  FilterToolbar,
  DebouncedSearch,
  Select,
  SideDrawer,
  FilterSelect,
  TableDensityToggle,
  Pagination,
  StatCard,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { documentFields, fileFields, labels } from './definitions.js';
import {
  ActionNotice,
  apiLink,
  archiveRecord,
  FormFields,
  formValues,
  LoadState,
  ScopeSelect,
  scopeKey,
  scopeOf,
  showDate,
  urlWithScope,
  useAction,
} from './shared.jsx';

function fieldsFor(module, user) {
  const fields = module === 'documents' ? documentFields : fileFields;
  return module === 'documents' && !can(user, module, 'view_internal_notes')
    ? fields.filter(({ name }) => name !== 'internalNotes')
    : fields;
}

export function VersionLinks({
  module = 'files',
  fileId,
  versionId,
  compact = false,
  revision = 0,
}) {
  const path = '/' + module + '/' + fileId + '/versions';
  const versions = useResource(path, revision);
  const rows = versionId
    ? versions.data?.filter((version) => version.id === versionId)
    : compact
      ? versions.data?.slice(0, 1)
      : versions.data;
  return (
    <>
      <LoadState resource={versions} empty="No versions available." />
      {rows?.length > 0 && (
        <ul className="m-0 list-none p-0">
          {rows.map((version) => (
            <li key={version.id}>
              <div>
                <strong>{version.fileName}</strong>
                {!compact && (
                  <small>
                    {'Version ' +
                      version.number +
                      ' · ' +
                      showDate(version.createdAt) +
                      ' · ' +
                      Math.ceil(version.size / 1024) +
                      ' KB'}
                  </small>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {version.previewType && (
                  <a
                    className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border border-transparent px-3 py-2 text-sm font-semibold text-primary bg-transparent hover:bg-primary-soft aria-pressed:bg-primary-soft aria-pressed:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-55 border-border bg-primary-soft text-primary hover:bg-primary-soft"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={apiLink(path + '/' + version.id + '/preview')}
                  >
                    Preview
                  </a>
                )}
                <a
                  className="inline-flex min-h-[38px] cursor-pointer items-center justify-center rounded-lg border border-transparent px-3 py-2 text-sm font-semibold text-primary bg-transparent hover:bg-primary-soft aria-pressed:bg-primary-soft aria-pressed:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-55 border-border bg-primary-soft text-primary hover:bg-primary-soft"
                  href={apiLink(path + '/' + version.id + '/download')}
                >
                  Download
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Upload({ path, scope, revision, after, module, user }) {
  const action = useAction(after);
<<<<<<< HEAD
  const [selectedFile, setSelectedFile] = useState(null);
  const uploadLabel = scope ? 'File to upload' : 'New version';
  const dropzone = useDropzone({
    multiple: false,
    maxSize: 8 * 1024 * 1024,
    accept: {
      'application/pdf': ['.pdf'],
      'image/*': ['.png', '.jpg', '.jpeg', '.gif', '.webp'],
      'text/plain': ['.txt'],
      'text/csv': ['.csv'],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
      'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
    },
    onDropAccepted: ([file]) => setSelectedFile(file),
  });
=======
  const fields = fieldsFor(module, user);
>>>>>>> b5c4761b7c40f4fe0e69dc0339205e63faf7bc05
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData();
    const file = selectedFile;
    if (!file?.size) return;
    data.set('file', file);
    if (scope)
      data.set(
        'metadata',
        JSON.stringify({ ...scopeOf(scope), ...formValues(form, fields) }),
      );
    void action.run(
      () => api.post(path, data),
      scope ? 'File uploaded.' : 'Version uploaded.',
      () => {
        form.reset();
        setSelectedFile(null);
      },
    );
  }
  return (
    <form key={revision} className="grid gap-4" onSubmit={submit}>
<<<<<<< HEAD
      {scope && <FormFields fields={fileFields} />}
      <Field label={uploadLabel} hint="Maximum file size is 8 MB.">
        <div
          {...dropzone.getRootProps()}
          className={`grid min-h-28 cursor-pointer place-items-center rounded-xl border border-dashed p-4 text-center transition-colors ${dropzone.isDragActive ? 'border-primary bg-primary-soft' : 'border-border bg-page hover:border-primary/50'}`}
        >
          <input
            {...dropzone.getInputProps({
              name: 'file',
              'aria-label': uploadLabel,
            })}
          />
          <span className="grid gap-1">
            <strong className="text-sm text-text-primary">
              {selectedFile?.name ?? 'Drop a file here or choose a file'}
            </strong>
            <small>
              {dropzone.fileRejections[0]?.errors[0]?.message ??
                'PDF, images, text, CSV, Word, Excel or PowerPoint'}
            </small>
          </span>
        </div>
=======
      {scope && <FormFields fields={fields} />}
      <Field
        label={scope ? 'File to upload' : 'New version'}
        hint="Maximum file size is 8 MB."
      >
        <Input
          name="file"
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.docx,.xlsx,.pptx"
          required
        />
>>>>>>> b5c4761b7c40f4fe0e69dc0339205e63faf7bc05
      </Field>
      <ActionNotice action={action} />
      <div>
        <Button variant="primary" disabled={action.busy || !selectedFile}>
          {scope ? 'Upload file' : 'Upload version'}
        </Button>
      </div>
    </form>
  );
}

function FileDetails({ module, record, revision, refresh, close, user }) {
  const [editing, setEditing] = useState(false);
  const path = '/' + module + '/' + record.id;
  const action = useAction(refresh);
  const edit = can(user, module, 'edit');
  function save(event) {
    event.preventDefault();
    const values = formValues(event.currentTarget, fileFields);
    void action.run(
      () => api.patch(path, values),
      'File details updated.',
      () => setEditing(false),
    );
  }
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2>{record.name}</h2>
          <p>
            {record.shared
              ? 'Marked for future client sharing'
              : 'Internal only'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {edit && (
            <Button
              variant="secondary"
              type="button"
              onClick={() => setEditing(!editing)}
            >
              Edit details
            </Button>
          )}
          {can(user, module, 'share') && (
            <Button
              variant="secondary"
              type="button"
              disabled={action.busy}
              onClick={() =>
                action.run(
                  () => api.post(path + '/sharing', { shared: !record.shared }),
                  'Sharing flag updated.',
                )
              }
            >
              {record.shared ? 'Make internal' : 'Mark as shared'}
            </Button>
          )}
          {can(user, module, 'delete') && (
            <Button
              variant="danger"
              type="button"
              disabled={action.busy}
              onClick={() => archiveRecord(path, action, close)}
            >
              Archive
            </Button>
          )}
        </div>
      </div>
      {record.description && (
        <p className="whitespace-pre-wrap break-words">{record.description}</p>
      )}
      {record.category && (
        <p className="text-sm text-muted">{record.category}</p>
      )}
      {record.tags?.length > 0 && (
        <p className="text-sm text-secondary">Tags: {record.tags.join(', ')}</p>
      )}
      {editing && (
        <form className="grid gap-4" onSubmit={save}>
          <FormFields fields={fieldsFor(module, user)} record={record} />
          <Button variant="primary" disabled={action.busy}>
            Save details
          </Button>
        </form>
      )}
      <ActionNotice action={action} />
      <h3>Version history</h3>
      <VersionLinks module={module} fileId={record.id} revision={revision} />
      {edit && <Upload path={path + '/versions'} after={refresh} />}
    </Card>
  );
}

export function FileWorkspace({
  user,
  module,
  fixedClientId,
  fixedProjectId,
  embedded = false,
}) {
  const [params, setParams] = useSearchParams();
  const [selection, setSelection] = useState('');
  const [uploadSelection, setUploadSelection] = useState('');
  const [uploading, setUploading] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState(
    module === 'documents' ? 'expiry_asc' : 'updated_desc',
  );
  const [typeFilter, setTypeFilter] = useState('all');
  const [sharingFilter, setSharingFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [view, setView] = useState('list');
  const [density, setDensity] = useState('compact');
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  const action = useAction(refresh);
  const options = useResource('/scope-options?module=' + module);
  const scopes = (options.data?.scopes ?? []).filter((item) =>
    fixedProjectId
      ? item.projectId === fixedProjectId
      : !fixedClientId || item.clientId === fixedClientId,
  );
  const scope = scopes.find((item) => scopeKey(item) === selection);
  const uploadScope = fixedProjectId
    ? scopes.find((item) => item.projectId === fixedProjectId)
    : fixedClientId
      ? scopes.find((item) => scopeKey(item) === uploadSelection)
      : scope;
  const recordScope = fixedProjectId
    ? (scopes.find((item) => item.projectId === fixedProjectId) ?? {
        clientId: fixedClientId,
        projectId: fixedProjectId,
      })
    : fixedClientId
      ? (scope ?? { clientId: fixedClientId })
      : scope;
  const scopedList = urlWithScope('/' + module, recordScope);
  const query = new URLSearchParams();
  if (!embedded) {
    query.set('page', String(page));
    query.set('pageSize', String(pageSize));
    query.set('sort', sort);
    if (search.trim()) query.set('search', search.trim());
    if (typeFilter !== 'all') query.set('category', typeFilter);
    if (sharingFilter !== 'all')
      query.set('shared', sharingFilter === 'shared' ? 'true' : 'false');
    if (statusFilter !== 'all') query.set('status', statusFilter);
    if (showArchived) query.set('archived', 'true');
  }
  const listQuery = query.size
    ? scopedList + (scopedList.includes('?') ? '&' : '?') + query
    : scopedList;
  const records = useResource(listQuery, revision);
  const overviewQuery = urlWithScope('/' + module + '/overview', recordScope);
  const overview = useResource(overviewQuery, revision);
  const id = params.get('record');
  const selected = useResource(id ? '/' + module + '/' + id : null, revision);
  const visibleRecords = Array.isArray(records.data)
    ? records.data
    : (records.data?.items ?? []);
  const totalRecords = records.data?.total ?? visibleRecords.length;
  const pages = Math.max(1, Math.ceil(totalRecords / pageSize));
  const open = (record) => {
    if (!embedded) return setParams(record ? { record } : {});
    const next = new URLSearchParams(params);
    next.set('tab', 'documents');
    if (record) next.set('record', record);
    else next.delete('record');
    setParams(next);
  };
  return (
    <>
      {embedded ? (
        <h2>Documents</h2>
      ) : (
        <PageHeading
          title={labels[module]}
          description={
            module === 'documents'
              ? 'Agreements, proposals, and reference documents.'
              : 'Private files, work evidence, and deliverable versions.'
          }
        />
      )}
      <Notice error={options.error || selected.error} />
      {!embedded && (
        <section
          className="grid items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-4"
          aria-label={`${labels[module]} summary`}
        >
          {module === 'documents' ? (
            <>
              <StatCard
                label="Total documents"
                value={overview.data?.total ?? 0}
                icon={FileText}
              />
              <StatCard
                label="Approved"
                value={overview.data?.byStatus?.approved ?? 0}
                icon={FileText}
                tone="success"
              />
              <StatCard
                label="Under review"
                value={overview.data?.byStatus?.under_review ?? 0}
                icon={FileText}
                tone="warning"
              />
              <StatCard
                label="Expiring in 30 days"
                value={overview.data?.expiringSoon ?? 0}
                icon={FileText}
                tone="danger"
              />
            </>
          ) : (
            <>
              <StatCard
                label="Total files"
                value={overview.data?.total ?? 0}
                icon={FileText}
              />
              <StatCard
                label="Deliverables"
                value={overview.data?.deliverables ?? 0}
                icon={FileText}
                tone="info"
              />
              <StatCard
                label="Recent uploads · 7 days"
                value={overview.data?.recentUploads ?? 0}
                icon={FileText}
                tone="success"
              />
              <StatCard
                label="Archived"
                value={overview.data?.archived ?? 0}
                icon={FileText}
                tone="neutral"
              />
            </>
          )}
        </section>
      )}
      <Notice error={overview.error} />
      <FilterToolbar>
        <div className="flex flex-wrap items-end gap-3">
          {!embedded && (
            <DebouncedSearch
              aria-label="Search files"
              placeholder={
                module === 'documents' ? 'Search documents' : 'Search files'
              }
              value={search}
              onSearch={(value) => {
                setSearch(value);
                setPage(1);
              }}
              className="max-w-sm"
            />
          )}
          {!fixedProjectId && (
            <ScopeSelect
              scopes={scopes}
              value={selection}
              onChange={(next) => {
                setSelection(next);
                open(null);
              }}
              filter
              label={fixedClientId ? 'Filter by project' : undefined}
              allLabel={
                fixedClientId ? 'All documents for this client' : undefined
              }
            />
          )}
          <FilterSelect
            label="Type"
            className="min-w-32"
            value={typeFilter}
            onChange={(event) => {
              setTypeFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="all">All types</option>
            {[
              ...new Set(
                visibleRecords.map((record) => record.category).filter(Boolean),
              ),
            ].map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </FilterSelect>
          <FilterSelect
            label="Visibility"
            className="min-w-32"
            value={sharingFilter}
            onChange={(event) => {
              setSharingFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="all">All visibility</option>
            <option value="shared">Shared</option>
            <option value="internal">Internal</option>
          </FilterSelect>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <Input
              type="checkbox"
              checked={showArchived}
              onChange={(event) => {
                setShowArchived(event.target.checked);
                open(null);
              }}
            />
            Show archived
          </label>
          {!embedded && module === 'documents' && (
            <FilterSelect
              label="Status"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All statuses</option>
              {['draft', 'under_review', 'approved', 'expired'].map(
                (status) => (
                  <option key={status} value={status}>
                    {status.replace('_', ' ')}
                  </option>
                ),
              )}
            </FilterSelect>
          )}
          {!embedded && (
            <FilterSelect
              label="Sort by"
              value={sort}
              onChange={(event) => {
                setSort(event.target.value);
                setPage(1);
              }}
            >
              <option value="updated_desc">Recently updated</option>
              <option value="name_asc">Name</option>
              {module === 'documents' && (
                <option value="expiry_asc">Expiry date</option>
              )}
            </FilterSelect>
          )}
          {can(user, module, 'create') && (
            <Button
              variant="primary"
              type="button"
              onClick={() => setUploading(!uploading)}
            >
              {uploading
                ? 'Close upload'
                : 'Upload ' + (module === 'documents' ? 'document' : 'file')}
            </Button>
          )}
          {!embedded && (
            <div
              className="ml-auto flex items-center gap-1 rounded-lg border border-border bg-slate-50 p-1"
              role="group"
              aria-label="File view"
            >
              <Button
                type="button"
                variant={view === 'list' ? 'secondary' : 'quiet'}
                className="min-h-8 px-2.5 text-xs"
                aria-pressed={view === 'list'}
                onClick={() => setView('list')}
              >
                List
              </Button>
              <Button
                type="button"
                variant={view === 'grid' ? 'secondary' : 'quiet'}
                className="min-h-8 px-2.5 text-xs"
                aria-pressed={view === 'grid'}
                onClick={() => setView('grid')}
              >
                Grid
              </Button>
            </div>
          )}
        </div>
      </FilterToolbar>
      {uploading && (
        <Card className="grid gap-4">
          {fixedClientId && !fixedProjectId && (
            <ScopeSelect
              scopes={scopes}
              value={uploadSelection}
              onChange={setUploadSelection}
              label="Upload to client or project"
            />
          )}
          {!uploadScope && (
            <p>Select the client or project for the new upload.</p>
          )}
          {uploadScope && (
            <Upload
              path={'/' + module}
              scope={uploadScope}
              module={module}
              user={user}
              revision={scopeKey(uploadScope)}
              after={({ data }) => {
                refresh();
                open(data.id);
              }}
            />
          )}
        </Card>
      )}
      <LoadState
        resource={records}
        empty={`No ${module === 'documents' ? 'documents' : 'files'} match this scope.`}
      />
      {totalRecords > 0 && visibleRecords.length === 0 && (
        <EmptyState>No files match these filters.</EmptyState>
      )}
      {!!visibleRecords.length && view === 'list' && (
        <Card
          title={`${module === 'documents' ? 'Documents' : 'Files and deliverables'} · ${totalRecords}`}
          action={<TableDensityToggle value={density} onChange={setDensity} />}
          className="shadow-sm"
        >
          <Table density={density}>
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Type</th>
                <th scope="col">Scope</th>
                <th scope="col">Version</th>
                <th scope="col">Size</th>
                <th scope="col">Uploaded by</th>
                <th scope="col">Date</th>
                <th scope="col">Visibility</th>
                {module === 'documents' && <th scope="col">Status</th>}
                {module === 'documents' && <th scope="col">Expiry</th>}
                <th scope="col">Archive</th>
              </tr>
            </thead>
            <tbody>
              {visibleRecords.map((row) => (
                <tr
                  key={row.id}
                  className={id === row.id ? 'bg-primary-soft' : undefined}
                >
                  <td>
                    {row.archivedAt ? (
                      <strong>{row.name}</strong>
                    ) : (
                      <Button
                        variant="quiet"
                        type="button"
                        onClick={() => open(row.id)}
                      >
                        {row.name}
                      </Button>
                    )}
                  </td>
                  <td>{row.category || '—'}</td>
                  <td>
                    {row.clientName || row.clientId || '—'}
                    {row.projectName || row.projectId ? (
                      <span className="block text-xs text-muted">
                        {row.projectName || row.projectId}
                      </span>
                    ) : null}
                  </td>
                  <td>{row.lastVersion ? 'v' + row.lastVersion : '—'}</td>
                  <td className="text-right tabular-nums">
                    {row.size ? `${Math.ceil(row.size / 1024)} KB` : '—'}
                  </td>
                  <td>{row.uploadedByName || row.ownerName || '—'}</td>
                  <td>{showDate(row.updatedAt)}</td>
                  <td>
                    <Badge tone={row.shared ? 'info' : 'neutral'}>
                      {row.shared ? 'Shared' : 'Internal'}
                    </Badge>
                  </td>
                  {module === 'documents' && (
                    <td>
                      <Badge
                        tone={
                          row.status === 'approved'
                            ? 'success'
                            : row.status === 'expired'
                              ? 'danger'
                              : row.status === 'under_review'
                                ? 'warning'
                                : 'neutral'
                        }
                      >
                        {(row.status ?? 'draft').replace('_', ' ')}
                      </Badge>
                    </td>
                  )}
                  {module === 'documents' && <td>{row.expiryDate || '—'}</td>}
                  <td>
                    {row.archivedAt ? (
                      <Button
                        variant="secondary"
                        type="button"
                        disabled={action.busy || !can(user, module, 'delete')}
                        onClick={() =>
                          action.run(
                            () =>
                              api.post(
                                '/' + module + '/' + row.id + '/restore',
                              ),
                            'File restored.',
                          )
                        }
                      >
                        Restore
                      </Button>
                    ) : (
                      'Active'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {!!visibleRecords.length && view === 'grid' && (
        <div className="grid items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visibleRecords.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => open(row.id)}
              className="flex h-full min-h-36 flex-col items-start gap-3 rounded-xl border border-border bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors hover:border-primary/30 hover:bg-primary-soft/30"
            >
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary-soft text-primary">
                <FileText size={19} aria-hidden="true" />
              </span>
              <span className="w-full truncate text-sm font-semibold">
                {row.name}
              </span>
              <span className="flex w-full items-center justify-between gap-2 text-xs text-text-secondary">
                <span>
                  {row.category || 'File'} · v{row.lastVersion || 1}
                </span>
                <Badge tone={row.shared ? 'info' : 'neutral'}>
                  {row.shared ? 'Shared' : 'Internal'}
                </Badge>
              </span>
              <span className="mt-auto text-xs text-muted">
                {showDate(row.updatedAt)}
              </span>
            </button>
          ))}
        </div>
      )}
      {!embedded && totalRecords > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 text-xs text-text-secondary">
            Showing {(page - 1) * pageSize + 1}–
            {Math.min(page * pageSize, totalRecords)} of {totalRecords}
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
                <option value="100">100</option>
              </Select>
            </Field>
            <Pagination
              page={page}
              pages={pages}
              onPageChange={setPage}
              label={`${labels[module]} pages`}
            />
          </div>
        </div>
      )}
      <ActionNotice action={action} />
      <SideDrawer
        title={selected.data?.name ?? 'File details'}
        open={Boolean(selected.data)}
        onClose={() => open(null)}
        width="max-w-2xl"
      >
        {selected.data && (
          <FileDetails
            module={module}
            record={selected.data}
            key={selected.data.id}
            revision={revision}
            refresh={refresh}
            close={() => open(null)}
            user={user}
          />
        )}
      </SideDrawer>
    </>
  );
}
