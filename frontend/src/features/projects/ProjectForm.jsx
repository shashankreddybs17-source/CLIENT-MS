import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  FilePlus2,
  FolderPlus,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  Button,
  Field,
  Select,
  Badge,
  Card,
  Input,
  Textarea,
  DropZone,
  Notice,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { field } from '../operations/definitions.js';
import {
  ActionNotice,
  FormFields,
  formValues,
  showDate,
} from '../operations/shared.jsx';

export const projectStatuses = [
  'planned',
  'active',
  'on_hold',
  'completed',
  'cancelled',
];
export const priorities = ['low', 'normal', 'high', 'urgent'];
const detailsFields = [
  field('name', 'Project name', 'text', { required: true }),
  field('status', 'Status', 'select', {
    required: true,
    options: projectStatuses,
    initial: 'planned',
  }),
  field('priority', 'Priority', 'select', {
    required: true,
    options: priorities,
    initial: 'normal',
  }),
  field('description', 'Description', 'textarea', { required: true }),
];
const dateFields = [
  field('startsAt', 'Start date and time', 'datetime-local'),
  field('dueAt', 'Due date and time', 'datetime-local'),
];

export async function confirmOpenMilestones(save, fields) {
  try {
    return await save(fields);
  } catch (error) {
    if (error.response?.data?.code !== 'OPEN_MILESTONES') throw error;
    const confirmed = await requestConfirmation({
      title: 'Complete project with open milestones?',
      message:
        'This will leave unfinished milestones on a completed project. Continue?',
      confirmLabel: 'Continue',
    });
    if (!confirmed) throw error;
    return save({ ...fields, confirmOpenMilestones: true });
  }
}

export function Deadline({ item }) {
  return (
    <>
      {showDate(item?.dueAt)}
      {item?.overdue && (
        <>
          {' '}
          <Badge tone="danger">Overdue</Badge>
        </>
      )}
    </>
  );
}

