import {
  Button,
  Field,
  Select,
  Badge,
  Card,
  requestConfirmation,
} from '../../components/ui.jsx';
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
  field('description', 'Description', 'textarea'),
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
}) {
  const notesFields = allowNotes
    ? [
        field('internalNotes', 'Internal notes', 'textarea', {
          maxLength: 8000,
        }),
      ]
    : [];
  const inputs = [...detailsFields, ...dateFields, ...notesFields];
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const clientId = !record && new FormData(form).get('clientId');
    save({
      ...formValues(form, inputs),
      ...(clientId && { clientId }),
      ...(new FormData(form).get('templateId') && {
        templateId: new FormData(form).get('templateId'),
      }),
    });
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
          <FormFields fields={detailsFields} record={record} />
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
