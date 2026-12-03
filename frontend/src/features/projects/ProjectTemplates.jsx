import api from '../../api/client.js';
import { useState } from 'react';
import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
  Textarea,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { ActionNotice, useAction } from '../operations/shared.jsx';

export function ProjectTemplates({ user, onClose }) {
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  const resource = useResource(
    can(user, 'projects', 'templates.view') ? '/projects/templates' : null,
    revision,
  );
  const action = useAction(() => {
    setRevision((value) => value + 1);
    setEditing(null);
  });
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      const parseRows = (field) => JSON.parse(data.get(field) || '[]');
      const body = {
        name: data.get('name'),
        description: data.get('description'),
        milestones: parseRows('milestones'),
        deliverables: parseRows('deliverables'),
        tasks: parseRows('tasks'),
      };
      setError('');
      void action.run(
        () =>
          editing?.id
            ? api.patch('/projects/templates/' + editing.id, body)
            : api.post('/projects/templates', body),
        'Project template saved.',
      );
    } catch {
      setError(
        'Milestones, deliverables and tasks must each contain valid JSON arrays.',
      );
    }
  }
  return (
    <div className="grid gap-4">
      {can(user, 'projects', 'templates.edit') && (
        <Card className="grid gap-4">
          <h2>
            {editing ? 'Edit project template' : 'Create project template'}
          </h2>
          <form
            className="grid gap-3"
            onSubmit={submit}
            key={editing?.id ?? 'new'}
          >
            <Field label="Template name">
              <Input
                name="name"
                required
                maxLength={120}
                defaultValue={editing?.name ?? ''}
              />
            </Field>
            <Field label="Description">
              <Textarea
                name="description"
                maxLength={4000}
                defaultValue={editing?.description ?? ''}
              />
            </Field>
            {['milestones', 'deliverables', 'tasks'].map((key) => (
              <Field
                key={key}
                label={`${key[0].toUpperCase()}${key.slice(1)} JSON`}
                hint="Each entry supports name, description, daysAfterStart, and status or priority as appropriate."
              >
                <Textarea
                  name={key}
                  required
                  defaultValue={JSON.stringify(editing?.[key] ?? [], null, 2)}
                  className="min-h-28 font-mono text-xs"
                />
              </Field>
            ))}
            <Notice error={error} />
            <div className="flex gap-2">
              <Button disabled={action.busy}>
                {editing ? 'Save template' : 'Create template'}
              </Button>
              {editing && (
                <Button
                  type="button"
                  variant="quiet"
                  onClick={() => setEditing(null)}
                >
                  Cancel edit
                </Button>
              )}
            </div>
          </form>
          <ActionNotice action={action} />
        </Card>
      )}
      <Card className="grid gap-3">
        <h2>Project templates</h2>
        <Notice error={resource.error} />
        {resource.data?.length === 0 && (
          <EmptyState>No active project templates.</EmptyState>
        )}
        <ul className="m-0 grid list-none gap-2 p-0">
          {resource.data?.map((template) => (
            <li
              key={template.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"
            >
              <div>
                <strong>{template.name}</strong>
                <p>
                  {template.description ||
                    `${template.milestones.length} milestones · ${template.deliverables.length} deliverables · ${template.tasks.length} tasks`}
                </p>
              </div>
              {can(user, 'projects', 'templates.edit') && (
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => setEditing(template)}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="danger"
                    type="button"
                    onClick={() =>
                      void action.run(
                        () => api.delete('/projects/templates/' + template.id),
                        'Project template archived.',
                      )
                    }
                  >
                    Archive
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <div className="flex justify-end">
        <Button variant="quiet" type="button" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}
