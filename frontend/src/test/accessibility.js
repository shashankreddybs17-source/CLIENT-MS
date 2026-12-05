import axe from 'axe-core';
import { expect } from 'vitest';

export async function expectAccessible(container) {
  const results = await axe.run(container, {
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    },
  });
  expect(
    results.violations.map(({ id, help, nodes }) => ({
      id,
      help,
      elements: nodes.map(({ target }) => target),
    })),
  ).toEqual([]);
}
