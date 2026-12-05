import { useMemo, useState } from 'react';
import { Check, ClipboardList, Paperclip, Plus, Trash2 } from 'lucide-react';
import api from '../../api/client.js';
import {
  Button,
  Card,
  Combobox,
  Field,
  Modal,
  MultiSelect,
  Notice,
  Select,
  Textarea,
  Input,
  DropZone,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from './definitions.js';
import { ActionNotice, useAction, useLookups } from './shared.jsx';

const statusValues = ['todo', 'in_progress', 'blocked', 'done'];
const priorityValues = ['low', 'normal', 'high', 'urgent'];

export function TaskForm({
  project = null,
  scopeOptions,
  user,
  onClose,
  onCreated,
}) {
  const [checklist, setChecklist] = useState([]);
  const [checklistDraft, setChecklistDraft] = useState('');
  const [dependencies, setDependencies] = useState([]);
  const [collaborators, setCollaborators] = useState([]);
  const [attachments, setAttachments] = useState([]);
  const [followupError, setFollowupError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [clientId, setClientId] = useState(project?.clientId ?? '');
  const [projectId, setProjectId] = useState(project?.id ?? '');
  const [serviceId, setServiceId] = useState('');
  const action = useAction();
  const scopeResource = useResource(
    project || scopeOptions ? null : '/scope-options?module=tasks',
  );
  const scopes = scopeOptions ?? scopeResource.data?.scopes ?? [];
  const clients = [
    ...new Map(
      scopes
        .filter((item) => !item.projectId)
        .map((item) => [String(item.clientId), item]),
    ).values(),
  ];
  const projects = scopes.filter(
    (item) => item.projectId && String(item.clientId) === String(clientId),
  );
  const scope = project
    ? { clientId: project.clientId, projectId: project.id }
    : { clientId, projectId: projectId || null };
  const milestoneResource = useResource(
    scope.projectId
      ? `/projects/${encodeURIComponent(scope.projectId)}/milestones`
      : null,
  );
  const lookups = useLookups('tasks', scope.clientId ? scope : null, user, [
    'people',
    'tasks',
    'services',
  ]);
  const milestones = milestoneResource.data ?? [];
  const people = lookups.people ?? [];
  const taskOptions = useMemo(
    () =>
      (lookups.tasks ?? [])
        .filter((task) => task.status !== 'done')
        .map((task) => ({ id: task.id, name: task.name })),
    [lookups.tasks],
  );
  const allowNotes = can(user, 'tasks', 'view_internal_notes');
  const allowAttachments = can(user, 'files', 'create');
  const services = (lookups.services ?? []).filter(
    (item) => String(item.clientId) === String(scope.clientId),
  );
  const service = services.find((item) => item.id === serviceId);
  const deliverables = (service?.deliverables ?? []).map((item) => ({
    id: item.deliverableId,
    name: item.name,
  }));

  async function closeSafely() {
    if (action.busy) return;
    if (dirty) {
      const confirmed = await requestConfirmation({
        title: 'Discard task?',
        message: 'Your unsaved task details will be lost.',
        confirmLabel: 'Discard task',
        danger: true,
      });
      if (!confirmed) return;
    }
    onClose?.();
  }

  function addChecklistItem() {
    const text = checklistDraft.trim();
    if (!text || checklist.length >= 30) return;
    setChecklist((items) => [...items, text]);
    setDirty(true);
    setChecklistDraft('');
  }

  function submit(event) {
    event.preventDefault();
    setFollowupError('');
    const form = new FormData(event.currentTarget);
    const startsAtValue = String(form.get('startsAt') ?? '');
    const dueAtValue = String(form.get('dueAt') ?? '');
    const estimateValue = String(form.get('estimateHours') ?? '');
    if (
      startsAtValue &&
      dueAtValue &&
      new Date(dueAtValue) < new Date(startsAtValue)
    ) {
      setFollowupError('Due date must be on or after the start date.');
      return;
    }
    if (estimateValue && Number(estimateValue) <= 0) {
      setFollowupError('Estimated hours must be greater than zero.');
      return;
    }
    const dateValue = (name) => {
      const value = String(form.get(name) ?? '');
      return value ? new Date(value).toISOString() : null;
    };
    const tags = String(form.get('tags') ?? '')
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);
    const payload = {
      clientId: scope.clientId,
      projectId: scope.projectId || null,
      name: String(form.get('name') ?? '').trim(),
      description: String(form.get('description') ?? '').trim(),
      projectMilestoneId: String(form.get('projectMilestoneId') ?? '') || null,
      serviceId: String(form.get('serviceId') ?? '') || null,
      serviceDeliverableId:
        String(form.get('serviceDeliverableId') ?? '') || null,
      assigneeId: String(form.get('assigneeId') ?? '') || null,
      collaborators,
      status: String(form.get('status') ?? 'todo'),
      priority: String(form.get('priority') ?? 'normal'),
      startsAt: dateValue('startsAt'),
      dueAt: dateValue('dueAt'),
      estimateMinutes:
        form.get('estimateHours') === ''
          ? null
          : Math.round(Number(form.get('estimateHours')) * 60),
      dependencies,
      tags,
      ...(allowNotes && {
        internalNotes: String(form.get('internalNotes') ?? '').trim(),
      }),
    };

    void action.run(
      async () => {
        const created = await api.post('/tasks', payload);
        const taskId = created.data.id;
        let partialSave = false;
        try {
          for (const text of checklist)
            await api.post(`/tasks/${taskId}/checklist`, { text });
          if (attachments.length) {
            const evidenceItems = [];
            for (const file of attachments) {
              const data = new FormData();
              data.set('file', file);
              data.set(
                'metadata',
                JSON.stringify({
                  clientId: scope.clientId,
                  projectId: scope.projectId || null,
                  name: file.name,
                  description: '',
                  category: 'Task attachment',
                  tags: [],
                }),
              );
              const uploaded = await api.post('/files', data);
              evidenceItems.push({
                type: 'file',
                fileId: uploaded.data.id,
                caption: file.name,
              });
            }
            await api.patch(`/tasks/${taskId}`, { evidenceItems });
          }
        } catch {
          partialSave = true;
        }
        return { data: { ...created.data, partialSave } };
      },
      'Task created.',
      ({ data }) => {
        if (data.partialSave)
          setFollowupError(
            'The task was created, but a checklist item or attachment could not be saved. Review the task before adding those items again.',
          );
        onCreated?.(data.id);
      },
    );
  }

  return (
    <Modal
      title={project ? 'Create task' : 'New Task'}
      subtitle={
        project
          ? `Add a new task to ${project.name}.`
          : 'Create a task, assign owners, set timelines and track delivery.'
      }
      open
      onClose={closeSafely}
      width="max-w-5xl"
      footer={
        <>
          <Button
            type="button"
            variant="quiet"
            onClick={closeSafely}
            disabled={action.busy}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="project-task-form"
            disabled={action.busy || milestoneResource.pending}
            icon={Check}
          >
            {action.busy ? 'Creating…' : 'Create task'}
          </Button>
        </>
      }
    >
      <form
        id="project-task-form"
        className="grid gap-4"
        onChange={() => setDirty(true)}
        onSubmit={submit}
      >
        <Card
          title="Task details"
          icon={ClipboardList}
          className="grid gap-3 p-4"
        >
          <Field label="Task title">
            <Input name="name" required maxLength={120} autoFocus />
          </Field>
          <Field label="Description" required>
            <Textarea name="description" rows={3} maxLength={4000} required />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            {project ? (
              <>
                <Field label="Client">
                  <Input
                    value={project.clientName ?? 'Assigned client'}
                    readOnly
                  />
                </Field>
                <Field label="Project">
                  <Input value={project.name} readOnly />
                </Field>
              </>
            ) : (
              <>
                <Field label="Client">
                  <Combobox
                    aria-label="Client"
                    placeholder="Choose a client"
                    required
                    value={clientId}
                    options={clients.map((item) => ({
                      value: String(item.clientId),
                      label: item.name ?? item.label.replace(/^Client · /, ''),
                    }))}
                    onChange={(event) => {
                      setClientId(event.target.value);
                      setProjectId('');
                      setServiceId('');
                    }}
                  />
                </Field>
                <Field label="Project">
                  <Combobox
                    aria-label="Project"
                    placeholder="No project"
                    value={projectId}
                    options={projects.map((item) => ({
                      value: String(item.projectId),
                      label:
                        item.name ??
                        item.label.replace(/^Project · .*? \/ /, ''),
                    }))}
                    onChange={(event) => {
                      setProjectId(event.target.value);
                      setServiceId('');
                    }}
                    clearable
                    disabled={!clientId}
                  />
                </Field>
              </>
            )}
            {scope.projectId && (
              <Field label="Related milestone">
                <Select name="projectMilestoneId" defaultValue="">
                  <option value="">No linked milestone</option>
                  {milestones.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Service">
              <Select
                name="serviceId"
                value={serviceId}
                onChange={(event) => setServiceId(event.target.value)}
              >
                <option value="">No linked service</option>
                {services.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
            {serviceId && deliverables.length > 0 && (
              <Field label="Service deliverable">
                <Select name="serviceDeliverableId" defaultValue="">
                  <option value="">Choose a deliverable</option>
                  {deliverables.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Assignee">
              <Combobox
                name="assigneeId"
                aria-label="Assignee"
                placeholder="Choose an assignee"
                options={people.map((person) => ({
                  value: person.id,
                  label: person.name,
                }))}
                clearable
              />
            </Field>
            <Field label="Collaborators">
              <MultiSelect
                aria-label="Collaborators"
                placeholder="Add collaborators"
                options={people.map((person) => ({
                  value: person.id,
                  label: person.name,
                }))}
                value={collaborators}
                onChange={(event) => setCollaborators(event.target.value)}
              />
            </Field>
            <Field label="Status">
              <Select name="status" defaultValue="todo">
                {statusValues.map((value) => (
                  <option key={value} value={value}>
                    {humanize(value)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Priority">
              <Select name="priority" defaultValue="normal">
                {priorityValues.map((value) => (
                  <option key={value} value={value}>
                    {humanize(value)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Start date">
              <Input name="startsAt" type="datetime-local" />
            </Field>
            <Field label="Due date">
              <Input name="dueAt" type="datetime-local" />
            </Field>
            <Field label="Estimated hours" hint="Saved as estimated minutes.">
              <Input name="estimateHours" type="number" min="0" step="0.25" />
            </Field>
            <Field label="Tags" hint="Separate tags with commas.">
              <Input name="tags" maxLength={800} />
            </Field>
          </div>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card
            title="Checklist items"
            className="grid content-start gap-3 p-4"
          >
            <div className="flex gap-2">
              <Input
                aria-label="Checklist item"
                value={checklistDraft}
                maxLength={300}
                onChange={(event) => setChecklistDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    addChecklistItem();
                  }
                }}
              />
              <Button
                type="button"
                variant="secondary"
                icon={Plus}
                onClick={addChecklistItem}
                disabled={!checklistDraft.trim() || checklist.length >= 30}
              >
                Add
              </Button>
            </div>
            {checklist.length > 0 ? (
              <ul className="m-0 grid gap-2 p-0">
                {checklist.map((text, index) => (
                  <li
                    key={`${text}-${index}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                  >
                    <span>{text}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      icon={Trash2}
                      aria-label={`Remove ${text}`}
                      onClick={() =>
                        setChecklist((items) =>
                          items.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-sm text-text-secondary">
                No checklist items added.
              </p>
            )}
          </Card>
          <Card title="Dependencies" className="grid content-start gap-3 p-4">
            <Field label="Tasks that must finish first">
              <MultiSelect
                aria-label="Task dependencies"
                placeholder="Choose dependencies"
                options={taskOptions.map((task) => ({
                  value: task.id,
                  label: task.name,
                }))}
                value={dependencies}
                onChange={(event) => setDependencies(event.target.value)}
                loading={lookups.tasks === undefined}
              />
            </Field>
            {!taskOptions.length && (
              <p className="m-0 text-sm text-text-secondary">
                No existing tasks are available in this project.
              </p>
            )}
          </Card>
        </div>

        {allowAttachments && (
          <Card title="Attachments" icon={Paperclip} className="grid gap-3 p-4">
            <Field label="Attach files">
              <DropZone
                accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.docx,.xlsx,.pptx"
                maxFileSize={8 * 1024 * 1024}
                maxFiles={10}
                hint="Private task attachments · PDF, images, text and Office files · up to 8 MB each"
                onFilesAccepted={(files) => {
                  setAttachments((current) => [...current, ...files]);
                  setDirty(true);
                }}
              />
            </Field>
            {attachments.length > 0 && (
              <ul className="m-0 grid gap-1 p-0 text-sm">
                {attachments.map((file, index) => (
                  <li
                    key={`${file.name}-${file.lastModified}-${index}`}
                    className="flex items-center gap-2"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      icon={Trash2}
                      aria-label={`Remove ${file.name}`}
                      onClick={() => {
                        setAttachments((current) =>
                          current.filter((_, fileIndex) => fileIndex !== index),
                        );
                        setDirty(true);
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {allowNotes && (
          <Card title="Internal notes" className="grid gap-3 p-4">
            <Field label="Notes (internal only)">
              <Textarea name="internalNotes" rows={3} maxLength={8000} />
            </Field>
          </Card>
        )}
        <Notice error={milestoneResource.error} />
        <ActionNotice action={action} />
        <Notice error={followupError} />
      </form>
    </Modal>
  );
}
