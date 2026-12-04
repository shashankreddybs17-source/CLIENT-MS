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
  SearchInput,
  Select,
  SideDrawer,
  FilterSelect,
  TableDensityToggle,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { fileFields, labels } from './definitions.js';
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

function Upload({ path, scope, revision, after }) {
  const action = useAction(after);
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
        JSON.stringify({ ...scopeOf(scope), ...formValues(form, fileFields) }),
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
          <FormFields fields={fileFields} record={record} />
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
  const [typeFilter, setTypeFilter] = useState('all');
  const [sharingFilter, setSharingFilter] = useState('all');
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
  const listQuery = urlWithScope('/' + module, recordScope);
  const records = useResource(
    showArchived
      ? listQuery + (listQuery.includes('?') ? '&' : '?') + 'archived=true'
      : listQuery,
    revision,
  );
  const id = params.get('record');
  const selected = useResource(id ? '/' + module + '/' + id : null, revision);
  const visibleRecords = (records.data ?? []).filter(
    (record) =>
      (!search ||
        `${record.name} ${record.category ?? ''} ${(record.tags ?? []).join(' ')}`
          .toLowerCase()
          .includes(search.toLowerCase())) &&
      (typeFilter === 'all' || record.category === typeFilter) &&
      (sharingFilter === 'all' ||
        (sharingFilter === 'shared' ? record.shared : !record.shared)),
  );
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
      <FilterToolbar>
        <div className="flex flex-wrap items-end gap-3">
          {!embedded && (
            <SearchInput
              aria-label="Search files"
              placeholder="Search files"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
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
            onChange={(event) => setTypeFilter(event.target.value)}
          >
            <option value="all">All types</option>
            {[
              ...new Set(
                (records.data ?? [])
                  .map((record) => record.category)
                  .filter(Boolean),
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
            onChange={(event) => setSharingFilter(event.target.value)}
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
              revision={scopeKey(uploadScope)}
              after={({ data }) => {
                refresh();
                open(data.id);
              }}
            />
          )}
        </Card>
      )}
      <LoadState resource={records} empty="No files match this scope." />
      {records.data?.length > 0 && visibleRecords.length === 0 && (
        <EmptyState>No files match these filters.</EmptyState>
      )}
      {!!visibleRecords.length && view === 'list' && (
        <Card
          title={`Files and documents · ${visibleRecords.length}`}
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
