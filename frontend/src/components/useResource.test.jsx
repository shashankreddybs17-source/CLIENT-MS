import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import api from '../api/client.js';
import { useResource } from './useResource.js';
import { LoadState } from '../features/operations/shared.jsx';

vi.mock('../api/client.js', () => ({
  default: { get: vi.fn() },
  errorMessage: () => 'Could not load the resource.',
}));

beforeEach(() => vi.resetAllMocks());

it('shows loading until a resource request succeeds', async () => {
  let complete;
  api.get.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    }),
  );
  const { result } = renderHook(() => useResource('/resource'));

  expect(result.current.pending).toBe(true);
  await act(async () => complete({ data: [{ id: 'one' }] }));
  expect(result.current).toMatchObject({
    pending: false,
    error: '',
    data: [{ id: 'one' }],
  });
});

it('returns the shared error message when a resource request fails', async () => {
  api.get.mockRejectedValue(new Error('network failure'));
  const { result } = renderHook(() => useResource('/resource'));

  await waitFor(() => expect(result.current.pending).toBe(false));
  expect(result.current.error).toBe('Could not load the resource.');
  expect(result.current.data).toBeNull();
});

it('shows the module empty state for a successful empty result', () => {
  render(
    <LoadState
      resource={{ pending: false, error: '', data: [] }}
      empty="Nothing here yet."
    />,
  );

  expect(screen.getByText('Nothing here yet.')).toBeInTheDocument();
});
