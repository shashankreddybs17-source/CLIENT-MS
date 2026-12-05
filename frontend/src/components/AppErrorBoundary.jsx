import { Component } from 'react';
import { Link } from 'react-router-dom';
import { Button } from './ui.jsx';

export class AppErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main
        className="mx-auto grid min-h-[60vh] w-full max-w-2xl content-center gap-4 px-4"
        role="alert"
      >
        <section className="grid gap-3 rounded-2xl border border-border bg-card p-6 shadow-card sm:p-8">
          <p className="m-0 text-xs font-semibold uppercase tracking-[0.14em] text-primary">
            Error 500
          </p>
          <h1 className="m-0 font-display text-2xl font-semibold">
            This page couldn’t be loaded
          </h1>
          <p className="m-0 text-sm text-text-secondary">
            Something went wrong while displaying this page. Return to your
            workspace and try again.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => window.location.reload()}>
              Reload page
            </Button>
            <Link
              className="inline-flex min-h-10 items-center px-3 text-sm font-medium text-primary underline-offset-4 hover:underline"
              to="/"
            >
              Back to workspace
            </Link>
          </div>
        </section>
      </main>
    );
  }
}
