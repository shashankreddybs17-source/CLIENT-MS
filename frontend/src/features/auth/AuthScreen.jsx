import api, { errorMessage } from '../../api/client.js';
import { useState } from 'react';
import { Brand, Field, Notice, Button, Input } from '../../components/ui.jsx';

export function AuthScreen({ changing = false, onUser, onSignOut }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setError('');
    if (changing && fields.newPassword !== fields.confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    delete fields.confirmPassword;
    setBusy(true);
    try {
      const { data } = await api.post(
        changing ? '/auth/password' : '/auth/login',
        fields,
        { skipRefresh: !changing },
      );
      onUser(data);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-page bg-[radial-gradient(ellipse_at_top_left,_var(--color-primary-soft),_transparent_55%)] p-4 sm:p-6">
      <div className="grid w-full max-w-[440px] gap-6">
        <Brand dark />
        <section className="rounded-2xl border border-border bg-card p-6 shadow-[0_16px_50px_rgba(15,23,42,0.08)] sm:p-9">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-text-primary">
            {changing ? 'Set a new password' : 'Sign in'}
          </h1>
          <p className="mb-5 mt-2 text-sm leading-6 text-text-secondary">
            {changing
              ? 'Replace your temporary password to access the Admin Panel.'
              : 'Use the account provided by your administrator.'}
          </p>
          <form onSubmit={submit} className="grid gap-4">
            {!changing && (
              <Field label="Email address">
                <Input
                  name="email"
                  type="email"
                  autoComplete="username"
                  maxLength={254}
                  required
                />
              </Field>
            )}
            <Field label={changing ? 'Temporary password' : 'Password'}>
              <Input
                name={changing ? 'currentPassword' : 'password'}
                type="password"
                autoComplete="current-password"
                maxLength={128}
                required
              />
            </Field>
            {changing && (
              <>
                <Field label="New password" hint="Use at least 12 characters.">
                  <Input
                    name="newPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={128}
                    required
                  />
                </Field>
                <Field label="Confirm new password">
                  <Input
                    name="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={128}
                    required
                  />
                </Field>
              </>
            )}
            <Notice error={error} />
            <Button variant="primary" disabled={busy} loading={busy}>
              {busy ? 'Please wait…' : changing ? 'Update password' : 'Sign in'}
            </Button>
            {changing && (
              <Button
                variant="quiet"
                type="button"
                disabled={busy}
                onClick={onSignOut}
              >
                Sign out
              </Button>
            )}
          </form>
        </section>
      </div>
    </main>
  );
}