export function ProjectForm({
  action,
  allowNotes,
  cancel,
  clients = [],
  templates = [],
  record,
  save,
  modalLayout = false,
  services = [],
  allowFiles = false,
  onDirtyChange,
}) {
  const [selectedClient, setSelectedClient] = useState(record?.clientId ?? '');
  const [selectedService, setSelectedService] = useState(
    record?.serviceId ?? '',
  );
  const [selectedManager, setSelectedManager] = useState(
    record?.managerId ?? '',
  );
  const [goals, setGoals] = useState(record?.goals ?? []);
  const [goalDraft, setGoalDraft] = useState('');
  const [teamMembers, setTeamMembers] = useState([]);
  const [formError, setFormError] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [milestones, setMilestones] = useState([]);
  const [milestoneName, setMilestoneName] = useState('');
  const [milestoneDate, setMilestoneDate] = useState('');
  const [descriptionLength, setDescriptionLength] = useState(
    record?.description?.length ?? 0,
  );
  const notesFields = allowNotes
    ? [
        field('internalNotes', 'Internal notes', 'textarea', {
          maxLength: 8000,
        }),
      ]
    : [];
  const inputs = [...detailsFields, ...dateFields, ...notesFields];
  const clientTeam = useResource(
    selectedClient
      ? `/scope-options?module=projects&clientId=${encodeURIComponent(selectedClient)}`
      : null,
  );
  const scopedStaff = selectedClient ? (clientTeam.data?.people ?? []) : [];
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const startsAt = String(values.get('startsAt') ?? '');
    const dueAt = String(values.get('dueAt') ?? '');
    if (startsAt && dueAt && new Date(dueAt) < new Date(startsAt)) {
      form.elements.dueAt.setCustomValidity(
        'Due date must be on or after the start date.',
      );
      form.elements.dueAt.reportValidity();
      form.elements.dueAt.addEventListener(
        'input',
        () => form.elements.dueAt.setCustomValidity(''),
        { once: true },
      );
      return;
    }
    const clientId = !record && new FormData(form).get('clientId');
    save({
      ...formValues(form, inputs),
      ...(clientId && { clientId }),
      ...(new FormData(form).get('templateId') && {
        templateId: new FormData(form).get('templateId'),
      }),
    });
  }
  if (modalLayout) {
    function createProject(event) {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      setFormError('');
      const requiredFields = [
        ['name', 'Project name'],
        ['clientId', 'Client'],
        ['serviceId', 'Service'],
        ['managerId', 'Project manager'],
        ['status', 'Status'],
        ['priority', 'Priority'],
        ['description', 'Description'],
      ];
      for (const [name, labelText] of requiredFields) {
        if (String(data.get(name) ?? '').trim()) continue;
        setFormError(`${labelText} is required.`);
        const label = [...form.querySelectorAll('label')].find(
          (item) => item.textContent.trim() === labelText,
        );
        const control = label?.htmlFor
          ? document.getElementById(label.htmlFor)
          : form.elements.namedItem(name);
        control?.focus();
        return;
      }
      const startsAt = String(data.get('startsAt') ?? '');
      const dueAt = String(data.get('dueAt') ?? '');
      if (startsAt && dueAt && new Date(dueAt) < new Date(startsAt)) {
        setFormError('Due date must be on or after the start date.');
        form.elements.dueAt.focus();
        return;
      }
      if (!goals.length) {
        setFormError(
          'Add at least one project goal before creating the project.',
        );
        return;
      }
      if (!teamMembers.length) {
        setFormError(
          'Assign at least one team member before creating the project.',
        );
        return;
      }
      setFormError('');
      save({
        ...formValues(form, [...dateFields, ...notesFields]),
        name: String(data.get('name') ?? '').trim(),
        description: String(data.get('description') ?? '').trim(),
        status: String(data.get('status') ?? 'planned'),
        priority: String(data.get('priority') ?? 'normal'),
        clientId: String(data.get('clientId') ?? ''),
        serviceId: String(data.get('serviceId') ?? '') || null,
        managerId: String(data.get('managerId') ?? '') || null,
        goals,
        teamMemberIds: teamMembers,
        milestones,
        attachments,
        ...(data.get('templateId') && { templateId: data.get('templateId') }),
      });
    }
    return (
      <form
        id="new-project-form"
        onSubmit={createProject}
        onChange={() => onDirtyChange?.(true)}
        noValidate
        className="grid gap-4"
      >
        <Card className="grid gap-3 border-accent/50 bg-gradient-to-r from-primary-soft/60 to-white p-4">
          <div className="flex items-center gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-sidebar-active-text">
              <FolderPlus size={19} />
            </span>
            <div>
              <p className="m-0 font-display font-semibold">
                Set up the project
              </p>
              <p className="m-0 text-sm text-text-secondary">
                Choose a client and add the delivery details your team needs.
              </p>
            </div>
          </div>
          {templates.length > 0 && (
            <Field label="Start from a project template">
              <Select name="templateId" defaultValue="">
                <option value="">Blank project</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </Card>
        <Card title="Project details" className="grid gap-3 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Project name">
              <Input
                name="name"
                required
                maxLength={160}
                autoFocus
                placeholder="Enter a project name"
              />
            </Field>
            <Field label="Client">
              <Select
                name="clientId"
                value={selectedClient}
                onChange={(event) => {
                  setSelectedClient(event.target.value);
                  setTeamMembers([]);
                  setSelectedService('');
                  setSelectedManager('');
                }}
                required
              >
                <option value="">Choose a client</option>
                {clients.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Service" required>
              <Select
                name="serviceId"
                value={selectedService}
                onChange={(event) => setSelectedService(event.target.value)}
                required
              >
                <option value="">Choose a service</option>
                {services
                  .filter((service) => service.clientId === selectedClient)
                  .map((service) => (
                    <option key={service.id} value={service.id}>
                      {service.name}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label="Project manager" required>
              <Select
                name="managerId"
                value={selectedManager}
                onChange={(event) => setSelectedManager(event.target.value)}
                required
                disabled={
                  !selectedClient ||
                  clientTeam.pending ||
                  Boolean(clientTeam.error)
                }
              >
                <option value="">Select a client team member</option>
                {scopedStaff.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
            <FormFields
              fields={detailsFields.filter(
                ({ name }) => !['name', 'description'].includes(name),
              )}
              record={record}
            />
            <Field label="Description" required>
              <Textarea
                name="description"
                rows={3}
                maxLength={500}
                required
                defaultValue={record?.description ?? ''}
                onChange={(event) =>
                  setDescriptionLength(event.target.value.length)
                }
                placeholder="Describe the project outcome"
              />
            </Field>
            <p className="m-0 self-end text-right text-xs text-muted">
              {descriptionLength}/500 characters
            </p>
            <FormFields fields={dateFields} record={record} />
          </div>
        </Card>
        <Card title="Project goals" className="grid gap-3 p-4">
          <div className="flex flex-wrap gap-2">
            <Input
              aria-label="New project goal"
              value={goalDraft}
              maxLength={300}
              onChange={(event) => setGoalDraft(event.target.value)}
              placeholder="Add a measurable goal"
            />
            <Button
              type="button"
              variant="secondary"
              icon={Plus}
              onClick={() => {
                const value = goalDraft.trim();
                if (value && !goals.includes(value))
                  setGoals([...goals, value]);
                setGoalDraft('');
              }}
            >
              Add goal
            </Button>
          </div>
          {goals.length ? (
            <ol className="m-0 grid gap-2 p-0">
              {goals.map((goal, index) => (
                <li
                  key={`${goal}-${index}`}
                  className="flex items-center gap-2 rounded-xl border border-border bg-page/70 p-2 text-sm"
                >
                  <span className="min-w-0 flex-1">{goal}</span>
                  <Button
                    variant="ghost"
                    type="button"
                    icon={ArrowUp}
                    aria-label={`Move goal ${goal} up`}
                    disabled={index === 0}
                    onClick={() =>
                      setGoals((current) => {
                        const next = [...current];
                        [next[index - 1], next[index]] = [
                          next[index],
                          next[index - 1],
                        ];
                        return next;
                      })
                    }
                  />
                  <Button
                    variant="ghost"
                    type="button"
                    icon={ArrowDown}
                    aria-label={`Move goal ${goal} down`}
                    disabled={index === goals.length - 1}
                    onClick={() =>
                      setGoals((current) => {
                        const next = [...current];
                        [next[index + 1], next[index]] = [
                          next[index],
                          next[index + 1],
                        ];
                        return next;
                      })
                    }
                  />
                  <Button
                    variant="ghost"
                    type="button"
                    icon={Trash2}
                    aria-label={`Remove goal ${goal}`}
                    onClick={() =>
                      setGoals(
                        goals.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }
                  />
                </li>
              ))}
            </ol>
          ) : (
            <p className="m-0 text-sm text-muted">No goals added.</p>
          )}
        </Card>
        <Card title="Team members" className="grid gap-3 p-4">
          <Field label="Add assigned staff">
            <Select
              aria-label="Add team member"
              value=""
              onChange={(event) => {
                const id = event.target.value;
                if (id && !teamMembers.includes(id))
                  setTeamMembers([...teamMembers, id]);
              }}
            >
              <option value="">Choose a client-assigned staff member</option>
              {scopedStaff
                .filter(({ id }) => !teamMembers.includes(id))
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </Select>
          </Field>
          <div className="flex flex-wrap gap-2">
            {teamMembers.map((id) => {
              const person = scopedStaff.find((item) => item.id === id);
              return (
                <Badge key={id} tone="primary">
                  {person?.name ?? 'Staff member'}{' '}
                  <button
                    className="ml-1 rounded px-1 focus-visible:outline-2 focus-visible:outline-primary"
                    type="button"
                    aria-label={`Remove ${person?.name ?? 'team member'}`}
                    onClick={() =>
                      setTeamMembers(
                        teamMembers.filter((member) => member !== id),
                      )
                    }
                  >
                    ×
                  </button>
                </Badge>
              );
            })}
          </div>
        </Card>
        <Card title="Milestones" className="grid gap-3 p-4">
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
            <Field label="Milestone name">
              <Input
                value={milestoneName}
                maxLength={160}
                onChange={(event) => setMilestoneName(event.target.value)}
                placeholder="Add a milestone"
              />
            </Field>
            <Field label="Due date">
              <Input
                type="date"
                value={milestoneDate}
                onChange={(event) => setMilestoneDate(event.target.value)}
              />
            </Field>
            <Button
              className="self-end"
              type="button"
              variant="secondary"
              icon={Plus}
              onClick={() => {
                const name = milestoneName.trim();
                if (name)
                  setMilestones([
                    ...milestones,
                    { name, dueAt: milestoneDate || null },
                  ]);
                setMilestoneName('');
                setMilestoneDate('');
              }}
            >
              Add milestone
            </Button>
          </div>
          {milestones.length ? (
            <ol className="m-0 grid gap-2 border-l-2 border-primary/20 pl-5">
              {milestones.map((milestone, index) => (
                <li
                  key={`${milestone.name}-${index}`}
                  className="flex items-center gap-2 rounded-xl border border-border bg-white p-2 text-sm"
                >
                  <CalendarDays size={15} className="text-primary" />
                  <span className="min-w-0 flex-1">{milestone.name}</span>
                  <span className="text-xs text-muted">
                    {milestone.dueAt || 'No date'}
                  </span>
                  <Button
                    variant="ghost"
                    type="button"
                    icon={Trash2}
                    aria-label={`Remove milestone ${milestone.name}`}
                    onClick={() =>
                      setMilestones(
                        milestones.filter(
                          (_, itemIndex) => itemIndex !== index,
                        ),
                      )
                    }
                  />
                </li>
              ))}
            </ol>
          ) : (
            <p className="m-0 text-sm text-muted">
              Add milestones now or later from the project workspace.
            </p>
          )}
        </Card>
        {allowNotes && (
          <Card title="Internal notes" className="grid gap-3 p-4">
            <Field label="Notes visible to permitted staff only">
              <Textarea name="internalNotes" maxLength={8000} rows={3} />
            </Field>
          </Card>
        )}
        {allowFiles && (
          <Card title="File attachments" className="grid gap-3 p-4">
            <Field
              label="Project files"
              hint="PDF, images, text, CSV and Office files · up to 8 MB per file"
            >
              <DropZone
                accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.docx,.xlsx,.pptx"
                maxFileSize={8 * 1024 * 1024}
                maxFiles={10}
                hint="PDF, images, text, CSV and Office files · up to 8 MB each"
                onFilesAccepted={(files) => {
                  setAttachments((current) => [...current, ...files]);
                  onDirtyChange?.(true);
                }}
              />
            </Field>
            <p className="m-0 flex items-center gap-2 text-xs text-text-secondary">
              <FilePlus2 size={15} />
              Files are uploaded to the project after it is created.
            </p>
          </Card>
        )}
        <Notice error={clientTeam.error || formError} />
        <ActionNotice action={action} />
      </form>
    );
  }
  return (
    <Card className="grid gap-4">
      <h2>{record ? 'Edit project profile' : 'Add project'}</h2>
      <form className="grid gap-4" onSubmit={submit}>
        <section className="grid gap-3">
          <h3>Details</h3>
          {!record && (
            <Field label="Client">
              <Select name="clientId" defaultValue="" required>
                <option value="">Choose a client</option>
                {clients.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {!record && templates.length > 0 && (
            <Field label="Start from a template">
              <Select name="templateId" defaultValue="">
                <option value="">Blank project</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <FormFields
            fields={detailsFields.map((item) =>
              record && item.name === 'description'
                ? { ...item, required: false }
                : item,
            )}
            record={record}
          />
        </section>
        <section className="grid gap-3">
          <h3>Dates</h3>
          <FormFields fields={dateFields} record={record} />
        </section>
        <section className="grid gap-3">
          <h3>Team</h3>
          <p className="text-sm text-text-secondary">
            Assign or remove staff from the project Team tab after saving.
          </p>
        </section>
        {allowNotes && (
          <section className="grid gap-3">
            <h3>Notes</h3>
            <FormFields fields={notesFields} record={record} />
            <p className="text-sm text-muted">
              Internal notes are visible only to staff with permission.
            </p>
          </section>
        )}
        <ActionNotice action={action} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            type="submit"
            disabled={action.busy || (!record && !clients.length)}
          >
            {record ? 'Save profile' : 'Create project'}
          </Button>
          <Button variant="quiet" type="button" onClick={cancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
