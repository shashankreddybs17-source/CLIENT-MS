import api from '../../api/client.js';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import {
  EmptyState,
  Notice,
  PageHeading,
  Button,
  Card,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import {
  clientFields,
  humanize,
  labels,
  projectFields,
} from '../operations/definitions.js';
import { Records } from '../operations/Records.jsx';
import { DeliveryActions, ReportActions } from '../operations/Workflows.jsx';
import {
  ActionNotice,
  FormFields,
  formValues,
  showDate,
  showValue,
  useAction,
} from '../operations/shared.jsx';

const sectionNames = {
  services: 'Assigned services',
  projects: 'Projects',
  documents: 'Documents',
  files: 'Files & deliverables',
  team: 'Assigned staff',
};

function Summary({ record, sections, module, user, refresh }) {
  const [editing, setEditing] = useState(false);
  const action = useAction(refresh);
  const fields = module === 'clients' ? clientFields : projectFields;
  function save(event) {
    event.preventDefault();
    const changes = formValues(event.currentTarget, fields);
    void action.run(
      () => api.patch('/' + module + '/' + record.id, changes),
      'Profile updated.',
      () => setEditing(false),
    );
  }
  return (
    <>
      <Card className="grid gap-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2>Profile</h2>
            {record.description && (
              <p className="whitespace-pre-wrap break-words">
                {record.description}
              </p>
            )}
          </div>
          {can(user, module, 'edit') && (
            <Button
              variant="secondary"
              type="button"
              onClick={() => setEditing(!editing)}
            >
              {editing ? 'Close editor' : 'Edit profile'}
            </Button>
          )}
        </header>
        <ActionNotice action={action} />
        <dl className="m-0 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
          {fields
            .filter(({ name }) => !['name', 'description'].includes(name))
            .map(({ name, label }) => (
              <div key={name}>
                <dt>{label}</dt>
                <dd>
                  {name === 'website' && record.website ? (
                    <a
                      href={record.website}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {record.website}
                    </a>
                  ) : name === 'status' ? (
                    humanize(
                      record.status ??
                        (module === 'clients' ? 'active' : 'planned'),
                    )
                  ) : (
                    showValue(record[name], name)
                  )}
                </dd>
              </div>
            ))}
        </dl>
        {editing && (
          <form className="grid gap-4" onSubmit={save}>
            <FormFields fields={fields} record={record} />
            <Button variant="primary" disabled={action.busy}>
              Save profile
            </Button>
          </form>
        )}
      </Card>
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))]">
        {Object.entries(sectionNames)
          .filter(([key]) => sections[key])
          .map(([key, label]) => (
            <Card key={key}>
              <h2>{label}</h2>
              {sections[key].length ? (
                <ul className="m-0 list-none p-0">
                  {sections[key].map((item) => (
                    <li key={item.id}>
                      {key === 'team' ? (
                        <strong>{item.name}</strong>
                      ) : (
                        <Link
                          className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
                          to={
                            key === 'projects'
                              ? '/projects/' + item.id
                              : '/' + key + '?record=' + item.id
                          }
                        >
                          {item.name}
                        </Link>
                      )}
                      {item.frequency && (
                        <span>
                          {item.target} · {humanize(item.frequency)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">No records to show.</p>
              )}
            </Card>
          ))}
      </div>
    </>
  );
}

export function Profile({ module, user }) {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  const profile = useResource('/' + module + '/' + id + '/profile', revision);
  const { record, sections } = profile.data ?? {};
  const project = module === 'projects';
  const scope = record && { clientId: record.clientId, projectId: record.id };
  const tabs = [
    'profile',
    ...(project ? ['milestones', 'deliverables'] : []),
    ...(project && can(user, 'reports', 'view') ? ['reports'] : []),
    'activity',
  ];
  const selected = tabs.includes(params.get('tab'))
    ? params.get('tab')
    : 'profile';
  const chosenLabel = {
    profile: 'Profile',
    reports: 'Project reports',
    activity: 'Activity history',
  };
  return (
    <>
      <Link
        className="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
        to={'/' + module}
      >
        {'Back to ' + labels[module]}
      </Link>
      <Notice error={profile.error} />
      {profile.pending && <Notice>Loading profile…</Notice>}
      {record && (
        <>
          <PageHeading title={record.name} />
          <div
            className="flex flex-wrap gap-1.5 border-b border-border pb-1.5"
            aria-label="Profile sections"
          >
            {tabs.map((tab) => (
              <Button
                variant="quiet"
                type="button"
                aria-pressed={selected === tab}
                key={tab}
                onClick={() => setParams(tab === 'profile' ? {} : { tab })}
              >
                {chosenLabel[tab] ?? humanize(tab)}
              </Button>
            ))}
          </div>
          {selected === 'profile' && (
            <Summary
              key={record.id}
              record={record}
              sections={sections}
              module={module}
              user={user}
              refresh={refresh}
            />
          )}
          {selected === 'activity' && (
            <Card>
              <h2>Activity history</h2>
              {sections.activity.length ? (
                <ol className="m-0 list-none p-0 [&>li]:border-l-2 [&>li]:border-primary/30 [&>li]:bg-page/70 [&>li]:px-3 [&>li]:py-2.5 [&>li+li]:mt-2 [&_p]:mt-2 [&_small]:mt-1 [&_small]:block">
                  {sections.activity.map((item) => (
                    <li key={item.id}>
                      <strong>
                        {humanize(item.action)} ·{' '}
                        {labels[item.module] ?? humanize(item.module)}
                      </strong>
                      <small>{showDate(item.createdAt)}</small>
                    </li>
                  ))}
                </ol>
              ) : (
                <EmptyState>No recorded activity.</EmptyState>
              )}
            </Card>
          )}
          {['reports', 'milestones', 'deliverables'].includes(selected) && (
            <Records
              key={selected}
              collection={selected}
              user={user}
              fixedScope={scope}
              embedded
              extras={
                selected === 'reports'
                  ? ReportActions
                  : selected === 'deliverables'
                    ? DeliveryActions
                    : undefined
              }
            />
          )}
        </>
      )}
    </>
  );
}
