import api from '../../api/client.js';
import { useSearchParams } from 'react-router-dom';
import { useState, useRef } from 'react';
import {
  Field,
  Notice,
  PageHeading,
  Button,
  Select,
  Table,
  Tabs,
  Card,
  Modal,
  Input,
  Badge,
  Pagination,
  EmptyState,
  FilterToolbar,
  DebouncedSearch,
  SideDrawer,
  FilterSelect,
  TableDensityToggle,
  StatCard,
} from '../../components/ui.jsx';
import { Activity, CirclePause, Layers3, RotateCcw } from 'lucide-react';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { field, frequencies, humanize } from '../operations/definitions.js';
import {
  ActionNotice,
  archiveRecord,
  FormFields,
  formValues,
  LoadState,
  ScopeSelect,
  scopeKey,
  scopeOf,
  urlWithScope,
  useAction,
} from '../operations/shared.jsx';

const planFields = [
  field('code', 'Service code'),
  field('name', 'Plan name', 'text', { required: true }),
  field('description', 'Description', 'textarea'),
  field('category', 'Category', 'text', { initial: 'General' }),
  field('scope', 'Included scope', 'textarea'),
  field('exclusions', 'Exclusions', 'textarea'),
  field('defaultDurationDays', 'Default duration (days)', 'number', { min: 1 }),
  field('milestoneNames', 'Default milestones (one per line)', 'textarea'),
  field('startsOn', 'Starts on', 'date'),
  field('endsOn', 'Ends on', 'date'),
  field(
    'playbookChecklist',
    'Required checklist (one item per line)',
    'textarea',
  ),
  field(
    'acceptedEvidenceTypes',
    'Accepted evidence types (comma separated)',
    'text',
  ),
  field('playbookApproval', 'Playbook approval', 'select', {
    options: ['none', 'internal', 'internal_plus_client'],
  }),
];
const deliverableFields = [
  field('name', 'Deliverable name', 'text', { required: true }),
  field('frequency', 'Frequency', 'select', {
    required: true,
    options: frequencies,
  }),
  field('target', 'Target per period', 'number', { required: true, min: 0 }),
  field('evidenceRequired', 'Require evidence', 'checkbox'),
  field('approval', 'Approval requirement', 'select', {
    required: true,
    options: ['none', 'internal', 'client'],
  }),
  field('rollover', 'Missed target', 'select', {
    options: ['lapse', 'carry_over'],
    initial: 'lapse',
  }),
];
const blank = {
  name: '',
  frequency: 'weekly',
  target: 1,
  evidenceRequired: false,
  approval: 'none',
  rollover: 'lapse',
};
const approvalLabel = {
  none: 'None',
  internal: 'Internal review',
  client: 'Internal review, then client approval',
};
const rowFields = (key) =>
  deliverableFields.map((input) => ({
    ...input,
    name: key + '-' + input.name,
  }));

