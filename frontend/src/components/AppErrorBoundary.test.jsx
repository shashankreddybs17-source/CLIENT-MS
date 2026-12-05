import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from './AppErrorBoundary.jsx';

function BrokenPage() {
  throw new Error('private implementation detail');
}

afterEach(() => vi.restoreAllMocks());

it('renders a safe recovery screen without exposing raw errors', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(
    <MemoryRouter>
      <AppErrorBoundary>
        <BrokenPage />
      </AppErrorBoundary>
    </MemoryRouter>,
  );

  expect(screen.getByText('Error 500')).toBeInTheDocument();
  expect(
    screen.getByRole('heading', { name: 'This page couldn’t be loaded' }),
  ).toBeInTheDocument();
  expect(screen.queryByText('private implementation detail')).toBeNull();
  expect(
    screen.getByRole('link', { name: 'Back to workspace' }),
  ).toHaveAttribute('href', '/');
});
