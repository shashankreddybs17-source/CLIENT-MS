import api, { errorMessage } from '../../api/client.js';
import { useState, useEffect } from 'react';
import { Field, Notice, Button, Card } from '../../components/ui.jsx';
import { RichText, RichTextEditor } from '../../components/RichTextEditor.jsx';
import { useResource } from '../../components/useResource.js';
import { can } from '../auth/access.js';
import { VersionLinks } from './FileWorkspace.jsx';
import {
  ActionNotice,
  FormFields,
  formValues,
  LoadState,
  showDate,
  useAction,
  useLookups,
} from './shared.jsx';

const memberFields = [
  {
    name: 'participantIds',
    label: 'Group participants',
    type: 'multi',
    source: 'people',
    required: true,
  },
];
const messageFields = [
  {
    name: 'body',
    label: 'Write a group message',
    type: 'textarea',
    required: true,
  },
  {
    name: 'fileIds',
    label: 'Attach scoped files',
    type: 'multi',
    source: 'files',
  },
];

export function Conversation({ record, user, refresh }) {
  const [revision, setRevision] = useState(0);
  const [history, setHistory] = useState({ items: [], more: true });
  const [loading, setLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [editor, setEditor] = useState(null);
  const path = '/messages/' + record.id;
  const posts = useResource(path + '/posts', revision);
  const linkedTasks = useResource(path + '/tasks', revision);
  const lookups = useLookups('messages', record, user, ['people', 'files']);
  const member = record.participantIds.includes(user.id);
  const canPost = member && can(user, 'messages', 'create');
  const canManage =
    user.userType === 'admin' && can(user, 'messages', 'create');
  const participants = record.participantIds.map(
    (id) =>
      lookups.people?.find((person) => person.id === id)?.name ??
      'Group member',
  );
  const action = useAction(() => setRevision((value) => value + 1));
  const manage = useAction(refresh);

  useEffect(() => {
    const timer = window.setInterval(
      () => setRevision((value) => value + 1),
      12000,
    );
    return () => window.clearInterval(timer);
  }, []);

  function send(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = editor?.getText().trim() ?? '';
    if (!body) return;
    const attachments = formValues(form, messageFields.slice(1));
    void action.run(
      () =>
        api.post(path + '/posts', {
          ...attachments,
          body,
          content: editor.getJSON(),
        }),
      'Message sent.',
      () => {
        form.reset();
        editor.commands.clearContent();
      },
    );
  }
  function saveParticipants(event) {
    event.preventDefault();
    const body = formValues(event.currentTarget, memberFields);
    void manage.run(
      () => api.put(path + '/participants', body),
      'Participants updated.',
    );
  }
  async function older() {
    const first = history.items[0] ?? posts.data?.[0];
    if (!first) return;
    setLoading(true);
    setHistoryError('');
    try {
      const { data } = await api.get(path + '/posts?before=' + first.id);
      setHistory((previous) => ({
        items: [...data, ...previous.items],
        more: data.length === 75,
      }));
    } catch (error) {
      setHistoryError(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }
  const visible = Array.from(
    new Map(
      [...history.items, ...(posts.data ?? [])].map((item) => [item.id, item]),
    ).values(),
  );
  return (
    <Card className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2>Group conversation</h2>
          <p>{participants.join(', ')}</p>
        </div>
      </div>
      {canManage && (
        <details>
          <summary>Manage participants</summary>
          <form className="grid gap-4 mt-3" onSubmit={saveParticipants}>
            <FormFields
              key={record.participantIds.join(',')}
              fields={memberFields}
              record={record}
              lookups={lookups}
            />
            <Button variant="secondary" disabled={manage.busy}>
              Save participants
            </Button>
          </form>
        </details>
      )}
      <ActionNotice action={manage} />
      {(visible.length >= 75 || history.items.length > 0) && history.more && (
        <Button
          variant="secondary"
          type="button"
          disabled={loading}
          onClick={older}
        >
          Load older messages
        </Button>
      )}
      <Notice error={historyError} />
      <LoadState resource={posts} empty="No messages yet." />
      {visible.length > 0 && (
        <ol className="m-0 list-none p-0 [&>li]:border-l-2 [&>li]:border-primary/30 [&>li]:bg-page/70 [&>li]:px-3 [&>li]:py-2.5 [&>li+li]:mt-2 [&_p]:mt-2 [&_small]:mt-1 [&_small]:block">
          {visible.map((item) => (
            <li key={item.id}>
              <strong>{item.author}</strong>
              <small>{showDate(item.createdAt)}</small>
              <RichText content={item.content} fallback={item.body} />
              <LinkedTasksForMessage
                item={item}
                user={user}
                tasks={(linkedTasks.data ?? []).filter(
                  (task) => task.sourceId === item.id,
                )}
                refresh={() => setRevision((value) => value + 1)}
              />
              {can(user, 'files', 'view') &&
                item.fileIds?.map((id) => (
                  <VersionLinks key={id} fileId={id} compact />
                ))}
            </li>
          ))}
        </ol>
      )}
      {canPost && (
        <form className="grid gap-4" onSubmit={send}>
          <Field label="Write a group message">
            <RichTextEditor
              label="Write a group message"
              onReady={setEditor}
            />
          </Field>
          {can(user, 'files', 'view') && (
            <FormFields fields={messageFields.slice(1)} lookups={lookups} />
          )}
          <Button variant="primary" disabled={action.busy}>
            Send message
          </Button>
        </form>
      )}
      {canManage && !member && (
        <p className="text-sm text-muted">
          Add yourself as a participant to post in this group.
        </p>
      )}
      <ActionNotice action={action} />
    </Card>
  );
}

function LinkedTasksForMessage({ item, user, tasks, refresh }) {
  const action = useAction(refresh);
  return (
    <div className="mt-2 grid gap-1 text-sm">
      <strong>Linked tasks</strong>
      {tasks.map((task) => (
        <a key={task.id} href={'/tasks?record=' + task.id}>
          {task.name}
        </a>
      ))}
      {can(user, 'tasks', 'create') && (
        <Button
          variant="quiet"
          type="button"
          disabled={action.busy}
          onClick={() =>
            void action.run(
              () =>
                api.post('/messages/' + item.id + '/tasks', {
                  name: item.body.slice(0, 120) || 'Follow up on message',
                }),
              'Task linked to message.',
            )
          }
        >
          Create linked task
        </Button>
      )}
      <ActionNotice action={action} />
    </div>
  );
}
