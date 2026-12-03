import api from '../../api/client.js';
import { useState } from 'react';
import {
  EmptyState,
  Field,
  Notice,
  Button,
  Select,
  Card,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { humanize } from '../operations/definitions.js';
import { ActionNotice, useAction } from '../operations/shared.jsx';

export function AssignmentRoster({
  path,
  editable,
  scope,
  availabilityMessage = 'All active staff are already assigned.',
}) {
  const [revision, setRevision] = useState(0);
  const resource = useResource(path, revision);
  const action = useAction(() => setRevision((value) => value + 1));
  const { assigned, available } = resource.data ?? {};

  function add(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const userId = new FormData(form).get('userId');
    void action.run(
      () => api.post(path, { userId }),
      'Staff member assigned.',
      () => form.reset(),
    );
  }

  return (
    <Card className="grid gap-4">
      <h2>Assigned staff</h2>
      <Notice error={resource.error} />
      {resource.pending && <Notice>Loading assigned staff…</Notice>}
      {editable && available?.length > 0 && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={add}>
          <Field label="Staff member">
            <Select name="userId" required defaultValue="">
              <option value="">Choose a staff member</option>
              {available.map((person) => (
                <option value={person.id} key={person.id}>
                  {person.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="primary" disabled={action.busy}>
            {'Add to ' + scope}
          </Button>
        </form>
      )}
      {editable && available?.length === 0 && (
        <p className="text-sm text-muted">{availabilityMessage}</p>
      )}
      <ActionNotice action={action} />
      {assigned?.length === 0 && (
        <EmptyState>{'No staff assigned to this ' + scope + '.'}</EmptyState>
      )}
      {!!assigned?.length && (
        <ul className="m-0 list-none p-0">
          {assigned.map((person) => (
            <li key={person.assignmentId}>
              <div>
                <strong>{person.name}</strong>
                <small>{humanize(person.status)}</small>
              </div>
              {editable && (
                <Button
                  variant="secondary"
                  type="button"
                  disabled={action.busy}
                  aria-label={'Remove ' + person.name}
                  onClick={async () => {
                    if (
                      !(await requestConfirmation({
                        title: 'Remove staff assignment?',
                        message:
                          'This staff member will lose access through this assignment.',
                        confirmLabel: 'Remove',
                        danger: true,
                      }))
                    )
                      return;
                    action.run(
                      () => api.delete(path + '/' + person.assignmentId),
                      'Staff assignment removed.',
                    );
                  }}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
