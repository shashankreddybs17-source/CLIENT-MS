import api from '../../api/client.js';
import { Link } from 'react-router-dom';
import { useState, useEffect } from 'react';
import { Bell } from 'lucide-react';
import {
  EmptyState,
  Field,
  Input,
  Notice,
  Button,
  Card,
} from '../../components/ui.jsx';
import { useResource } from '../../components/useResource.js';
import { labels } from './definitions.js';
import { ActionNotice, showDate, useAction } from './shared.jsx';
import { getSocket } from '../../realtime/socket.js';
import { toast } from 'sonner';

function destination(item) {
  if (item.module === 'clients') return '/clients/' + item.recordId;
  if (item.module === 'projects') return '/projects/' + item.projectId;
  return '/' + item.module + '?record=' + item.recordId;
}

export function NotificationMenu() {
  const [revision, setRevision] = useState(0);
  const [opened, setOpened] = useState(false);
  const refresh = () => setRevision((value) => value + 1);
  const notifications = useResource('/notifications', revision);
  const [preferenceRevision, setPreferenceRevision] = useState(0);
  const preferences = useResource(
    '/notifications/preferences',
    preferenceRevision,
  );
  const action = useAction(refresh);
  const preferenceAction = useAction(() =>
    setPreferenceRevision((value) => value + 1),
  );
  const list = Array.isArray(notifications.data) ? notifications.data : [];
  const unread = list.filter(({ readAt }) => !readAt).length;

  useEffect(() => {
    const socket = getSocket();
    const received = ({ title }) => {
      setRevision((value) => value + 1);
      if (title) toast.info(title);
    };
    socket.on('notification:new', received);
    socket.connect();
    const timer = window.setInterval(
      () => setRevision((value) => value + 1),
      15000,
    );
    return () => {
      window.clearInterval(timer);
      socket.off('notification:new', received);
      socket.disconnect();
    };
  }, []);

  return (
    <div className="relative">
      <Button
        variant="quiet"
        icon={Bell}
        type="button"
        aria-label={`Notifications${unread > 0 ? `, ${unread} unread` : ''}`}
        aria-expanded={opened}
        aria-controls="notification-tray"
        className="relative"
        onClick={() => {
          setOpened(!opened);
          if (!opened) refresh();
        }}
      >
        <span className="hidden sm:inline">Notifications</span>
        {unread > 0 && (
          <>
            <span className="ml-1 rounded-full bg-primary-soft px-1.5 py-0.5 text-primary">
              {unread}
            </span>
            <span
              aria-hidden="true"
              className="absolute right-1 top-1 h-2 w-2 rounded-full bg-danger ring-2 ring-white"
            />
          </>
        )}
      </Button>
      {opened && (
        <Card
          className="absolute right-0 top-[calc(100%+8px)] z-30 max-h-[min(510px,70vh)] w-[min(410px,calc(100vw-28px))] overflow-y-auto rounded-xl border border-border bg-white p-4 shadow-xl max-[760px]:fixed max-[760px]:right-3 max-[760px]:top-auto"
          id="notification-tray"
          aria-label="Recent notifications"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <h2>Notifications</h2>
            {unread > 0 && (
              <Button
                variant="quiet"
                type="button"
                disabled={action.busy}
                onClick={() =>
                  action.run(
                    () => api.post('/notifications/read-all'),
                    'All notifications marked as read.',
                  )
                }
              >
                Mark all read
              </Button>
            )}
          </div>
          <Notice error={notifications.error} />
          <ActionNotice action={action} />
          <details className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer font-semibold">
              Notification preferences
            </summary>
            {preferences.data && (
              <form
                className="mt-3 grid gap-3"
                key={JSON.stringify(preferences.data)}
                onSubmit={(event) => {
                  event.preventDefault();
                  const data = new FormData(event.currentTarget);
                  const modules = Object.keys(labels).filter(
                    (module) =>
                      ![
                        'dashboard',
                        'team',
                        'settings',
                        'notifications',
                        'milestones',
                        'deliverables',
                      ].includes(module),
                  );
                  void preferenceAction.run(
                    () =>
                      api.put('/notifications/preferences', {
                        inApp: data.has('inApp'),
                        email: data.has('email'),
                        disabledModules: modules.filter(
                          (module) => !data.has(module),
                        ),
                      }),
                    'Notification preferences saved.',
                  );
                }}
              >
                <label className="flex items-center gap-2 text-sm">
                  <Input
                    type="checkbox"
                    name="inApp"
                    defaultChecked={preferences.data.inApp}
                  />
                  In-app notifications
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Input
                    type="checkbox"
                    name="email"
                    defaultChecked={preferences.data.email}
                  />
                  Email notifications
                </label>
                <Field label="Modules to notify me about">
                  <div className="grid gap-1 sm:grid-cols-2">
                    {Object.entries(labels)
                      .filter(([module]) =>
                        [
                          'clients',
                          'services',
                          'projects',
                          'tasks',
                          'work',
                          'calendar',
                          'approvals',
                          'files',
                          'documents',
                          'messages',
                          'requests',
                          'meetings',
                          'reports',
                        ].includes(module),
                      )
                      .map(([module, label]) => (
                        <label
                          key={module}
                          className="flex items-center gap-2 text-sm"
                        >
                          <Input
                            type="checkbox"
                            name={module}
                            defaultChecked={
                              !preferences.data.disabledModules.includes(module)
                            }
                          />
                          {label}
                        </label>
                      ))}
                  </div>
                </Field>
                <Button variant="secondary" disabled={preferenceAction.busy}>
                  Save preferences
                </Button>
                <ActionNotice action={preferenceAction} />
              </form>
            )}
          </details>
          {notifications.pending && <Notice>Loading notifications…</Notice>}
          {!notifications.pending && !list.length && (
            <EmptyState>No notifications yet.</EmptyState>
          )}
          {list.length > 0 && (
            <ul className="m-0 list-none p-0 [&>li]:border-t [&>li]:border-border [&>li]:p-2 [&_small]:mt-1 [&_small]:block [&_a]:font-semibold [&_a]:text-primary">
              {list.map((item) => (
                <li key={item.id} data-unread={!item.readAt}>
                  <Link
                    to={destination(item)}
                    onClick={() => {
                      setOpened(false);
                      if (!item.readAt)
                        void action.run(() =>
                          api.post('/notifications/' + item.id + '/read'),
                        );
                    }}
                  >
                    {item.title}
                  </Link>
                  <small>
                    {labels[item.module]} · {showDate(item.createdAt)}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
