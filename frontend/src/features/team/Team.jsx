import api, { errorMessage } from '../../api/client.js';
import { useState } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Notice,
  PageHeading,
  Input,
  Select,
  Table,
  Card,
  requestConfirmation,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';

function RoleSelect({ roles, selected }) {
  return (
    <Select name="roleId" defaultValue={selected ?? ''} required>
      <option value="" disabled>
        Select a role
      </option>
      {roles.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </Select>
  );
}

function StaffEditor({
  staff,
  roles,
  assignments,
  clients,
  projects,
  busy,
  mutate,
}) {
  const [clientId, setClientId] = useState('');
  const accountPath = '/team/' + staff.id;
  const assignmentPath = accountPath + '/assignments';
  const names = Object.fromEntries(
    [...clients, ...projects].map(({ id, name }) => [id, name]),
  );

  function save(event, path, method, message) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    if (fields.projectId === '') delete fields.projectId;
    void mutate(
      () => api[method](path, fields),
      message,
      () => {
        if (method === 'post') setClientId('');
        if (fields.temporaryPassword) form.reset();
      },
    );
  }

  const active = staff.status === 'active';
  return (
    <Card className="grid gap-4" aria-label={'Manage ' + staff.name}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2>{staff.name}</h2>
          <p>{staff.email}</p>
        </div>
        <Button
          variant={active ? 'danger' : 'secondary'}
          type="button"
          disabled={busy}
          onClick={async () => {
            if (
              active &&
              !(await requestConfirmation({
                title: 'Deactivate staff account?',
                message:
                  'The staff member will lose access until the account is reactivated.',
                confirmLabel: 'Deactivate',
                danger: true,
              }))
            )
              return;
            mutate(
              () =>
                api.patch(accountPath, {
                  status: active ? 'deactivated' : 'active',
                }),
              active ? 'Account deactivated.' : 'Account reactivated.',
            );
          }}
        >
          {active ? 'Deactivate account' : 'Reactivate account'}
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,195px),1fr))]">
        <form
          className="grid gap-4"
          onSubmit={(event) =>
            save(event, accountPath, 'patch', 'Role updated.')
          }
        >
          <Field label="Staff role">
            <RoleSelect
              key={staff.roleId}
              selected={staff.roleId}
              roles={roles}
            />
          </Field>
          <Button variant="secondary" disabled={busy}>
            Save role
          </Button>
        </form>
        <form
          className="grid gap-4"
          onSubmit={(event) =>
            save(
              event,
              accountPath,
              'patch',
              'Password reset. The account must change it at sign-in.',
            )
          }
        >
          <Field label="New temporary password">
            <Input
              name="temporaryPassword"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />
          </Field>
          <Button variant="secondary" disabled={busy}>
            Reset password
          </Button>
        </form>
      </div>
      <div className="border-t border-border pt-4">
        <h3>Assignments</h3>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) =>
            save(event, assignmentPath, 'post', 'Assignment added.')
          }
        >
          <Field label="Client">
            <Select
              name="clientId"
              value={clientId}
              onChange={(event) => setClientId(event.target.value)}
              required
            >
              <option value="" disabled>
                Choose a client
              </option>
              {clients.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Project">
            <Select
              key={clientId}
              name="projectId"
              disabled={!clientId}
              defaultValue=""
            >
              <option value="">Client record only</option>
              {projects
                .filter((project) => project.clientId === clientId)
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </Select>
          </Field>
          <Button variant="primary" disabled={busy || !clientId}>
            Add assignment
          </Button>
        </form>
        {assignments.length ? (
          <ul className="mt-3.5 list-none p-0 text-sm [&>li]:flex [&>li]:flex-wrap [&>li]:items-center [&>li]:justify-between [&>li]:gap-3 [&>li]:border-t [&>li]:border-border [&>li]:py-2 [&_small]:mt-1 [&_small]:block">
            {assignments.map((item) => (
              <li key={item.id}>
                <span>
                  <strong>{names[item.clientId] ?? 'Client record'}</strong>
                  <small>
                    {item.projectId
                      ? (names[item.projectId] ?? 'Project record')
                      : 'Client access'}
                  </small>
                </span>
                <Button
                  variant="quiet"
                  type="button"
                  disabled={busy}
                  aria-label={
                    'Remove ' +
                    (names[item.projectId || item.clientId] ?? 'record') +
                    ' assignment'
                  }
                  onClick={async () => {
                    if (
                      !(await requestConfirmation({
                        title: 'Remove assignment?',
                        message: 'This access assignment will be removed.',
                        confirmLabel: 'Remove',
                        danger: true,
                      }))
                    )
                      return;
                    mutate(
                      () => api.delete(assignmentPath + '/' + item.id),
                      'Assignment removed.',
                    );
                  }}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">
            No client or project assignments yet.
          </p>
        )}
      </div>
    </Card>
  );
}

export function Team({ user, embedded = false }) {
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({});
  const canCreate = can(user, 'team', 'create');
  const canEdit = can(user, 'team', 'edit');
  const team = useResource('/team', revision);
  const roles = useResource(canCreate || canEdit ? '/roles' : null);
  const clients = useResource(canEdit ? '/clients' : null);
  const projects = useResource(canEdit ? '/projects' : null);
  const staffRoles = (roles.data?.roles ?? []).filter(
    ({ isAdminRole }) => !isAdminRole,
  );
  const account = team.data?.staff.find(({ id }) => selected === id);

  async function mutate(operation, message, onSuccess) {
    setBusy(true);
    setFeedback({});
    try {
      const response = await operation();
      onSuccess?.(response);
      setRevision((value) => value + 1);
      setFeedback({ message });
    } catch (error) {
      setFeedback({ error: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  function createStaff(event) {
    event.preventDefault();
    const form = event.currentTarget;
    void mutate(
      () => api.post('/team', Object.fromEntries(new FormData(form))),
      'Staff account created.',
      ({ data }) => {
        form.reset();
        setSelected(data.id);
      },
    );
  }

  return (
    <>
      {!embedded && (
        <PageHeading
          title="Team Management"
          description="Create staff accounts and manage their access to clients and projects."
        />
      )}
      <Notice
        error={team.error || roles.error || clients.error || projects.error}
      />
      <Notice error={feedback.error}>{feedback.message}</Notice>
      {canCreate && (
        <Card>
          <h2>Add a staff account</h2>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={createStaff}
          >
            <Field label="Full name">
              <Input name="name" maxLength={120} required />
            </Field>
            <Field label="Email address">
              <Input name="email" type="email" maxLength={254} required />
            </Field>
            <Field label="Role">
              <RoleSelect roles={staffRoles} />
            </Field>
            <Field label="Temporary password">
              <Input
                name="temporaryPassword"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
              />
            </Field>
            <Button variant="primary" disabled={busy || !staffRoles.length}>
              Create account
            </Button>
          </form>
        </Card>
      )}
      {team.pending && <Notice>Loading staff accounts…</Notice>}
      {team.data?.staff.length === 0 && (
        <EmptyState>No staff accounts yet.</EmptyState>
      )}
      {team.data?.staff.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <Table>
            <thead>
              <tr>
                <th scope="col">Staff member</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                {canEdit && <th scope="col">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {team.data.staff.map((person) => (
                <tr key={person.id}>
                  <td>
                    <strong>{person.name}</strong>
                    <small>{person.email}</small>
                  </td>
                  <td>
                    {staffRoles.find(({ id }) => id === person.roleId)?.name ??
                      '—'}
                  </td>
                  <td>
                    <Badge
                      tone={person.status === 'active' ? 'success' : 'danger'}
                    >
                      {person.status === 'active' ? 'Active' : 'Deactivated'}
                    </Badge>
                    {person.mustChangePassword && (
                      <small>Password change required</small>
                    )}
                  </td>
                  {canEdit && (
                    <td>
                      <Button
                        variant="quiet"
                        type="button"
                        disabled={busy}
                        aria-label={'Manage ' + person.name}
                        onClick={() => {
                          setSelected(person.id);
                          setFeedback({});
                        }}
                      >
                        Manage
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {canEdit && account && (
        <StaffEditor
          key={account.id}
          staff={account}
          roles={staffRoles}
          clients={clients.data ?? []}
          projects={projects.data ?? []}
          assignments={team.data.assignments.filter(
            ({ userId }) => userId === account.id,
          )}
          busy={busy}
          mutate={mutate}
        />
      )}
    </>
  );
}
