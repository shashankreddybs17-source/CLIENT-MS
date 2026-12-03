import api, { errorMessage } from '../../api/client.js';
import { useState } from 'react';
import {
  Field,
  Notice,
  PageHeading,
  Button,
  Input,
  Select,
  Card,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';

const moduleNames = {
  dashboard: 'Dashboard',
  clients: 'Client Management',
  services: 'Service Management',
  projects: 'Project Management',
  team: 'Team Management',
  tasks: 'Task Management',
  work: 'Work Tracker',
  calendar: 'Calendar',
  approvals: 'Approvals',
  files: 'Files & Deliverables',
  messages: 'Messages',
  requests: 'Requests & Support',
  documents: 'Documents',
  reports: 'Reports & Analytics',
  finance: 'Finance & Billing',
  settings: 'Settings',
  meetings: 'Meetings',
  notifications: 'Notifications',
};

function RoleForm({ role, catalog, editable, busy, save }) {
  function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const permissions = {};
    for (const [module, actions] of Object.entries(catalog)) {
      const selected = actions.filter((action) =>
        data.has(module + ':' + action),
      );
      if (selected.length) permissions[module] = selected;
    }
    void save(role?.id, {
      name: role?.isSystem ? role.name : data.get('name'),
      description: data.get('description'),
      permissions,
    });
  }

  return (
    <Card>
      <h2>{role ? role.name + ' permissions' : 'Create a role'}</h2>
      {role?.isAdminRole && (
        <p className="text-sm text-muted">
          The system Admin role has full access.
        </p>
      )}
      <form className="grid gap-4" onSubmit={submit}>
        <fieldset
          className="m-0 min-w-0 border-0 p-0 grid gap-4"
          disabled={busy || !editable}
        >
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,195px),1fr))]">
            <Field label="Role name">
              <Input
                name="name"
                defaultValue={role?.name}
                readOnly={role?.isSystem}
                maxLength={120}
                required
              />
            </Field>
            <Field label="Description">
              <Input
                name="description"
                defaultValue={role?.description}
                maxLength={500}
              />
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,195px),1fr))]">
            {Object.entries(catalog).map(([module, actions]) => (
              <fieldset
                className="min-w-0 rounded-lg border border-border px-3 py-2.5 [&_legend]:px-1 [&_legend]:text-sm [&_legend]:font-semibold [&_label]:mr-2 [&_label]:inline-flex [&_label]:min-h-7 [&_label]:items-center [&_label]:gap-1 [&_label]:text-xs [&_label]:text-muted"
                key={module}
              >
                <legend>{moduleNames[module] ?? module}</legend>
                {actions.map((action) => (
                  <label key={action}>
                    <Input
                      type="checkbox"
                      name={module + ':' + action}
                      defaultChecked={role?.permissions[module]?.includes(
                        action,
                      )}
                    />
                    {action.replaceAll('_', ' ')}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          {editable && (
            <Button variant="primary">
              {role ? 'Save permissions' : 'Create role'}
            </Button>
          )}
        </fieldset>
      </form>
    </Card>
  );
}

export function RoleSettings({ user, embedded = false }) {
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({});
  const roles = useResource('/roles', revision);
  const selected = selection ?? roles.data?.roles[0]?.id ?? '';
  const role = roles.data?.roles.find(({ id }) => selected === id);
  const canCreate = can(user, 'settings', 'create');
  const editable = role
    ? !role.isAdminRole && can(user, 'settings', 'edit')
    : canCreate;

  async function save(id, payload) {
    setBusy(true);
    setFeedback({});
    try {
      if (id) {
        await api.put('/roles/' + id, payload);
      } else {
        const { data } = await api.post('/roles', payload);
        setSelection(data.id);
      }
      setRevision((value) => value + 1);
      setFeedback({ message: id ? 'Permissions saved.' : 'Role created.' });
    } catch (error) {
      setFeedback({ error: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!embedded && (
        <PageHeading
          title="Settings"
          description="Manage the permissions available to each staff role."
        />
      )}
      <Notice error={roles.error} />
      <Notice error={feedback.error}>{feedback.message}</Notice>
      {roles.pending && <Notice>Loading roles…</Notice>}
      {roles.data && (
        <>
          <div className="max-w-xs">
            <Field label="Role">
              <Select
                value={selected}
                disabled={busy}
                onChange={(event) => {
                  setSelection(event.target.value);
                  setFeedback({});
                }}
              >
                {roles.data.roles.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
                {canCreate && <option value="">Create a new role</option>}
              </Select>
            </Field>
          </div>
          {(role || (selected === '' && canCreate)) && (
            <RoleForm
              key={selected + JSON.stringify(role ?? null)}
              role={role}
              catalog={roles.data.catalog}
              editable={editable}
              busy={busy}
              save={save}
            />
          )}
        </>
      )}
    </>
  );
}
