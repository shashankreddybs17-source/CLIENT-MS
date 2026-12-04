import api from '../../api/client.js';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import {
  EmptyState,
  Field,
  Notice,
  Button,
  Select,
  Table,
  Badge,
  Card,
  Input,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { field, humanize } from '../operations/definitions.js';
import {
  ActionNotice,
  archiveRecord,
  FormFields,
  formValues,
  useAction,
  showDate,
} from '../operations/shared.jsx';
import { confirmOpenMilestones, Deadline } from './ProjectForm.jsx';

const fields = [
  field('name', 'Name', 'text', { required: true }),
  field('status', 'Status', 'select', {
    required: true,
    options: ['pending', 'in_progress', 'done'],
    initial: 'pending',
  }),
  field('dueAt', 'Due date and time', 'datetime-local'),
  field('description', 'Description', 'textarea'),
];
const optionValue = ({ serviceId, name }) => JSON.stringify([serviceId, name]);

function ItemForm({
  item,
  type,
  path,
  allowServiceLink,
  milestones,
  action,
  save,
  cancel,
}) {
  const serviceOptions = useResource(
    allowServiceLink ? path + '/service-deliverables' : null,
  );
  const choices = serviceOptions.data ?? [];
  const selected =
    item.serviceDeliverable && optionValue(item.serviceDeliverable);

  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formValues(form, fields);
    if (type === 'milestone')
      values.dependsOnIds = new FormData(form).getAll('dependsOnIds');
    if (allowServiceLink) {
      const raw = new FormData(form).get('serviceLink');
      const reference = raw ? JSON.parse(raw) : null;
      values.serviceDeliverable = reference && {
        serviceId: reference[0],
        name: reference[1],
      };
    }
    save(values);
  }
  return (
    <Card className="grid gap-4">
      <h2>{(item.id ? 'Edit ' : 'Add ') + type}</h2>
      <form className="grid gap-4" onSubmit={submit}>
        <FormFields fields={fields} record={item} />
        {type === 'milestone' && (
          <Field
            label="Depends on milestones"
            hint="A milestone can be completed only after these are done."
          >
            <Select
              name="dependsOnIds"
              multiple
              defaultValue={item.dependsOnIds ?? []}
            >
              {milestones
                .filter(({ id }) => id !== item.id)
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        {allowServiceLink && (
          <Field label="Service deliverable">
            <Select name="serviceLink" defaultValue={selected || ''}>
              <option value="">No linked service deliverable</option>
              {selected &&
                !choices.some((choice) => optionValue(choice) === selected) && (
                  <option value={selected}>
                    {item.serviceDeliverable.serviceName +
                      ' · ' +
                      item.serviceDeliverable.name}
                  </option>
                )}
              {choices.map((choice) => (
                <option key={optionValue(choice)} value={optionValue(choice)}>
                  {choice.serviceName + ' · ' + choice.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Notice error={serviceOptions.error} />
        <ActionNotice action={action} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={action.busy}>
            {'Save ' + type}
          </Button>
          <Button variant="quiet" type="button" onClick={cancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function ProjectItems({
  project,
  user,
  tab,
  refreshProject,
  initialCreate = false,
}) {
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState(initialCreate ? {} : null);
  const [waitingFor, setWaitingFor] = useState(null);
  const single = tab === 'milestones' ? 'milestone' : 'deliverable';
  const base = '/projects/' + project.id;
  const path = base + '/' + tab;
  const resource = useResource(path, revision);
  const edit = can(user, 'projects', 'edit');
  const archive = can(user, 'projects', 'delete');
  const allowServiceLink =
    tab === 'deliverables' && can(user, 'services', 'view');
  const action = useAction(() => {
    setRevision((value) => value + 1);
    refreshProject();
  });
  const rows = resource.data ?? [];

  function setWaiting(item, waiting, whatNeeded) {
    void action.run(
      () =>
        api.post(base + '/milestones/' + item.id + '/waiting', {
          waiting,
          ...(whatNeeded && { whatNeeded }),
        }),
      waiting ? 'Waiting on client recorded.' : 'Waiting state cleared.',
      () => setWaitingFor(null),
    );
  }

  function save(fields) {
    const send = (data) =>
      selection.id
        ? api.patch(path + '/' + selection.id, data)
        : api.post(path, data);
    void action.run(
      () => confirmOpenMilestones(send, fields),
      humanize(single) + ' saved.',
      () => setSelection(null),
    );
  }

  function move(index, shift) {
    const ids = rows.map(({ id }) => id);
    const destination = index + shift;
    [ids[index], ids[destination]] = [ids[destination], ids[index]];
    void action.run(
      () => api.put(path + '/order', { milestoneIds: ids }),
      'Milestone order saved.',
    );
  }

  return (
    <div className="grid gap-4">
      <Card className="grid gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2>{humanize(tab)}</h2>
          {edit && (
            <Button
              variant="primary"
              type="button"
              onClick={() => setSelection({})}
            >
              {'Add ' + single}
            </Button>
          )}
        </div>
        <Notice error={resource.error} />
        {resource.pending && <Notice>{'Loading ' + tab + '…'}</Notice>}
        {!selection && <ActionNotice action={action} />}
        {resource.data && !rows.length && (
          <EmptyState>{'No ' + tab + ' yet.'}</EmptyState>
        )}
        {!!rows.length && (
          <div className="overflow-x-auto rounded-xl border border-border bg-white">
            <Table>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Deadline</th>
                  <th scope="col">Status</th>
                  {tab === 'milestones' && <th scope="col">Dependencies</th>}
                  {allowServiceLink && <th scope="col">Service deliverable</th>}
                  {(edit ||
                    archive ||
                    can(user, 'projects', 'waiting.edit')) && (
                    <th scope="col">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((item, index) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.name}</strong>
                      {item.description && (
                        <small className="whitespace-pre-wrap break-words">
                          {item.description}
                        </small>
                      )}
                      {item.waitingOnClient?.active && (
                        <small className="block text-warning-ink">
                          Waiting on client: {item.waitingOnClient.whatNeeded} ·{' '}
                          {item.waitingDays.toFixed(1)} days ·{' '}
                          {item.waitingOnClient.askedByName || 'staff'} ·{' '}
                          {showDate(item.waitingOnClient.askedAt)}
                        </small>
                      )}
                    </td>
                    <td>
                      <Deadline item={item} />
                    </td>
                    <td>
                      <Badge tone="success">{humanize(item.status)}</Badge>
                    </td>
                    {tab === 'milestones' && (
                      <td>
                        {item.dependsOn?.length
                          ? item.dependsOn.map(({ name }) => name).join(', ')
                          : 'None'}
                      </td>
                    )}
                    {allowServiceLink && (
                      <td>
                        {item.serviceDeliverable ? (
                          <Link
                            className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                            to={
                              '/services?record=' +
                              item.serviceDeliverable.serviceId
                            }
                          >
                            {item.serviceDeliverable.serviceName +
                              ' · ' +
                              item.serviceDeliverable.name}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </td>
                    )}
                    {(edit ||
                      archive ||
                      can(user, 'projects', 'waiting.edit')) && (
                      <td>
                        <div className="flex flex-wrap items-center gap-2">
                          {edit && (
                            <Button
                              variant="quiet"
                              type="button"
                              aria-label={'Edit ' + item.name}
                              onClick={() => setSelection(item)}
                            >
                              Edit
                            </Button>
                          )}
                          {can(user, 'projects', 'waiting.edit') &&
                            tab === 'milestones' &&
                            (item.waitingOnClient?.active ? (
                              <Button
                                variant="quiet"
                                type="button"
                                onClick={() => setWaiting(item, false)}
                              >
                                Clear waiting
                              </Button>
                            ) : (
                              <Button
                                variant="quiet"
                                type="button"
                                onClick={() => setWaitingFor(item.id)}
                              >
                                Waiting on client
                              </Button>
                            ))}
                          {edit && tab === 'milestones' && (
                            <>
                              <Button
                                variant="quiet"
                                type="button"
                                disabled={action.busy || index === 0}
                                aria-label={'Move ' + item.name + ' up'}
                                onClick={() => move(index, -1)}
                              >
                                ↑
                              </Button>
                              <Button
                                variant="quiet"
                                type="button"
                                disabled={
                                  action.busy || index === rows.length - 1
                                }
                                aria-label={'Move ' + item.name + ' down'}
                                onClick={() => move(index, 1)}
                              >
                                ↓
                              </Button>
                            </>
                          )}
                          {archive && (
                            <Button
                              variant="quiet"
                              type="button"
                              aria-label={'Archive ' + item.name}
                              disabled={action.busy}
                              onClick={() =>
                                archiveRecord(
                                  path + '/' + item.id,
                                  action,
                                  () => setSelection(null),
                                )
                              }
                            >
                              Archive
                            </Button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card>
      {waitingFor && (
        <Card className="grid gap-3">
          <h2>What is needed from the client?</h2>
          <form
            className="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const whatNeeded = data.get('whatNeeded');
              void action.run(
                () =>
                  api.post(base + '/milestones/' + waitingFor + '/waiting', {
                    waiting: true,
                    whatNeeded,
                    createRequest: data.has('createRequest'),
                  }),
                'Waiting on client recorded.',
                () => setWaitingFor(null),
              );
            }}
          >
            <Field label="What is needed">
              <Input name="whatNeeded" required maxLength={2000} />
            </Field>
            {can(user, 'requests', 'create') && (
              <label className="flex items-center gap-2 text-sm">
                <Input type="checkbox" name="createRequest" />
                Create a linked support request
              </label>
            )}
            <Button disabled={action.busy}>Record waiting state</Button>
            <Button
              type="button"
              variant="quiet"
              onClick={() => setWaitingFor(null)}
            >
              Cancel
            </Button>
          </form>
        </Card>
      )}
      {selection && (
        <ItemForm
          key={selection.id ?? 'new'}
          item={selection}
          type={single}
          path={base}
          allowServiceLink={allowServiceLink}
          milestones={rows}
          action={action}
          save={save}
          cancel={() => setSelection(null)}
        />
      )}
    </div>
  );
}
