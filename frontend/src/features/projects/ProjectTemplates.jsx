import api from '../../api/client.js';
import { useState } from 'react';
import {
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { humanize } from '../operations/definitions.js';
import { ActionNotice, useAction } from '../operations/shared.jsx';

const emptyDraft = () => ({
  name: '',
  description: '',
  milestones: [],
  deliverables: [],
  tasks: [],
});

const blankItem = (kind) => ({
  name: '',
  description: '',
  daysAfterStart: null,
  ...(kind === 'tasks'
    ? { priority: 'normal' }
    : { status: 'pending', shared: false }),
});

export function ProjectTemplates({ user, onClose }) {
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(emptyDraft);
  const resource = useResource(
    can(user, 'projects', 'templates.view') ? '/projects/templates' : null,
    revision,
  );
  const action = useAction(() => {
    setRevision((value) => value + 1);
    setEditing(null);
    setDraft(emptyDraft());
  });
  const editable = can(user, 'projects', 'templates.edit');

  function startEdit(template = null) {
    setEditing(template);
    setDraft(
      template
        ? {
            name: template.name,
            description: template.description ?? '',
            milestones: template.milestones ?? [],
            deliverables: template.deliverables ?? [],
            tasks: template.tasks ?? [],
          }
        : emptyDraft(),
    );
  }

  function changeItem(section, index, changes) {
    setDraft((current) => ({
      ...current,
      [section]: current[section].map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...changes } : item,
      ),
    }));
  }

  function submit(event) {
    event.preventDefault();
    const body = {
      ...draft,
      milestones: draft.milestones.map((item) => ({
        ...item,
        daysAfterStart:
          item.daysAfterStart === '' || item.daysAfterStart === null
            ? null
            : Number(item.daysAfterStart),
      })),
      deliverables: draft.deliverables.map((item) => ({
        ...item,
        daysAfterStart:
          item.daysAfterStart === '' || item.daysAfterStart === null
            ? null
            : Number(item.daysAfterStart),
      })),
      tasks: draft.tasks.map((item) => ({
        ...item,
        daysAfterStart:
          item.daysAfterStart === '' || item.daysAfterStart === null
            ? null
            : Number(item.daysAfterStart),
      })),
    };
    void action.run(
      () =>
        editing?.id
          ? api.patch('/projects/templates/' + editing.id, body)
          : api.post('/projects/templates', body),
      'Project template saved.',
    );
  }

  return (
    <div className="grid gap-4">
      {editable && (
        <Card className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="m-0">
                {editing ? 'Edit project template' : 'Create project template'}
              </h2>
              <p className="mb-0 mt-1 text-sm text-text-secondary">
                Set relative dates in days after the project start date.
              </p>
            </div>
            {editing && (
              <Button type="button" variant="quiet" onClick={() => startEdit()}>
                New template
              </Button>
            )}
          </div>
          <form className="grid gap-4" onSubmit={submit}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Template name">
                <Input
                  required
                  maxLength={120}
                  value={draft.name}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                />
              </Field>
              <Field label="Description">
                <Textarea
                  rows={2}
                  maxLength={4000}
                  value={draft.description}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      description: event.target.value,
                    }))
                  }
                />
              </Field>
            </div>
            {['milestones', 'deliverables', 'tasks'].map((section) => (
              <section
                key={section}
                className="grid gap-2 border-t border-border pt-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="m-0 text-sm font-semibold">
                    {humanize(section)} ({draft[section].length})
                  </h3>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={draft[section].length >= 100}
                    onClick={() =>
                      setDraft((current) => ({
                        ...current,
                        [section]: [...current[section], blankItem(section)],
                      }))
                    }
                  >
                    Add {section.slice(0, -1)}
                  </Button>
                </div>
                {draft[section].length === 0 ? (
                  <p className="m-0 text-sm text-text-secondary">
                    No {section} added.
                  </p>
                ) : (
                  draft[section].map((item, index) => (
                    <div
                      key={index}
                      className="grid gap-2 rounded-xl border border-border p-3 md:grid-cols-2 xl:grid-cols-[1.1fr_1.3fr_150px_150px_auto] xl:items-end"
                    >
                      <Field label="Name">
                        <Input
                          required
                          maxLength={120}
                          value={item.name}
                          onChange={(event) =>
                            changeItem(section, index, {
                              name: event.target.value,
                            })
                          }
                        />
                      </Field>
                      <Field label="Description">
                        <Input
                          maxLength={4000}
                          value={item.description ?? ''}
                          onChange={(event) =>
                            changeItem(section, index, {
                              description: event.target.value,
                            })
                          }
                        />
                      </Field>
                      <Field label="Days after start">
                        <Input
                          type="number"
                          min="0"
                          max="3650"
                          value={item.daysAfterStart ?? ''}
                          onChange={(event) =>
                            changeItem(section, index, {
                              daysAfterStart: event.target.value,
                            })
                          }
                        />
                      </Field>
                      {section === 'tasks' ? (
                        <Field label="Priority">
                          <Select
                            value={item.priority ?? 'normal'}
                            onChange={(event) =>
                              changeItem(section, index, {
                                priority: event.target.value,
                              })
                            }
                          >
                            {['low', 'normal', 'high', 'urgent'].map(
                              (value) => (
                                <option key={value} value={value}>
                                  {humanize(value)}
                                </option>
                              ),
                            )}
                          </Select>
                        </Field>
                      ) : (
                        <Field label="Status">
                          <Select
                            value={item.status ?? 'pending'}
                            onChange={(event) =>
                              changeItem(section, index, {
                                status: event.target.value,
                              })
                            }
                          >
                            {['pending', 'in_progress', 'done'].map((value) => (
                              <option key={value} value={value}>
                                {humanize(value)}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      )}
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() =>
                          setDraft((current) => ({
                            ...current,
                            [section]: current[section].filter(
                              (_, itemIndex) => itemIndex !== index,
                            ),
                          }))
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  ))
                )}
              </section>
            ))}
            <ActionNotice action={action} />
            <div className="flex gap-2">
              <Button variant="primary" disabled={action.busy}>
                {editing ? 'Save template' : 'Create template'}
              </Button>
              {editing && (
                <Button
                  type="button"
                  variant="quiet"
                  onClick={() => startEdit()}
                >
                  Cancel edit
                </Button>
              )}
            </div>
          </form>
        </Card>
      )}
      <Card className="grid gap-3">
        <h2>Project templates</h2>
        <Notice error={resource.error} />
        {resource.pending && <Notice>Loading templates…</Notice>}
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
              {editable && (
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => startEdit(template)}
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
        <ActionNotice action={action} />
      </Card>
      <div className="flex justify-end">
        <Button variant="quiet" type="button" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}
