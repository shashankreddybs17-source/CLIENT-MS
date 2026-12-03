import { useSearchParams } from 'react-router-dom';
import { PageHeading, Table, Tabs } from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { LoadState } from '../operations/shared.jsx';
import { humanize } from '../operations/definitions.js';
import { Team } from './Team.jsx';

function Workload() {
  const workload = useResource('/team/workload');
  return (
    <>
      <LoadState resource={workload} empty="No staff workload to show." />
      {!!workload.data?.length && (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <Table>
            <thead>
              <tr>
                {[
                  'Staff member',
                  'Status',
                  'Projects',
                  'Open tasks',
                  'Overdue tasks',
                  'Done tasks',
                  'Open requests',
                ].map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {workload.data.map((person) => (
                <tr key={person.id}>
                  <td>{person.name}</td>
                  <td>{humanize(person.status)}</td>
                  <td>{person.projects}</td>
                  <td>{person.open}</td>
                  <td>{person.overdue}</td>
                  <td>{person.done}</td>
                  <td>{person.requests}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}

export function TeamWorkspace({ user }) {
  const [params, setParams] = useSearchParams();
  const workload = params.get('tab') === 'workload';
  return (
    <>
      <PageHeading
        title="Team Management"
        description="Staff access, client and project assignments, and workload."
      />
      <Tabs
        label="Team sections"
        tabs={[
          { value: 'staff', label: 'Staff accounts' },
          { value: 'workload', label: 'Workload' },
        ]}
        value={workload ? 'workload' : 'staff'}
        onChange={(value) =>
          setParams(value === 'workload' ? { tab: value } : {})
        }
      />
      {workload ? <Workload /> : <Team user={user} embedded />}
    </>
  );
}
