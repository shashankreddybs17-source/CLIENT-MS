import api from '../../api/client.js';
import { Link, useSearchParams } from 'react-router-dom';
import { useState, useRef } from 'react';
import {
  Field,
  Notice,
  PageHeading,
  Button,
  Select,
  Textarea,
  Table,
  Tabs,
  Card,
  Modal,
  Input,
  Badge,
  DataTableFooter,
  EmptyState,
  FilterToolbar,
  DebouncedSearch,
  SideDrawer,
  FilterSelect,
  TableDensityToggle,
  StatCard,
  requestConfirmation,
} from '../../components/ui.jsx';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Archive,
  CalendarDays,
  CirclePause,
  ClipboardCheck,
  Layers3,
  MoreHorizontal,
  Plus,
  ExternalLink,
  RotateCcw,
  Users,
} from 'lucide-react';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { field, frequencies, humanize } from '../operations/definitions.js';
import { RiskList } from '../risks/RiskWorkspace.jsx';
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
const renewalFields = [
  field('renewalAt', 'Renewal date', 'date'),
  field('renewalType', 'Renewal type'),
  field('noticePeriodDays', 'Notice period (days)', 'number', { min: 0 }),
  field('autoRenewal', 'Automatic renewal', 'checkbox'),
];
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
  onDirtyChange,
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
    const renewalValues = versioned ? formValues(form, renewalFields) : {};
    save({
      ...details,
      ...renewalValues,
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
      <form
        className="grid gap-4"
        onChange={() => onDirtyChange?.(true)}
        onSubmit={submit}
      >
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
                    onClick={() => {
                      setRows((current) =>
                        current.filter((row) => row.key !== key),
                      );
                      onDirtyChange?.(true);
                    }}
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
            <legend>Renewal information</legend>
            <FormFields fields={renewalFields} record={initial} />
          </fieldset>
        )}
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
              onDirtyChange?.(true);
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
  const custom = planId === 'custom';
  const people = useResource(
    scope
      ? '/scope-options?module=services&' +
          new URLSearchParams({
            clientId: String(scope.clientId),
            ...(scope.projectId && { projectId: String(scope.projectId) }),
          })
      : null,
  );
  const action = useAction(refresh);
  const [validationError, setValidationError] = useState('');
  const [dirty, setDirty] = useState(false);

  async function closeSafely() {
    if (action.busy) return;
    if (dirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard service assignment?',
        message: 'Your unsaved service assignment will be lost.',
        confirmLabel: 'Discard assignment',
        danger: true,
      });
      if (!confirmed) return;
    }
    cancel();
  }

  function assign(fields) {
    const form = document.getElementById('service-assignment-form');
    if (!form?.checkValidity()) {
      form?.reportValidity();
      return;
    }
    const values = new FormData(form);
    const startsOn = String(values.get('startsOn') ?? '');
    const renewalAt = String(values.get('renewalAt') ?? '');
    if (renewalAt && startsOn && renewalAt <= startsOn) {
      setValidationError('Renewal date must be after the service start date.');
      form.elements.renewalAt.focus();
      return;
    }
    setValidationError('');
    void action.run(
      () =>
        api.post('/services', {
          ...scopeOf(scope),
          ...fields,
          ownerId: values.get('ownerId') || null,
          deliveryTeamIds: values.getAll('deliveryTeamIds'),
          priority: values.get('priority'),
          startsOn: fields.startsOn ?? values.get('startsOn') ?? null,
          scope: fields.scope ?? values.get('scope'),
          renewalAt: values.get('renewalAt') || null,
          renewalType: values.get('renewalType') || null,
          noticePeriodDays: values.get('noticePeriodDays')
            ? Number(values.get('noticePeriodDays'))
            : null,
          autoRenewal: values.get('autoRenewal') === 'on',
          notes: values.get('assignmentNotes'),
        }),
      'Service assigned.',
      ({ data }) => {
        select(data.id);
        setDirty(false);
        cancel();
      },
    );
  }

  return (
    <SideDrawer
      title="Assign service"
      open
      onClose={closeSafely}
      width="max-w-2xl"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button
            variant="ghost"
            type="button"
            onClick={closeSafely}
            disabled={action.busy}
          >
            Cancel
          </Button>
          {planId !== 'custom' && (
            <Button
              variant="primary"
              type="submit"
              form="service-assignment-form"
              disabled={action.busy || !scope || !plan}
            >
              {action.busy ? 'Assigning…' : 'Assign service'}
            </Button>
          )}
        </div>
      }
    >
      <form
        id="service-assignment-form"
        className="grid gap-5"
        onChange={() => setDirty(true)}
        onSubmit={(event) => {
          event.preventDefault();
          if (!plan) return;
          const form = event.currentTarget;
          const values = new FormData(form);
          const startsOn = String(values.get('startsOn') ?? '');
          const renewalAt = String(values.get('renewalAt') ?? '');
          if (renewalAt && startsOn && renewalAt <= startsOn) {
            setValidationError(
              'Renewal date must be after the service start date.',
            );
            form.elements.renewalAt.focus();
            return;
          }
          setValidationError('');
          assign({ templateId: plan.id });
        }}
      >
        <Card className="grid gap-4" title="Assignment details">
          <div className="grid gap-4 sm:grid-cols-2">
            <ScopeSelect
              scopes={scopes}
              value={scopeId}
              onChange={(value) => {
                setScopeId(value);
                setDirty(true);
              }}
              label="Client or project"
            />
            <Field label="Service plan">
              <Select
                required
                value={planId}
                onChange={(event) => {
                  setPlanId(event.target.value);
                  setDirty(true);
                }}
              >
                <option value="">Choose a plan</option>
                <option value="custom">Create a custom service</option>
                {templates.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Account owner" required>
              <Select name="ownerId" defaultValue="" required>
                <option value="">Choose an owner</option>
                {(people.data?.people ?? []).map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Delivery team" required>
              <Select
                name="deliveryTeamIds"
                multiple
                required
                aria-label="Delivery team"
                className="min-h-24"
              >
                {(people.data?.people ?? []).map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Start date">
              <Input
                name="startsOn"
                type="date"
                required
                defaultValue={new Date().toISOString().slice(0, 10)}
              />
            </Field>
            <Field label="Renewal date">
              <Input name="renewalAt" type="date" />
            </Field>
            <Field label="Renewal type">
              <Input name="renewalType" maxLength={80} />
            </Field>
            <Field label="Notice period (days)">
              <Input name="noticePeriodDays" type="number" min="0" max="3650" />
            </Field>
            <Field label="Automatic renewal">
              <Input name="autoRenewal" type="checkbox" />
            </Field>
            <Field label="Priority" required>
              <Select name="priority" defaultValue="normal" required>
                {['low', 'normal', 'high', 'urgent'].map((value) => (
                  <option key={value} value={value}>
                    {humanize(value)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Scope" required>
              <Textarea
                name="scope"
                rows={3}
                maxLength={4000}
                required
                defaultValue={plan?.scope ?? ''}
                onChange={(event) => {
                  const counter = document.getElementById(
                    'service-scope-count',
                  );
                  if (counter)
                    counter.textContent = `${event.target.value.length}/4000`;
                }}
              />
              <small id="service-scope-count">
                {(plan?.scope ?? '').length}/4000
              </small>
            </Field>
            <Field label="Notes">
              <Textarea name="assignmentNotes" rows={3} maxLength={4000} />
              <small>Internal notes · 0/4000</small>
            </Field>
          </div>
          <Notice error={people.error || validationError || action.error} />
        </Card>
      </form>
      {plan ? (
        <Card title="Selected service details" className="grid gap-3">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary-soft text-primary">
              <Layers3 size={20} />
            </span>
            <div>
              <h3 className="m-0">{plan.name}</h3>
              <p className="mb-0 mt-1 text-sm text-text-secondary">
                {plan.description || 'No description provided.'}
              </p>
              <div className="mt-2 flex gap-2">
                <Badge tone="info">
                  Delivery ·{' '}
                  {[
                    ...new Set(
                      plan.deliverables.map((item) => humanize(item.frequency)),
                    ),
                  ].join(', ')}
                </Badge>
                <Badge tone="primary">
                  Type · {plan.category || 'General'}
                </Badge>
              </div>
            </div>
          </div>
          <ScheduleTable deliverables={plan.deliverables} />
        </Card>
      ) : custom ? (
        <PlanEditor
          heading="Custom service plan"
          action={action}
          save={(fields) => assign(fields)}
          cancel={cancel}
        />
      ) : (
        <EmptyState>
          Select a service plan to review its deliverables before assigning it.
        </EmptyState>
      )}
      <p className="text-xs text-text-muted">
        Choose delivery team members from the selected client or project's
        authorized staff. Access check is not available in this module.
      </p>
    </SideDrawer>
  );
}

function PlanDetails({ record, template, user, refresh, close }) {
  const [editing, setEditing] = useState(false);
  const [editingDirty, setEditingDirty] = useState(false);
  const [params, setParams] = useSearchParams();
  const tab = params.get('section') || (template ? 'deliverables' : 'overview');
  const setTab = (value) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set('section', value);
      return next;
    });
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
  async function closeEditor() {
    if (action.busy) return;
    if (editingDirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard service plan changes?',
        message: 'Your unsaved service plan changes will be lost.',
        confirmLabel: 'Discard changes',
        danger: true,
      });
      if (!confirmed) return;
    }
    setEditing(false);
    setEditingDirty(false);
  }
  const endpoint =
    (template ? '/service-templates/' : '/services/') + record.id;
  const editable =
    !record.archivedAt &&
    can(user, 'services', template ? 'edit_template' : 'edit');
  const archivable =
    !record.archivedAt &&
    can(user, 'services', template ? 'archive_template' : 'delete');
  const schedule = useResource(
    !template &&
      ['timeline', 'overview'].includes(tab) &&
      can(user, 'services', 'schedule.view')
      ? endpoint + '/schedule'
      : null,
  );
  const history = useResource(
    !template && tab === 'more-history' && can(user, 'services', 'history.view')
      ? endpoint + '/history'
      : null,
  );
  const activity = useResource(
    !template && tab === 'activity' ? endpoint + '/activity' : null,
  );
  const scopeParams = new URLSearchParams({
    clientId: String(record.clientId),
    ...(record.projectId && { projectId: String(record.projectId) }),
  });
  const teamOptions = useResource(
    !template ? '/scope-options?module=services&' + scopeParams : null,
  );
  const projects = useResource(
    !template &&
      ['overview', 'projects'].includes(tab) &&
      can(user, 'projects', 'view')
      ? '/projects/directory?' +
          new URLSearchParams({
            serviceId: record.id,
            page: '1',
            pageSize: '50',
          })
      : null,
  );
  const tasks = useResource(
    !template &&
      ['overview', 'tasks'].includes(tab) &&
      can(user, 'tasks', 'view')
      ? '/tasks?' +
          new URLSearchParams({
            serviceId: record.id,
            page: '1',
            pageSize: '100',
          })
      : null,
  );
  const linkedWork = useResource(
    !template &&
      can(user, 'work', 'view') &&
      ['overview', 'approvals'].includes(tab)
      ? '/work?' +
          new URLSearchParams({
            serviceId: record.id,
            page: '1',
            pageSize: '100',
          })
      : null,
  );
  const approvals = useResource(
    !template &&
      can(user, 'approvals', 'view') &&
      ['overview', 'approvals'].includes(tab)
      ? '/approvals?' + scopeParams
      : null,
  );
  const serviceRisks = useResource(
    !template && tab === 'overview' && can(user, 'risks', 'view')
      ? '/risks?' +
          new URLSearchParams({ scopeType: 'service', scopeId: record.id })
      : null,
  );
  const riskStaff = teamOptions.data?.people ?? [];
  const assignmentPreview = useResource(
    template && propagate ? endpoint + '/assignment-preview' : null,
  );
  const workIds = new Set(
    (linkedWork.data?.items ?? []).map((item) => String(item.id)),
  );
  const linkedApprovals = (approvals.data ?? []).filter((item) =>
    workIds.has(String(item.workId)),
  );
  const currentPeriodRows = (schedule.data?.periods ?? []).filter(
    (period) =>
      period.periodStart <= new Date().toISOString().slice(0, 10) &&
      period.periodEnd >= new Date().toISOString().slice(0, 10),
  );
  const currentTarget = currentPeriodRows.reduce(
    (sum, period) => sum + (period.target ?? 0),
    0,
  );
  const currentDelivered = currentPeriodRows.reduce(
    (sum, period) => sum + (period.delivered ?? 0),
    0,
  );
  const deliveryProgress = currentTarget
    ? Math.min(100, Math.round((currentDelivered / currentTarget) * 100))
    : 0;
  const owner = riskStaff.find(
    (person) => String(person.id) === String(record.ownerId),
  );
  const deliveryTeam = riskStaff.filter((person) =>
    (record.deliveryTeamIds ?? []).some(
      (id) => String(id) === String(person.id),
    ),
  );

  function save(fields) {
    void action.run(
      () => api[template ? 'put' : 'patch'](endpoint, fields),
      'Plan updated.',
      () => {
        setEditing(false);
        setEditingDirty(false);
      },
    );
  }

  return (
    <div className="grid gap-4">
      <Card className="grid gap-4">
        {!template ? (
          <div className="grid gap-4">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <Button
                  variant="ghost"
                  icon={ArrowLeft}
                  aria-label="Back to service assignments"
                  type="button"
                  onClick={close}
                />
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-primary-soft text-primary">
                  <Layers3 size={22} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="m-0">{record.name}</h2>
                    <Badge
                      tone={
                        record.status === 'active'
                          ? 'success'
                          : record.status === 'paused'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {humanize(record.status)}
                    </Badge>
                  </div>
                  <p className="mb-0 mt-1 text-sm text-text-secondary">
                    {record.code || `SVC-${record.id.slice(-6).toUpperCase()}`}{' '}
                    ·{' '}
                    {teamOptions.data?.scopes
                      ?.find(
                        (item) =>
                          String(item.clientId) === String(record.clientId) &&
                          String(item.projectId ?? '') ===
                            String(record.projectId ?? ''),
                      )
                      ?.label?.replace(/^Client · /, '')
                      .replace(/^Project · /, '') ?? 'Assigned client'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {editable && (
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => setEditing(true)}
                  >
                    Edit service
                  </Button>
                )}
                {editable && (
                  <Button
                    variant="secondary"
                    icon={Plus}
                    type="button"
                    onClick={() => setEditing(true)}
                  >
                    Add deliverable
                  </Button>
                )}
                {can(user, 'services', 'pause') &&
                  record.status !== 'ended' && (
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={() =>
                        record.status === 'paused'
                          ? setServiceAction(
                              'resume:' +
                                String(
                                  (record.pauses ?? []).find(
                                    (pause) => !pause.through,
                                  )?.id ?? '',
                                ),
                            )
                          : setServiceAction('pause')
                      }
                    >
                      {record.status === 'paused'
                        ? 'Resume service'
                        : 'Pause service'}
                    </Button>
                  )}
                {editable && (
                  <details className="relative">
                    <summary className="flex min-h-10 cursor-pointer list-none items-center rounded-xl border border-border px-3 text-sm font-medium">
                      More
                    </summary>
                    <div className="absolute right-0 z-10 mt-2 grid min-w-40 gap-1 rounded-xl border border-border bg-white p-2 shadow-lg">
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() => setServiceAction('end')}
                      >
                        End service
                      </Button>
                      {archivable && (
                        <Button
                          variant="ghost"
                          type="button"
                          onClick={() => archiveRecord(endpoint, action, close)}
                        >
                          Archive service
                        </Button>
                      )}
                    </div>
                  </details>
                )}
              </div>
            </header>
            <div className="grid gap-3 rounded-xl border border-border bg-page/60 p-3 sm:grid-cols-2 xl:grid-cols-6">
              <div>
                <small className="text-text-muted">Client</small>
                <p className="m-0 font-medium">
                  {teamOptions.data?.scopes
                    ?.find(
                      (item) =>
                        String(item.clientId) === String(record.clientId),
                    )
                    ?.label?.replace(/^Client · /, '')
                    .replace(/^Project · /, '') ?? 'Assigned client'}
                </p>
              </div>
              <div>
                <small className="text-text-muted">Owner</small>
                <p className="m-0 font-medium">{owner?.name ?? 'Unassigned'}</p>
              </div>
              <div>
                <small className="text-text-muted">Delivery team</small>
                <p className="m-0 font-medium">
                  {deliveryTeam.length
                    ? `${deliveryTeam.length} member${deliveryTeam.length === 1 ? '' : 's'}`
                    : 'Not assigned'}
                </p>
              </div>
              <div>
                <small className="text-text-muted">Delivery progress</small>
                <p className="m-0 font-medium tabular-nums">
                  {currentTarget ? `${deliveryProgress}%` : 'No target yet'}
                </p>
              </div>
              <div>
                <small className="text-text-muted">Start date</small>
                <p className="m-0 font-medium">{record.startsOn ?? '—'}</p>
              </div>
              <div>
                <small className="text-text-muted">Renewal</small>
                <p className="m-0 font-medium">
                  {record.renewalAt ?? 'Not scheduled'}
                </p>
              </div>
            </div>
            {!editing && <ActionNotice action={action} />}
          </div>
        ) : (
          <>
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
                    {record.shared
                      ? 'Marked for client sharing'
                      : 'Internal only'}
                  </dd>
                </div>
              )}
            </dl>
            {!editing && <ActionNotice action={action} />}
          </>
        )}
      </Card>
      {!template && (
        <Tabs
          label="Service detail sections"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'overview', label: 'Overview' },
            { value: 'deliverables', label: 'Deliverables' },
            ...(can(user, 'projects', 'view')
              ? [{ value: 'projects', label: 'Projects' }]
              : []),
            ...(can(user, 'tasks', 'view')
              ? [{ value: 'tasks', label: 'Tasks' }]
              : []),
            ...(can(user, 'approvals', 'view')
              ? [{ value: 'approvals', label: 'Approvals' }]
              : []),
            ...(can(user, 'services', 'schedule.view')
              ? [{ value: 'timeline', label: 'Timeline' }]
              : []),
            { value: 'renewal', label: 'Renewal' },
            ...(can(user, 'risks', 'view')
              ? [{ value: 'risks', label: 'Risks' }]
              : []),
            { value: 'activity', label: 'Activity' },
          ]}
        />
      )}
      {!template && (
        <div className="flex justify-end">
          <Field label="More service details">
            <Select
              value={
                ['more-playbook', 'more-history', 'more-assignments'].includes(
                  tab,
                )
                  ? tab
                  : ''
              }
              onChange={(event) =>
                event.target.value && setTab(event.target.value)
              }
            >
              <option value="">More…</option>
              <option value="more-playbook">Playbook</option>
              {can(user, 'services', 'history.view') && (
                <option value="more-history">History</option>
              )}
              <option value="more-assignments">Assignment controls</option>
            </Select>
          </Field>
        </div>
      )}
      {!template && tab === 'overview' && (
        <div className="grid gap-4 xl:grid-cols-3">
          <Card title="Scope summary" className="grid content-start gap-3">
            <p className="m-0 whitespace-pre-wrap text-sm text-text-secondary">
              {record.scope || 'No service scope has been recorded.'}
            </p>
            {record.exclusions && (
              <p className="m-0 text-sm">
                <strong>Exclusions</strong>
                <br />
                {record.exclusions}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <small className="text-text-muted">Priority</small>
                <p className="m-0 font-medium">
                  {humanize(record.priority ?? 'normal')}
                </p>
              </div>
              <div>
                <small className="text-text-muted">Visibility</small>
                <p className="m-0 font-medium">
                  {record.shared ? 'Shared' : 'Internal only'}
                </p>
              </div>
            </div>
          </Card>
          <Card title="Deliverables" className="grid content-start gap-3">
            {(record.deliverables ?? []).length ? (
              record.deliverables.map((item) => (
                <div
                  key={String(item.deliverableId ?? item.name)}
                  className="flex items-center justify-between gap-3 border-b border-border py-2 text-sm"
                >
                  <div>
                    <strong>{item.name}</strong>
                    <p className="m-0 text-xs text-text-muted">
                      {humanize(item.frequency)} · target {item.target}
                    </p>
                  </div>
                  <Badge tone={item.evidenceRequired ? 'info' : 'neutral'}>
                    {item.evidenceRequired
                      ? 'Evidence required'
                      : 'Evidence optional'}
                  </Badge>
                </div>
              ))
            ) : (
              <EmptyState compact>No deliverables are configured.</EmptyState>
            )}
          </Card>
          <Card title="Key details" className="grid content-start gap-3">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt>Type</dt>
                <dd>{record.category || 'General'}</dd>
              </div>
              <div>
                <dt>Delivery</dt>
                <dd>
                  {[
                    ...new Set(
                      (record.deliverables ?? []).map((item) =>
                        humanize(item.frequency),
                      ),
                    ),
                  ].join(', ') || 'Not configured'}
                </dd>
              </div>
              <div>
                <dt>Owner</dt>
                <dd>{owner?.name ?? 'Unassigned'}</dd>
              </div>
              <div>
                <dt>Team</dt>
                <dd>
                  {deliveryTeam.map((person) => person.name).join(', ') ||
                    'Not assigned'}
                </dd>
              </div>
              <div>
                <dt>Current target</dt>
                <dd>{currentTarget || '—'}</dd>
              </div>
              <div>
                <dt>Delivered</dt>
                <dd>
                  {currentTarget
                    ? `${currentDelivered} (${deliveryProgress}%)`
                    : '—'}
                </dd>
              </div>
            </dl>
          </Card>
          <Card title="Linked projects" className="grid content-start gap-3">
            <Notice error={projects.error} />
            {projects.pending && (
              <div className="h-12 animate-pulse rounded-lg bg-primary-soft" />
            )}
            {projects.data?.items?.length
              ? projects.data.items.slice(0, 4).map((project) => (
                  <Link
                    className="flex items-center justify-between gap-2 border-b border-border py-2 text-sm"
                    key={project.id}
                    to={'/projects/' + project.id}
                  >
                    {project.name}
                    <ExternalLink size={15} />
                  </Link>
                ))
              : !projects.pending && (
                  <EmptyState compact>
                    {can(user, 'projects', 'view')
                      ? 'No projects are linked to this service.'
                      : 'Projects are not available to your role.'}
                  </EmptyState>
                )}
          </Card>
          <Card title="Tasks" className="grid content-start gap-3">
            <Notice error={tasks.error} />
            <p className="m-0 text-sm text-text-secondary">
              {tasks.data?.summary
                ? `${tasks.data.summary.open} open · ${tasks.data.summary.inProgress} in progress · ${tasks.data.summary.blocked} blocked · ${tasks.data.summary.overdue} overdue`
                : 'Task summary is not available yet.'}
            </p>
            <Link
              className="text-sm font-medium text-primary"
              to={'/tasks?serviceId=' + record.id}
            >
              View linked tasks
            </Link>
          </Card>
          <Card title="Approvals" className="grid content-start gap-3">
            <Notice error={approvals.error || linkedWork.error} />
            {linkedApprovals.length ? (
              linkedApprovals.slice(0, 4).map((item) => (
                <div
                  className="flex items-center justify-between gap-2 border-b border-border py-2 text-sm"
                  key={item.id}
                >
                  <span>{item.name}</span>
                  <Badge
                    tone={
                      item.stage === 'approved'
                        ? 'success'
                        : item.stage === 'changes_requested'
                          ? 'warning'
                          : 'info'
                    }
                  >
                    {humanize(item.stage)}
                  </Badge>
                </div>
              ))
            ) : (
              <EmptyState compact>
                {can(user, 'approvals', 'view') && can(user, 'work', 'view')
                  ? 'No approvals are linked to service work.'
                  : 'Approvals are not available to your role.'}
              </EmptyState>
            )}
            <Link
              className="text-sm font-medium text-primary"
              to={'/approvals?' + scopeParams}
            >
              View approvals
            </Link>
          </Card>
          <Card
            title="Delivery performance"
            className="grid content-start gap-3"
          >
            <p className="m-0 text-sm text-text-secondary">
              Current-period delivery from scheduled service records.
            </p>
            <p className="m-0 font-display text-3xl font-semibold tabular-nums">
              {currentTarget ? `${deliveryProgress}%` : '—'}
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-primary-soft">
              <span
                className="block h-full rounded-full bg-primary"
                style={{ width: `${deliveryProgress}%` }}
              />
            </div>
            <p className="m-0 text-sm">
              {currentDelivered} of {currentTarget} units delivered
            </p>
          </Card>
          <Card title="Open risks" className="grid content-start gap-3">
            <Notice error={serviceRisks.error} />
            {serviceRisks.data?.length ? (
              serviceRisks.data.slice(0, 3).map((risk) => (
                <div
                  className="flex items-center justify-between gap-2 border-b border-border py-2 text-sm"
                  key={risk.id}
                >
                  <span>{risk.title}</span>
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
                </div>
              ))
            ) : (
              <EmptyState compact>
                {can(user, 'risks', 'view')
                  ? 'No open service risks.'
                  : 'Risks are not available to your role.'}
              </EmptyState>
            )}
          </Card>
          <Card
            title="Renewal information"
            className="grid content-start gap-3"
          >
            <p className="m-0 text-sm">
              {record.renewalAt
                ? `Renewal date: ${record.renewalAt}`
                : 'No renewal date is scheduled.'}
            </p>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt>Type</dt>
                <dd>{record.renewalType || 'Not specified'}</dd>
              </div>
              <div>
                <dt>Notice</dt>
                <dd>
                  {record.noticePeriodDays == null
                    ? 'Not specified'
                    : `${record.noticePeriodDays} days`}
                </dd>
              </div>
              <div>
                <dt>Auto-renewal</dt>
                <dd>{record.autoRenewal ? 'Enabled' : 'Disabled'}</dd>
              </div>
            </dl>
          </Card>
        </div>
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
      {!template && tab === 'projects' && (
        <Card title={`Linked projects · ${projects.data?.total ?? 0}`}>
          <Notice error={projects.error} />
          {projects.data?.items?.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Status</th>
                  <th>Due date</th>
                  <th>Progress</th>
                </tr>
              </thead>
              <tbody>
                {projects.data.items.map((project) => (
                  <tr key={project.id}>
                    <td>
                      <Link
                        className="font-medium text-primary"
                        to={'/projects/' + project.id}
                      >
                        {project.name}
                      </Link>
                      <small className="block">{project.code}</small>
                    </td>
                    <td>
                      <Badge
                        tone={
                          project.status === 'active' ? 'success' : 'neutral'
                        }
                      >
                        {humanize(project.status)}
                      </Badge>
                    </td>
                    <td>
                      {project.dueAt
                        ? new Date(project.dueAt).toLocaleDateString()
                        : '—'}
                    </td>
                    <td>
                      {project.progress == null ? '—' : `${project.progress}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            !projects.pending && (
              <EmptyState>No projects are linked to this service.</EmptyState>
            )
          )}
        </Card>
      )}
      {!template && tab === 'tasks' && (
        <Card title={`Linked tasks · ${tasks.data?.total ?? 0}`}>
          <Notice error={tasks.error} />
          {tasks.data?.items?.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Due date</th>
                </tr>
              </thead>
              <tbody>
                {tasks.data.items.map((task) => (
                  <tr key={task.id}>
                    <td>{task.name}</td>
                    <td>
                      <Badge
                        tone={
                          task.status === 'done'
                            ? 'success'
                            : task.status === 'blocked'
                              ? 'danger'
                              : 'info'
                        }
                      >
                        {humanize(task.status)}
                      </Badge>
                    </td>
                    <td>{humanize(task.priority)}</td>
                    <td>
                      {task.dueAt
                        ? new Date(task.dueAt).toLocaleDateString()
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            !tasks.pending && (
              <EmptyState>No tasks are linked to this service.</EmptyState>
            )
          )}
        </Card>
      )}
      {!template && tab === 'approvals' && (
        <Card title={`Linked approvals · ${linkedApprovals.length}`}>
          <Notice error={approvals.error || linkedWork.error} />
          {linkedApprovals.length ? (
            <Table>
              <thead>
                <tr>
                  <th>Approval</th>
                  <th>Stage</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {linkedApprovals.map((item) => (
                  <tr key={item.id}>
                    <td>{item.name}</td>
                    <td>
                      <Badge
                        tone={
                          item.stage === 'approved'
                            ? 'success'
                            : item.stage === 'changes_requested'
                              ? 'warning'
                              : 'info'
                        }
                      >
                        {humanize(item.stage)}
                      </Badge>
                    </td>
                    <td>
                      {item.updatedAt
                        ? new Date(item.updatedAt).toLocaleDateString()
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            !approvals.pending && (
              <EmptyState>
                {can(user, 'work', 'view')
                  ? 'No approvals are linked to service work.'
                  : 'Service-linked approvals cannot be matched for your current permissions.'}
              </EmptyState>
            )
          )}
        </Card>
      )}
      {!template && tab === 'renewal' && (
        <Card title="Renewal information" className="grid gap-4 sm:grid-cols-2">
          <div>
            <small className="text-text-muted">Renewal date</small>
            <p className="font-medium">{record.renewalAt ?? 'Not scheduled'}</p>
          </div>
          <div>
            <small className="text-text-muted">Renewal type</small>
            <p className="font-medium">
              {record.renewalType || 'Not specified'}
            </p>
          </div>
          <div>
            <small className="text-text-muted">Notice period</small>
            <p className="font-medium">
              {record.noticePeriodDays == null
                ? 'Not specified'
                : `${record.noticePeriodDays} days`}
            </p>
          </div>
          <div>
            <small className="text-text-muted">Automatic renewal</small>
            <p className="font-medium">
              {record.autoRenewal ? 'Enabled' : 'Disabled'}
            </p>
          </div>
          {editable && (
            <div className="sm:col-span-2">
              <Button
                variant="secondary"
                type="button"
                onClick={() => setEditing(true)}
              >
                Edit renewal information
              </Button>
            </div>
          )}
        </Card>
      )}
      {!template && tab === 'risks' && can(user, 'risks', 'view') && (
        <RiskList
          project={record}
          user={user}
          scopeType="service"
          scopeId={record.id}
          scopeTitle="Service risks"
          staff={riskStaff}
          showHealth={false}
        />
      )}
      {!template && tab === 'more-playbook' && (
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
      {!template && tab === 'timeline' && (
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
      {!template && tab === 'more-history' && (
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
      {!template && tab === 'activity' && (
        <Card title="Service activity">
          <Notice error={activity.error} />
          {activity.pending && (
            <div className="h-16 animate-pulse rounded-lg bg-primary-soft" />
          )}
          {activity.data?.length ? (
            <ol className="grid gap-3">
              {activity.data.map((item) => (
                <li className="border-l-2 border-primary pl-4" key={item.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>{humanize(item.action)}</strong>
                    <time className="text-xs text-text-muted">
                      {item.createdAt
                        ? new Date(item.createdAt).toLocaleString()
                        : '—'}
                    </time>
                  </div>
                  <p className="m-0 mt-1 text-sm text-text-secondary">
                    {item.actorName}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            !activity.pending && (
              <EmptyState>
                No activity has been recorded for this service.
              </EmptyState>
            )
          )}
        </Card>
      )}
      {!template && tab === 'more-assignments' && (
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
        onClose={closeEditor}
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
            cancel={closeEditor}
            onDirtyChange={setEditingDirty}
          />
        )}
      </Modal>
    </div>
  );
}

function PlanList({
  user,
  template,
  archived = false,
  recordId,
  select,
  creating,
  setCreating,
}) {
  const [revision, setRevision] = useState(0);
  const [creatingDirty, setCreatingDirty] = useState(false);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [category, setCategory] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [density, setDensity] = useState('compact');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkError, setBulkError] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const refresh = () => setRevision((value) => value + 1);
  const base = template ? '/service-templates' : '/services';
  const options = useResource(
    template ? null : '/scope-options?module=services',
  );
  const scopes = options.data?.scopes ?? [];
  const scope = scopes.find((item) => scopeKey(item) === filter);
  const listUrl = template
    ? `${base}?${new URLSearchParams({ search, page: String(page), pageSize: String(pageSize) })}`
    : `${urlWithScope(base, scope)}${urlWithScope(base, scope).includes('?') ? '&' : '?'}${new URLSearchParams({ search, status, category, archived: String(archived), page: String(page), pageSize: String(pageSize) })}`;
  const records = useResource(listUrl, revision);
  const selection = useResource(
    recordId
      ? base +
          '/' +
          encodeURIComponent(recordId) +
          (archived ? '?archived=1' : '')
      : null,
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
  async function closeCreatePlan() {
    if (action.busy) return;
    if (creatingDirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard service plan?',
        message: 'Your unsaved service plan will be lost.',
        confirmLabel: 'Discard plan',
        danger: true,
      });
      if (!confirmed) return;
    }
    setCreating(false);
    setCreatingDirty(false);
  }
  const rows = template
    ? Array.isArray(records.data)
      ? records.data
      : (records.data?.items ?? [])
    : (records.data?.items ?? []);
  const totalRows = template
    ? (records.data?.total ?? rows.length)
    : (records.data?.total ?? 0);

  async function archiveSelected() {
    if (!selectedIds.size || bulkBusy) return;
    const confirmed = await requestConfirmation({
      title:
        selectedIds.size === 1
          ? 'Archive service?'
          : 'Archive selected services?',
      message:
        'Archived services remain available in the Archived view and keep their history.',
      confirmLabel: 'Archive',
      danger: true,
    });
    if (!confirmed) return;
    setBulkBusy(true);
    setBulkError('');
    const results = await Promise.allSettled(
      [...selectedIds].map((id) =>
        api.delete(`/services/${encodeURIComponent(id)}`),
      ),
    );
    const failures = results.filter(
      (result) => result.status === 'rejected',
    ).length;
    setBulkBusy(false);
    setSelectedIds(new Set());
    refresh();
    if (failures)
      setBulkError(
        `${failures} service${failures === 1 ? '' : 's'} could not be archived. Check access and retry.`,
      );
  }

  return (
    <>
      <div className={`grid gap-4 ${selection.data ? 'hidden' : ''}`}>
        <Notice error={options.error || plans.error || selection.error} />
        <Notice error={bulkError} />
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
                  setPage(1);
                  setSelectedIds(new Set());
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
                setSelectedIds(new Set());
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
                  setSelectedIds(new Set());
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
                  setSelectedIds(new Set());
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
            {canCreate && template && (
              <Button
                variant="primary"
                type="button"
                onClick={() => setCreating(!creating)}
              >
                {creating ? 'Close form' : 'New reusable plan'}
              </Button>
            )}
          </div>
        </FilterToolbar>
        {template && (
          <Modal
            title={template ? 'New reusable service plan' : 'Assign service'}
            open={creating}
            onClose={closeCreatePlan}
            width="max-w-5xl"
          >
            {creating && (
              <PlanEditor
                heading="New reusable plan"
                action={action}
                cancel={closeCreatePlan}
                onDirtyChange={setCreatingDirty}
                save={(fields) =>
                  action.run(
                    () => api.post(base, fields),
                    'Plan created.',
                    ({ data }) => {
                      select(data.id);
                      setCreatingDirty(false);
                      cancel();
                    },
                  )
                }
              />
            )}
          </Modal>
        )}
        {!template && creating && (
          <NewAssignment
            scopes={scopes}
            templates={plans.data ?? []}
            refresh={refresh}
            select={select}
            cancel={cancel}
          />
        )}
        <LoadState
          resource={records}
          empty={
            template
              ? 'No reusable plans yet.'
              : 'No services assigned to this scope.'
          }
        />
        {!template &&
          !records.pending &&
          !records.error &&
          rows.length === 0 && (
            <EmptyState>No assigned services match these filters.</EmptyState>
          )}
        {template &&
          !records.pending &&
          !records.error &&
          rows.length === 0 && (
            <EmptyState>No reusable plans match this search.</EmptyState>
          )}
        {rows.length > 0 && (
          <Card
            title={
              template
                ? `Reusable plans · ${totalRows}`
                : `Assigned services · ${totalRows}`
            }
            action={
              <TableDensityToggle value={density} onChange={setDensity} />
            }
            className="shadow-sm"
          >
            {!template && selectedIds.size > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-page/60 p-3">
                <span className="mr-auto text-sm" aria-live="polite">
                  {selectedIds.size} service{selectedIds.size === 1 ? '' : 's'}{' '}
                  selected on this page
                </span>
                {can(user, 'services', 'delete') && !archived && (
                  <Button
                    variant="danger"
                    type="button"
                    disabled={bulkBusy}
                    onClick={archiveSelected}
                  >
                    {bulkBusy ? 'Archiving…' : 'Archive selected'}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear selection
                </Button>
              </div>
            )}
            <Table density={density}>
              <thead>
                <tr>
                  {!template &&
                    can(user, 'services', 'delete') &&
                    !archived && (
                      <th scope="col">
                        <input
                          type="checkbox"
                          aria-label="Select all services on this page"
                          checked={
                            rows.length > 0 &&
                            rows.every((item) => selectedIds.has(item.id))
                          }
                          onChange={(event) =>
                            setSelectedIds((current) => {
                              const next = new Set(current);
                              for (const item of rows) {
                                if (event.target.checked) next.add(item.id);
                                else next.delete(item.id);
                              }
                              return next;
                            })
                          }
                        />
                      </th>
                    )}
                  <th scope="col">
                    {template ? 'Plan' : 'Service assignment'}
                  </th>
                  {!template && <th scope="col">Client</th>}
                  {!template && <th scope="col">Category</th>}
                  {template && <th scope="col">Deliverables</th>}
                  {template && <th scope="col">Frequencies</th>}
                  {!template && (
                    <>
                      <th scope="col">Target</th>
                      <th scope="col">Delivered</th>
                      <th scope="col">Progress</th>
                      <th scope="col">Status</th>
                      <th scope="col">
                        <span className="sr-only">Actions</span>
                      </th>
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
                    {!template &&
                      can(user, 'services', 'delete') &&
                      !archived && (
                        <td>
                          <input
                            aria-label={'Select ' + item.name}
                            type="checkbox"
                            checked={selectedIds.has(item.id)}
                            onChange={(event) =>
                              setSelectedIds((current) => {
                                const next = new Set(current);
                                if (event.target.checked) next.add(item.id);
                                else next.delete(item.id);
                                return next;
                              })
                            }
                          />
                        </td>
                      )}
                    <td>
                      <Button
                        variant="quiet"
                        type="button"
                        onClick={() => select(item.id)}
                      >
                        {item.name}
                      </Button>
                      {!template && (
                        <small className="block text-xs text-text-muted">
                          {item.code ||
                            (item.templateId ? 'Reusable plan' : 'Custom plan')}
                        </small>
                      )}
                    </td>
                    {!template && (
                      <td>
                        {scopes
                          .find((entry) => scopeKey(entry) === scopeKey(item))
                          ?.label?.replace(/^Client · /, '')
                          .replace(/^Project · /, '') ?? 'Assigned client'}
                      </td>
                    )}
                    {!template && (
                      <td>
                        <Badge tone="primary">
                          {item.category || 'General'}
                        </Badge>
                      </td>
                    )}
                    {template && <td>{item.deliverables.length}</td>}
                    {template && (
                      <td>
                        {[
                          ...new Set(
                            item.deliverables.map(({ frequency }) =>
                              humanize(frequency),
                            ),
                          ),
                        ].join(', ')}
                      </td>
                    )}
                    {!template && (
                      <>
                        <td>{item.currentPeriod?.target ?? 0}</td>
                        <td>{item.currentPeriod?.delivered ?? 0}</td>
                        <td>
                          <div className="flex min-w-28 items-center gap-2">
                            <div className="h-2 flex-1 overflow-hidden rounded-full bg-primary-soft">
                              <span
                                className="block h-full rounded-full bg-primary"
                                style={{
                                  width: `${item.currentPeriod?.target ? Math.min(100, Math.round((item.currentPeriod.delivered / item.currentPeriod.target) * 100)) : 0}%`,
                                }}
                              />
                            </div>
                            <span className="tabular-nums text-xs">
                              {item.currentPeriod?.target
                                ? Math.min(
                                    100,
                                    Math.round(
                                      (item.currentPeriod.delivered /
                                        item.currentPeriod.target) *
                                        100,
                                    ),
                                  )
                                : 0}
                              %
                            </span>
                          </div>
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
                        <td>
                          <Button
                            variant="ghost"
                            icon={MoreHorizontal}
                            type="button"
                            aria-label={'Open ' + item.name}
                            onClick={() => select(item.id)}
                          >
                            •••
                          </Button>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
        {records.data && (
          <DataTableFooter
            total={totalRows}
            page={records.data?.page ?? 1}
            pageSize={records.data?.pageSize ?? pageSize}
            pageSizes={[10, 20, 50]}
            onPageChange={(value) => {
              setSelectedIds(new Set());
              setPage(value);
            }}
            onPageSizeChange={(value) => {
              setSelectedIds(new Set());
              setPageSize(value);
              setPage(1);
            }}
            itemName={template ? 'plans' : 'services'}
          />
        )}
        {selection.pending && <Notice>Loading plan…</Notice>}
      </div>
      {selection.data && (
        <PlanDetails
          key={selection.data.id}
          record={selection.data}
          template={template}
          user={user}
          refresh={refresh}
          close={() => select(null)}
        />
      )}
    </>
  );
}

export function ServiceManagement({ user }) {
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const requestedTab = params.get('tab') || 'overview';
  const tab = requestedTab === 'plans' ? 'service-catalog' : requestedTab;
  const template = tab === 'service-catalog';
  const archived = tab === 'archived';
  const select = (id) =>
    setParams({
      ...((template || archived) && {
        tab: template ? 'service-catalog' : 'archived',
      }),
      ...(id && { record: id }),
    });
  const changeTab = (value) => {
    setCreating(false);
    setParams(value === 'overview' ? {} : { tab: value });
  };
  return (
    <>
      {!params.get('record') && (
        <PageHeading
          title="Service Management"
          description="Manage service plans, assignments, schedules and delivery performance."
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                type="button"
                onClick={() => changeTab('service-catalog')}
              >
                Service catalog
              </Button>
              {can(user, 'services', 'create') && (
                <Button
                  variant="primary"
                  type="button"
                  onClick={() => {
                    changeTab('assigned-services');
                    setCreating(true);
                  }}
                >
                  Assign service
                </Button>
              )}
            </div>
          }
        />
      )}
      {!params.get('record') && (
        <Tabs
          label="Service Management sections"
          tabs={[
            { value: 'overview', label: 'Overview' },
            { value: 'assigned-services', label: 'Assigned services' },
            { value: 'service-catalog', label: 'Service catalog' },
            ...(can(user, 'services', 'schedule.view')
              ? [
                  { value: 'delivery-schedule', label: 'Delivery schedule' },
                  { value: 'performance', label: 'Performance' },
                ]
              : []),
            { value: 'archived', label: 'Archived' },
          ]}
          value={tab}
          onChange={changeTab}
        />
      )}
      {['assigned-services', 'service-catalog', 'archived'].includes(tab) ? (
        <PlanList
          key={String(template) + tab}
          user={user}
          template={template}
          archived={archived}
          recordId={params.get('record')}
          select={select}
          creating={creating}
          setCreating={setCreating}
        />
      ) : (
        <ServiceDataTab type={tab} onNavigate={changeTab} />
      )}
    </>
  );
}

function ServiceDataTab({ type, onNavigate }) {
  const [revision, setRevision] = useState(0);
  const resource = useResource('/services/portfolio/schedule', revision);
  const portfolio = useResource(
    type === 'overview' ? '/services/portfolio' : null,
    revision,
  );
  const entries = Array.isArray(resource.data) ? resource.data : [];
  const title =
    type === 'overview'
      ? 'Service delivery overview'
      : type === 'performance'
        ? 'Delivery performance'
        : 'Delivery schedule';
  const summary = entries.reduce(
    (totals, entry) => ({
      target: totals.target + (Number(entry.target) || 0),
      delivered: totals.delivered + (Number(entry.delivered) || 0),
      behind: totals.behind + (entry.paceStatus === 'behind' ? 1 : 0),
    }),
    { target: 0, delivered: 0, behind: 0 },
  );
  return (
    <div className="grid gap-4 pt-4">
      {type === 'overview' && (
        <>
          <Notice error={portfolio.error} />
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <StatCard
              label="Service plans"
              value={
                portfolio.pending ? '…' : (portfolio.data?.servicePlans ?? 0)
              }
              icon={Layers3}
              tone="primary"
            />
            <StatCard
              label="Active assignments"
              value={
                portfolio.pending
                  ? '…'
                  : (portfolio.data?.activeAssignments ?? 0)
              }
              icon={Activity}
              tone="success"
            />
            <StatCard
              label="Clients receiving"
              value={
                portfolio.pending
                  ? '…'
                  : (portfolio.data?.clientsReceiving ?? 0)
              }
              icon={Users}
              tone="info"
            />
            <StatCard
              label="Deliverables due · 7 days"
              value={
                portfolio.pending ? '…' : (portfolio.data?.deliverablesDue ?? 0)
              }
              icon={CalendarDays}
              tone="purple"
            />
            <StatCard
              label="Completion"
              value={
                portfolio.pending
                  ? '…'
                  : portfolio.data?.completion == null
                    ? '—'
                    : `${portfolio.data.completion}%`
              }
              icon={ClipboardCheck}
              tone="success"
            />
            <StatCard
              label="Missed work items"
              value={portfolio.pending ? '…' : (portfolio.data?.missed ?? 0)}
              icon={AlertTriangle}
              tone="danger"
            />
            <StatCard
              label="Open service risks"
              value={portfolio.pending ? '…' : (portfolio.data?.atRisk ?? '—')}
              icon={AlertTriangle}
              tone="warning"
            />
            <StatCard
              label="Paused"
              value={portfolio.pending ? '…' : (portfolio.data?.paused ?? 0)}
              icon={CirclePause}
              tone="info"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label="Current period target"
              value={resource.pending ? '…' : summary.target}
              icon={CalendarDays}
              tone="primary"
            />
            <StatCard
              label="Delivered this period"
              value={resource.pending ? '…' : summary.delivered}
              icon={ClipboardCheck}
              tone="success"
            />
            <StatCard
              label="Behind schedule"
              value={resource.pending ? '…' : summary.behind}
              icon={AlertTriangle}
              tone="warning"
            />
          </div>
          <Card className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="m-0 text-base font-semibold">
                Manage assigned services
              </h2>
              <p className="mb-0 mt-1 text-sm text-text-secondary">
                Review assignments, owners, targets and current delivery from
                one list.
              </p>
            </div>
            <Button
              variant="secondary"
              type="button"
              onClick={() => onNavigate?.('assigned-services')}
            >
              View assigned services
            </Button>
          </Card>
        </>
      )}
      <Card
        title={title}
        action={
          <Button
            variant="secondary"
            type="button"
            onClick={() => setRevision((value) => value + 1)}
          >
            Refresh
          </Button>
        }
      >
        <Notice error={resource.error} />
        {resource.pending && (
          <div className="h-24 animate-pulse rounded-xl bg-primary-soft" />
        )}
        {!resource.pending && !resource.error && entries.length === 0 && (
          <EmptyState>
            {type === 'performance'
              ? 'No delivery performance data is available for the current period.'
              : 'No scheduled service delivery is available for the current period.'}
          </EmptyState>
        )}
        {entries.length > 0 && (
          <Table>
            <thead>
              <tr>
                <th>Service</th>
                <th>Deliverable</th>
                <th>Target</th>
                <th>Delivered</th>
                <th>Progress</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => (
                <tr
                  key={
                    entry.id ??
                    `${entry.serviceId}-${entry.deliverableId}-${index}`
                  }
                >
                  <td>{entry.serviceName}</td>
                  <td>{entry.deliverableName}</td>
                  <td>{entry.target}</td>
                  <td>{entry.delivered}</td>
                  <td>{entry.progress}%</td>
                  <td>
                    <Badge
                      tone={
                        entry.paceStatus === 'on_track'
                          ? 'success'
                          : entry.paceStatus === 'behind'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {humanize(entry.paceStatus)}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
