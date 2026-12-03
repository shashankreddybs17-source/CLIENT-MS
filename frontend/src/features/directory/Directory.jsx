import api, { errorMessage } from '../../api/client.js';
import { Link } from 'react-router-dom';
import { useState } from 'react';
import {
  EmptyState,
  Field,
  Notice,
  PageHeading,
  Button,
  Select,
  Table,
  Card,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import {
  clientFields,
  humanize,
  projectFields,
} from '../operations/definitions.js';
import { FormFields, formValues, showDate } from '../operations/shared.jsx';

export { DashboardHome as Dashboard } from './DashboardHome.jsx';
export function Directory({ module, user }) {
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const projects = module === 'projects';
  const noun = projects ? 'project' : 'client';
  const fields = projects ? projectFields : clientFields;
  const canCreate = user.userType === 'admin' && can(user, module, 'create');
  const directory = useResource('/' + module, revision);
  const clients = useResource(
    projects && can(user, 'clients', 'view') ? '/clients' : null,
  );
  const clientNames = Object.fromEntries(
    (clients.data ?? []).map(({ id, name }) => [id, name]),
  );

  async function create(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setError('');
    setSaving(true);
    try {
      await api.post('/' + module, {
        ...formValues(form, fields),
        ...(projects && { clientId: new FormData(form).get('clientId') }),
      });
      form.reset();
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeading
        title={projects ? 'Project Management' : 'Client Management'}
        description={
          user.userType === 'admin'
            ? projects
              ? 'Project profiles, deadlines, and deliverables.'
              : 'Client profiles, contacts, and assigned services.'
            : 'Records assigned to you.'
        }
      />
      <Notice error={directory.error || clients.error} />
      {directory.pending && <Notice>Loading records…</Notice>}
      {canCreate && (
        <Card>
          <h2>{'Add ' + (projects ? 'a project' : 'a client')}</h2>
          <form className="grid gap-4" onSubmit={create}>
            <FormFields fields={fields} />
            {projects && (
              <Field label="Client">
                <Select name="clientId" defaultValue="" required>
                  <option value="" disabled>
                    Choose a client
                  </option>
                  {(clients.data ?? []).map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Button
              variant="primary"
              disabled={saving || (projects && !clients.data?.length)}
            >
              {'Add ' + noun}
            </Button>
          </form>
          <Notice error={error} />
          {projects && clients.data?.length === 0 && (
            <p className="text-sm text-muted">
              Create a client before adding a project.
            </p>
          )}
        </Card>
      )}
      {directory.data?.length === 0 && (
        <EmptyState>{'No ' + module + ' to show.'}</EmptyState>
      )}
      {directory.data?.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <Table>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Status</th>
                {projects && <th scope="col">Client</th>}
                {projects && <th scope="col">Deadline</th>}
              </tr>
            </thead>
            <tbody>
              {directory.data.map(({ id, name, clientId, status, dueAt }) => (
                <tr key={id}>
                  <td>
                    <Link
                      className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                      to={'/' + module + '/' + id}
                    >
                      {name}
                    </Link>
                  </td>
                  <td>
                    {humanize(status ?? (projects ? 'planned' : 'active'))}
                  </td>
                  {projects && <td>{clientNames[clientId] ?? '—'}</td>}
                  {projects && <td>{showDate(dueAt)}</td>}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}