function ScheduleTable({ deliverables }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-white">
      <Table>
        <thead>
          <tr>
            {[
              'Deliverable',
              'Frequency',
              'Target per period',
              'Evidence',
              'Approval',
            ].map((label) => (
              <th key={label} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {deliverables.map((item) => (
            <tr key={item.name}>
              <td>{item.name}</td>
              <td>{humanize(item.frequency)}</td>
              <td>{item.target}</td>
              <td>{item.evidenceRequired ? 'Required' : 'Optional'}</td>
              <td>{approvalLabel[item.approval]}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

function PlanEditor({
  heading,
  initial,
  action,
  save,
  cancel,
  versioned = false,
}) {
  const [rows, setRows] = useState(() =>
    (initial?.deliverables ?? [blank]).map((item, key) => ({ key, item })),
  );
  const nextKey = useRef(40);

  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const deliverables = rows.map(({ key }) =>
      Object.fromEntries(
        Object.entries(formValues(form, rowFields(key))).map(
          ([name, value]) => [name.slice(String(key).length + 1), value],
        ),
      ),
    );
    const {
      milestoneNames,
      playbookChecklist,
      acceptedEvidenceTypes,
      playbookApproval,
      ...details
    } = formValues(form, planFields);
    const versionFields = versioned
      ? formValues(form, [
          field('reason', 'Reason for change', 'textarea', { required: true }),
          field('effectiveAt', 'Effective date and time', 'datetime-local', {
            required: true,
          }),
        ])
      : {};
    save({
      ...details,
      milestones: milestoneNames
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean),
      deliverables,
      playbook: {
        checklist: playbookChecklist
          .split('\n')
          .map((item) => item.trim())
          .filter(Boolean),
        acceptedEvidenceTypes: acceptedEvidenceTypes
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
        approval: playbookApproval || 'none',
      },
      ...(versioned && {
        reason: versionFields.reason,
        effectiveAt: new Date(versionFields.effectiveAt).toISOString(),
      }),
    });
  }

  return (
    <Card className="grid gap-4">
      <h2>{heading}</h2>
      <form className="grid gap-4" onSubmit={submit}>
        <fieldset className="grid gap-4 rounded-xl border border-border p-4">
          <legend>Plan</legend>
          <FormFields
            fields={planFields.filter(
              ({ name }) => !name.startsWith('playbook'),
            )}
            record={{
              ...initial,
              milestoneNames: (initial?.milestones ?? []).join('\n'),
            }}
          />
        </fieldset>
        <fieldset className="grid gap-4 rounded-xl border border-border p-4">
          <legend>Deliverables</legend>
          {rows.map(({ key, item }, index) => (
            <fieldset
              className="col-span-full min-w-0 rounded-lg border border-border p-3.5 grid gap-4"
              key={key}
            >
              <legend>{'Deliverable ' + (index + 1)}</legend>
              <FormFields
                fields={rowFields(key)}
                record={Object.fromEntries(
                  Object.entries(item).map(([name, value]) => [
                    key + '-' + name,
                    value,
                  ]),
                )}
              />
              {rows.length > 1 && (
                <div>
                  <Button
                    variant="quiet"
                    type="button"
                    onClick={() =>
                      setRows((current) =>
                        current.filter((row) => row.key !== key),
                      )
                    }
                  >
                    {'Remove deliverable ' + (index + 1)}
                  </Button>
                </div>
              )}
            </fieldset>
          ))}
        </fieldset>
        <fieldset className="grid gap-4 rounded-xl border border-border p-4">
          <legend>Playbook</legend>
          <FormFields
            fields={planFields.filter(({ name }) =>
              name.startsWith('playbook'),
            )}
            record={{
              playbookChecklist: (initial?.playbook?.checklist ?? []).join(
                '\n',
              ),
              acceptedEvidenceTypes: (
                initial?.playbook?.acceptedEvidenceTypes ?? []
              ).join(', '),
              playbookApproval: initial?.playbook?.approval ?? 'none',
            }}
          />
        </fieldset>
        {versioned && (
          <fieldset className="grid gap-4 rounded-xl border border-border p-4">
            <legend>Change history</legend>
            <FormFields
              fields={[
                field('reason', 'Reason for change', 'textarea', {
                  required: true,
                }),
                field(
                  'effectiveAt',
                  'Effective date and time',
                  'datetime-local',
                  { required: true },
                ),
              ]}
              record={{ effectiveAt: new Date().toISOString().slice(0, 16) }}
            />
          </fieldset>
        )}
        <ActionNotice action={action} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={action.busy}>
            Save plan
          </Button>
          <Button
            variant="secondary"
            type="button"
            disabled={rows.length >= 40}
            onClick={() => {
              const key = nextKey.current++;
              setRows((current) => [...current, { key, item: blank }]);
            }}
          >
            Add deliverable
          </Button>
          <Button variant="quiet" type="button" onClick={cancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

function NewAssignment({ scopes, templates, refresh, select, cancel }) {
  const [scopeId, setScopeId] = useState('');
  const [planId, setPlanId] = useState('');
  const scope = scopes.find((item) => scopeKey(item) === scopeId);
  const plan = templates.find(({ id }) => id === planId);
  const action = useAction(refresh);

  function assign(fields) {
    void action.run(
      () => api.post('/services', { ...scopeOf(scope), ...fields }),
      'Service assigned.',
      ({ data }) => {
        select(data.id);
        cancel();
      },
    );
  }

  return (
    <div className="grid gap-4">
      <Card
        className="flex flex-wrap items-end gap-3"
        title="Filter service plans"
      >
        <ScopeSelect
          scopes={scopes}
          value={scopeId}
          onChange={setScopeId}
          label="Assign to client or project"
        />
        <Field label="Plan source">
          <Select
            value={planId}
            onChange={(event) => setPlanId(event.target.value)}
          >
            <option value="">Custom plan</option>
            {templates.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
      </Card>
      {scope &&
        (plan ? (
          <Card className="grid gap-4">
            <h2>{plan.name}</h2>
            <ScheduleTable deliverables={plan.deliverables} />
            <ActionNotice action={action} />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                type="button"
                disabled={action.busy}
                onClick={() => assign({ templateId: plan.id })}
              >
                Assign plan
              </Button>
              <Button variant="quiet" type="button" onClick={cancel}>
                Cancel
              </Button>
            </div>
          </Card>
        ) : (
          <PlanEditor
            heading="New custom service"
            action={action}
            save={assign}
            cancel={cancel}
          />
        ))}
    </div>
  );
}

function PlanDetails({ record, template, user, refresh, close }) {
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState('deliverables');
  const [serviceAction, setServiceAction] = useState('');
  const [reason, setReason] = useState('');
  const [pauseFrom, setPauseFrom] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [pauseThrough, setPauseThrough] = useState('');
  const [propagate, setPropagate] = useState(false);
  const [changeEffective, setChangeEffective] = useState(
    new Date().toISOString().slice(0, 16),
  );
  const action = useAction(refresh);
  const endpoint =
    (template ? '/service-templates/' : '/services/') + record.id;
  const editable = can(user, 'services', template ? 'edit_template' : 'edit');
  const archivable = can(
    user,
    'services',
    template ? 'archive_template' : 'delete',
  );
  const schedule = useResource(
    !template && tab === 'schedule' && can(user, 'services', 'schedule.view')
      ? endpoint + '/schedule'
      : null,
  );
  const history = useResource(
    !template && tab === 'history' && can(user, 'services', 'history.view')
      ? endpoint + '/history'
      : null,
  );
  const assignmentPreview = useResource(
    template && propagate ? endpoint + '/assignment-preview' : null,
  );

  function save(fields) {
    void action.run(
      () => api[template ? 'put' : 'patch'](endpoint, fields),
      'Plan updated.',
      () => setEditing(false),
    );
  }

  return (
    <div className="grid gap-4">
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
            {editable && (
              <Button
                variant="secondary"
                type="button"
                onClick={() => setEditing(!editing)}
              >
                {editing ? 'Close editor' : 'Edit plan'}
              </Button>
            )}
            {template && editable && can(user, 'services', 'edit') && (
              <Button
                variant="secondary"
                type="button"
                onClick={() => setPropagate(true)}
              >
                Update existing assignments…
              </Button>
            )}
            {!template && can(user, 'services', 'share') && (
              <Button
                variant="secondary"
                type="button"
                disabled={action.busy}
                onClick={() =>
                  action.run(
                    () =>
                      api.post(endpoint + '/sharing', {
                        shared: !record.shared,
                      }),
                    'Service visibility updated.',
                  )
                }
              >
                {record.shared ? 'Make internal' : 'Mark as shared'}
              </Button>
            )}
            {archivable && (
              <Button
                variant="danger"
                disabled={action.busy}
                type="button"
                onClick={() => archiveRecord(endpoint, action, close)}
              >
                Archive
              </Button>
            )}
          </div>
        </header>
        <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
          <div>
            <dt>Starts on</dt>
            <dd>{record.startsOn ?? '—'}</dd>
          </div>
          <div>
            <dt>Ends on</dt>
            <dd>{record.endsOn ?? '—'}</dd>
          </div>
          <div>
            <dt>Service code</dt>
            <dd>{record.code || '—'}</dd>
          </div>
          <div>
            <dt>Category</dt>
            <dd>{record.category || 'General'}</dd>
          </div>
          <div>
            <dt>Default duration</dt>
            <dd>
              {record.defaultDurationDays
                ? record.defaultDurationDays + ' days'
                : '—'}
            </dd>
          </div>
          {!template && (
            <div>
              <dt>Visibility</dt>
              <dd>
                {record.shared ? 'Marked for client sharing' : 'Internal only'}
              </dd>
            </div>
          )}
        </dl>
        {!editing && <ActionNotice action={action} />}
      </Card>
      {!template && (
        <Tabs
          label="Service detail sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'deliverables', label: 'Deliverables' },
            ...(can(user, 'services', 'schedule.view')
              ? [{ value: 'schedule', label: 'Schedule' }]
              : []),
            { value: 'playbook', label: 'Playbook' },
            ...(can(user, 'services', 'history.view')
              ? [{ value: 'history', label: 'History' }]
              : []),
            { value: 'assignments', label: 'Assignments' },
          ]}
        />
      )}
      {(template || tab === 'deliverables') && (
        <Card className="grid gap-4">
          <h3>Deliverables</h3>
          <ScheduleTable deliverables={record.deliverables} />
          {record.milestones?.length > 0 && (
            <>
              <h3>Default milestones</h3>
              <ul>
                {record.milestones.map((milestone) => (
                  <li key={milestone}>{milestone}</li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}
      {!template && tab === 'playbook' && (
        <Card className="grid gap-3">
          <h3>Service playbook</h3>
          <p>Approval: {humanize(record.playbook?.approval ?? 'none')}</p>
          <p>
            Accepted evidence:{' '}
            {(record.playbook?.acceptedEvidenceTypes ?? [])
              .map(humanize)
              .join(', ') || 'Not restricted'}
          </p>
          <ol className="list-decimal pl-5">
            {(record.playbook?.checklist ?? []).map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ol>
        </Card>
      )}
      {!template && tab === 'schedule' && (
        <Card className="grid gap-4">
          <h3>Generated schedule</h3>
          <Notice error={schedule.error} />
          {schedule.data?.periods?.map((period) => (
            <div
              className="flex flex-wrap items-center gap-3 border-b border-border py-2"
              key={period.id}
            >
              <strong>
                {period.periodKey} · {humanize(period.frequency)}
              </strong>
              <Badge tone={period.makeupTarget > 0 ? 'warning' : 'neutral'}>
                Delivered {period.delivered} / {period.target} (
                {period.makeupTarget} make-up)
              </Badge>
              <span>
                {
                  schedule.data.slots.filter(
                    (slot) =>
                      slot.periodKey === period.periodKey &&
                      slot.status === 'pending',
                  ).length
                }{' '}
                pending slots
              </span>
            </div>
          ))}
          {!schedule.pending && !schedule.data?.periods?.length && (
            <p>No schedule periods generated yet.</p>
          )}
          {schedule.data?.slots?.length > 0 && (
            <Table>
              <thead>
                <tr>
                  <th>Deliverable</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th>Period</th>
                </tr>
              </thead>
              <tbody>
                {schedule.data.slots.map((slot) => (
                  <tr key={slot.id}>
                    <td>{slot.name}</td>
                    <td>{new Date(slot.dueAt).toLocaleDateString()}</td>
                    <td>{humanize(slot.status)}</td>
                    <td>{slot.periodKey}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
      {!template && tab === 'history' && (
        <Card className="grid gap-3">
          <h3>Service history</h3>
          <Notice error={history.error} />
          {history.data?.map((version) => (
            <article className="border-b border-border py-3" key={version.id}>
              <div className="flex flex-wrap justify-between gap-2">
                <strong>Version {version.version}</strong>
                <span>{new Date(version.effectiveAt).toLocaleString()}</span>
              </div>
              <p>
                {version.reason} · {version.actorName ?? 'System'}
              </p>
              {version.before && (
                <details>
                  <summary>Before and after</summary>
                  <pre className="overflow-x-auto text-xs">
                    {JSON.stringify(
                      { before: version.before, after: version.after },
                      null,
                      2,
                    )}
                  </pre>
                </details>
              )}
            </article>
          ))}
        </Card>
      )}
      {!template && tab === 'assignments' && (
        <Card className="grid gap-3">
          <h3>Assignment</h3>
          <p>
            {record.clientId ? 'Client assignment' : 'Project assignment'} ·{' '}
            {record.status}
          </p>
          <p>
            Template:{' '}
            {record.templateId ? 'Reusable service plan' : 'Custom service'}
          </p>
          <div className="flex flex-wrap gap-2">
            {can(user, 'services', 'pause') && record.status !== 'ended' && (
              <Button
                variant="secondary"
                type="button"
                onClick={() => setServiceAction('pause')}
              >
                Pause service
              </Button>
            )}
            {editable && record.status !== 'ended' && (
              <Button
                variant="danger"
                type="button"
                onClick={() => setServiceAction('end')}
              >
                End service
              </Button>
            )}
          </div>
          {(record.pauses ?? []).length > 0 && (
            <>
              <h4>Pause history</h4>
              <ul>
                {record.pauses.map((pause) => (
                  <li key={String(pause.id)}>
                    {pause.from} to {pause.through ?? 'ongoing'} —{' '}
                    {pause.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
          {(record.pauses ?? [])
            .filter((pause) => !pause.through)
            .map(
              (pause) =>
                can(user, 'services', 'pause') && (
                  <Button
                    key={String(pause.id)}
                    variant="secondary"
                    type="button"
                    onClick={() => {
                      setReason('');
                      setServiceAction('resume:' + String(pause.id));
                    }}
                  >
                    Resume service
                  </Button>
                ),
            )}
        </Card>
      )}
      <Modal
        title={
          serviceAction.startsWith('resume:')
            ? 'Resume service'
            : serviceAction === 'pause'
              ? 'Pause service'
              : 'End service'
        }
        open={Boolean(serviceAction)}
        onClose={() => setServiceAction('')}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const effectiveAt = new Date().toISOString();
            const payload = { reason, effectiveAt };
            const operation =
              serviceAction === 'pause'
                ? api.post(endpoint + '/pause', {
                    ...payload,
                    from: pauseFrom,
                    through: pauseThrough || null,
                  })
                : serviceAction.startsWith('resume:')
                  ? api.post(
                      endpoint + '/resume/' + serviceAction.slice(7),
                      payload,
                    )
                  : api.post(endpoint + '/end', payload);
            void action.run(
              () => operation,
              'Service updated.',
              () => setServiceAction(''),
            );
          }}
        >
          <Field label="Reason">
            <Input
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          {serviceAction === 'pause' && (
            <>
              <Field label="Pause from">
                <Input
                  type="date"
                  required
                  value={pauseFrom}
                  onChange={(event) => setPauseFrom(event.target.value)}
                />
              </Field>
              <Field label="Pause through (optional)">
                <Input
                  type="date"
                  value={pauseThrough}
                  onChange={(event) => setPauseThrough(event.target.value)}
                />
              </Field>
            </>
          )}
          <ActionNotice action={action} />
          <div className="flex justify-end gap-2">
            <Button
              variant="quiet"
              type="button"
              onClick={() => setServiceAction('')}
            >
              Cancel
            </Button>
            <Button
              variant={serviceAction === 'end' ? 'danger' : 'primary'}
              disabled={action.busy}
            >
              Save
            </Button>
          </div>
        </form>
      </Modal>
      <Modal
        title="Preview template updates"
        open={propagate}
        onClose={() => setPropagate(false)}
      >
        <div className="grid gap-4">
          <Notice error={assignmentPreview.error} />
          <p>
            This preview lists the assignments that will receive the current
            template values as a new immutable service version.
          </p>
          {assignmentPreview.data?.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Assignment</th>
                  <th>Client</th>
                  <th>Fields to update</th>
                </tr>
              </thead>
              <tbody>
                {assignmentPreview.data.map((item) => (
                  <tr key={item.id}>
                    <td>{item.name}</td>
                    <td>{item.clientId}</td>
                    <td>{item.changes.join(', ') || 'No differences'}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            !assignmentPreview.pending && (
              <p>No accessible assignments use this template.</p>
            )
          )}
          <Field label="Reason">
            <Input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <Field label="Effective date and time">
            <Input
              type="datetime-local"
              value={changeEffective}
              onChange={(event) => setChangeEffective(event.target.value)}
            />
          </Field>
          <ActionNotice action={action} />
          <div className="flex justify-end gap-2">
            <Button
              variant="quiet"
              type="button"
              onClick={() => setPropagate(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              type="button"
              disabled={
                action.busy || assignmentPreview.pending || !reason.trim()
              }
              onClick={() =>
                action.run(
                  () =>
                    api.post(endpoint + '/update-assignments', {
                      confirm: true,
                      reason,
                      effectiveAt: new Date(changeEffective).toISOString(),
                    }),
                  'Assignments updated.',
                  () => {
                    setPropagate(false);
                    setReason('');
                  },
                )
              }
            >
              Apply to listed assignments
            </Button>
          </div>
        </div>
      </Modal>
      <Modal
        title="Edit service plan"
        open={editing}
        onClose={() => setEditing(false)}
        width="max-w-5xl"
      >
        {editing && (
          <PlanEditor
            key={record.id}
            heading="Edit service plan"
            initial={record}
            action={action}
            versioned={!template}
            save={save}
            cancel={() => setEditing(false)}
          />
        )}
      </Modal>
    </div>
  );
}

function PlanList({ user, template, recordId, select }) {
  const [revision, setRevision] = useState(0);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [category, setCategory] = useState('all');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [density, setDensity] = useState('compact');
  const refresh = () => setRevision((value) => value + 1);
  const base = template ? '/service-templates' : '/services';
  const options = useResource(
    template ? null : '/scope-options?module=services',
  );
  const scopes = options.data?.scopes ?? [];
  const scope = scopes.find((item) => scopeKey(item) === filter);
  const listUrl = template
    ? `${base}?${new URLSearchParams({ search, page: String(page), pageSize: '20' })}`
    : `${urlWithScope(base, scope)}${urlWithScope(base, scope).includes('?') ? '&' : '?'}${new URLSearchParams({ search, status, category, page: String(page), pageSize: '20' })}`;
  const records = useResource(listUrl, revision);
  const selection = useResource(
    recordId ? base + '/' + encodeURIComponent(recordId) : null,
    revision,
  );
  const canCreate = can(
    user,
    'services',
    template ? 'create_template' : 'create',
  );
  const plans = useResource(
    !template && canCreate && creating ? '/service-templates' : null,
    revision,
  );
  const action = useAction(refresh);
  const cancel = () => setCreating(false);
  const rows = template
    ? Array.isArray(records.data)
      ? records.data
      : (records.data?.items ?? [])
    : (records.data?.items ?? []);
  const totalRows = template
    ? (records.data?.total ?? rows.length)
    : (records.data?.total ?? 0);

  return (
    <div className="grid gap-4">
      <Notice error={options.error || plans.error || selection.error} />
      <FilterToolbar>
        <div className="flex flex-wrap items-end gap-3">
          {!template && (
            <ScopeSelect
              scopes={scopes}
              filter
              value={filter}
              label="Filter services by client or project"
              onChange={(value) => {
                setFilter(value);
                select(null);
              }}
            />
          )}
          <DebouncedSearch
            aria-label="Search services"
            value={search}
            onSearch={(term) => {
              setSearch(term);
              setPage(1);
            }}
            placeholder="Search plan name or code"
            className="max-w-sm"
          />
          {!template && (
            <FilterSelect
              label="Status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
              <option value="ended">Ended</option>
            </FilterSelect>
          )}
          {!template && (
            <FilterSelect
              label="Service type"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value);
                setPage(1);
              }}
            >
              <option value="all">All types</option>
              {['General', 'SEO', 'GMB', 'Ads', 'Social', 'Content'].map(
                (item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ),
              )}
            </FilterSelect>
          )}
          {canCreate && (
            <Button
              variant="primary"
              type="button"
              onClick={() => setCreating(!creating)}
            >
              {creating
                ? 'Close form'
                : template
                  ? 'New reusable plan'
                  : 'Assign service'}
            </Button>
          )}
        </div>
      </FilterToolbar>
      {!template && records.data?.summary && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="Assigned services"
            value={records.data.summary.total}
            icon={Layers3}
            tone="primary"
            note="Matches the selected scope and search"
          />
          <StatCard
            label="Active"
            value={records.data.summary.active}
            icon={Activity}
            tone="success"
          />
          <StatCard
            label="Paused"
            value={records.data.summary.paused}
            icon={CirclePause}
            tone="warning"
          />
          <StatCard
            label="Ended"
            value={records.data.summary.ended}
            icon={RotateCcw}
            tone="info"
          />
        </div>
      )}
      <Modal
        title={template ? 'New reusable service plan' : 'Assign service'}
        open={creating}
        onClose={cancel}
        width="max-w-5xl"
      >
        {creating &&
          (template ? (
            <PlanEditor
              heading="New reusable plan"
              action={action}
              cancel={cancel}
              save={(fields) =>
                action.run(
                  () => api.post(base, fields),
                  'Plan created.',
                  ({ data }) => {
                    select(data.id);
                    cancel();
                  },
                )
              }
            />
          ) : (
            <NewAssignment
              scopes={scopes}
              templates={plans.data ?? []}
              refresh={refresh}
              select={select}
              cancel={cancel}
            />
          ))}
      </Modal>
      <LoadState
        resource={records}
        empty={
          template
            ? 'No reusable plans yet.'
            : 'No services assigned to this scope.'
        }
      />
      {!template && !records.pending && !records.error && rows.length === 0 && (
        <EmptyState>No assigned services match these filters.</EmptyState>
      )}
      {template && !records.pending && !records.error && rows.length === 0 && (
        <EmptyState>No reusable plans match this search.</EmptyState>
      )}
      {rows.length > 0 && (
        <Card
          title={
            template
              ? `Reusable plans · ${totalRows}`
              : `Assigned services · ${totalRows}`
          }
          action={<TableDensityToggle value={density} onChange={setDensity} />}
          className="shadow-sm"
        >
          <Table density={density}>
            <thead>
              <tr>
                <th scope="col">Plan</th>
                {!template && <th scope="col">Client or project</th>}
                <th scope="col">Deliverables</th>
                <th scope="col">Frequencies</th>
                {!template && (
                  <>
                    <th scope="col">Current period</th>
                    <th scope="col">Status</th>
                    <th scope="col">Visibility</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr
                  key={item.id}
                  className={
                    recordId === item.id ? 'bg-primary-soft' : undefined
                  }
                >
                  <td>
                    <Button
                      variant="quiet"
                      type="button"
                      onClick={() => select(item.id)}
                    >
                      {item.name}
                    </Button>
                    {!template && (
                      <small>
                        {item.templateId ? 'From reusable plan' : 'Custom plan'}
                      </small>
                    )}
                  </td>
                  {!template && (
                    <td>
                      {scopes.find(
                        (entry) => scopeKey(entry) === scopeKey(item),
                      )?.label ?? 'Assigned scope'}
                    </td>
                  )}
                  <td>{item.deliverables.length}</td>
                  <td>
                    {[
                      ...new Set(
                        item.deliverables.map(({ frequency }) =>
                          humanize(frequency),
                        ),
                      ),
                    ].join(', ')}
                  </td>
                  {!template && (
                    <>
                      <td>
                        {item.currentPeriod?.delivered ?? 0} /{' '}
                        {item.currentPeriod?.target ?? 0}
                      </td>
                      <td>
                        <Badge
                          tone={
                            item.status === 'active'
                              ? 'success'
                              : item.status === 'paused'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {humanize(item.status)}
                        </Badge>
                      </td>
                      <td>{item.shared ? 'Shared' : 'Internal'}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {totalRows > 0 && (
        <Pagination
          page={records.data?.page ?? 1}
          pages={Math.ceil(totalRows / (records.data?.pageSize ?? 20))}
          onPageChange={setPage}
          label="Service pages"
        />
      )}
      {selection.pending && <Notice>Loading plan…</Notice>}
      {selection.data && (
        <SideDrawer
          title={selection.data.name}
          open
          onClose={() => select(null)}
        >
          <PlanDetails
            key={selection.data.id}
            record={selection.data}
            template={template}
            user={user}
            refresh={refresh}
            close={() => select(null)}
          />
        </SideDrawer>
      )}
    </div>
  );
}

export function ServiceManagement({ user }) {
  const [params, setParams] = useSearchParams();
  const template = params.get('tab') === 'plans';
  const select = (id) =>
    setParams({ ...(template && { tab: 'plans' }), ...(id && { record: id }) });
  return (
    <>
      <PageHeading title="Service Management" />
      <Tabs
        label="Service Management sections"
        tabs={[
          { value: 'assigned', label: 'Assigned services' },
          { value: 'plans', label: 'Reusable plans' },
        ]}
        value={template ? 'plans' : 'assigned'}
        onChange={(value) => setParams(value === 'plans' ? { tab: value } : {})}
      />
      <PlanList
        key={String(template)}
        user={user}
        template={template}
        recordId={params.get('record')}
        select={select}
      />
    </>
  );
}
