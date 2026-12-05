import { expect, it } from 'vitest';
import { definitions, schemas } from '../src/features/operations/schemas.js';

const createWork = schemas(definitions.work).create;
const validWork = {
  clientId: '507f1f77bcf86cd799439011',
  projectId: null,
  name: 'Publish GMB update',
  serviceId: '507f1f77bcf86cd799439012',
  category: 'gmb',
  performedAt: '2026-12-04T12:00:00.000Z',
  hours: 24,
  gmbReview: 'yes',
};

it('accepts a maximum one-day work entry and keeps hours backward-compatible', () => {
  expect(createWork.safeParse(validWork).success).toBe(true);
  expect(createWork.safeParse({ ...validWork, hours: null }).success).toBe(
    true,
  );
});

it('rejects work entries with non-positive or over-day hour values', () => {
  for (const hours of [0, -1, 24.01])
    expect(createWork.safeParse({ ...validWork, hours }).success).toBe(false);
});

it('rejects an unknown GMB review state', () => {
  expect(
    createWork.safeParse({ ...validWork, gmbReview: 'maybe' }).success,
  ).toBe(false);
});
