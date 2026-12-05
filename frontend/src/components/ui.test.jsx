import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import {
  Button,
  DataTableFooter,
  Field,
  FilterSelect,
  Input,
  Modal,
  Stepper,
  validateFormStep,
} from './ui.jsx';

it('keeps secondary buttons outlined and only shows a button icon when appropriate', () => {
  render(
    <>
      <Button variant="secondary">Open details</Button>
      <Button variant="accent">Save draft</Button>
    </>,
  );
  const secondary = screen.getByRole('button', { name: 'Open details' });
  const accent = screen.getByRole('button', { name: 'Save draft' });
  expect(secondary).toHaveClass('bg-white');
  expect(secondary).not.toHaveClass('bg-accent');
  expect(secondary.querySelector('svg')).toBeNull();
  expect(accent).toHaveClass('bg-accent');
});

it('shows a compact filter label once when there is no chosen filter', () => {
  render(
    <FilterSelect label="Status" value="all" onChange={vi.fn()}>
      <option value="all">Status</option>
      <option value="active">Active</option>
    </FilterSelect>,
  );
  const control = screen.getByRole('combobox', { name: 'Status filter' });
  expect(control).toHaveTextContent('Status');
  expect(control).not.toHaveTextContent('Status: Status');
});

it('renders field errors with accessible invalid state and description wiring', () => {
  render(
    <Field label="Company name" required error="Enter a company name.">
      <Input name="name" />
    </Field>,
  );
  const input = screen.getByLabelText('Company name');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(input).toHaveAttribute('aria-describedby');
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a company name.');
});

it('keeps the modal footer outside the scrollable body and supports fixed height', () => {
  const { container } = render(
    <Modal
      title="Create record"
      open
      fixedHeight
      footer={<Button>Save</Button>}
    >
      <div>Form content</div>
    </Modal>,
  );
  const dialog = screen.getByRole('dialog', { name: 'Create record' });
  const body = dialog.querySelector('.overflow-y-auto');
  const footer = dialog.querySelector('footer');
  expect(dialog).toHaveClass('h-[min(90dvh,56rem)]');
  expect(body).not.toContainElement(footer);
  expect(footer.parentElement).toBe(dialog);
  expect(container).toContainElement(dialog);
});

it('traps focus in the modal and restores focus when Escape closes it', async () => {
  const user = userEvent.setup();
  function ModalHarness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <Button onClick={() => setOpen(true)}>Open modal</Button>
        <Modal
          title="Accessible dialog"
          open={open}
          onClose={() => setOpen(false)}
          footer={<Button>Save</Button>}
        >
          <Input aria-label="Record name" />
        </Modal>
      </>
    );
  }
  render(<ModalHarness />);
  const trigger = screen.getByRole('button', { name: 'Open modal' });
  await user.click(trigger);
  const dialog = await screen.findByRole('dialog', {
    name: 'Accessible dialog',
  });
  const close = within(dialog).getByRole('button', { name: 'Close' });
  const save = within(dialog).getByRole('button', { name: 'Save' });
  await waitFor(() => expect(close).toHaveFocus());
  await user.keyboard('{Shift>}{Tab}{/Shift}');
  expect(save).toHaveFocus();
  await user.keyboard('{Tab}');
  expect(close).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(
    screen.queryByRole('dialog', { name: 'Accessible dialog' }),
  ).toBeNull();
  await waitFor(() => expect(trigger).toHaveFocus());
});

it('renders step completion and can focus the first invalid field', async () => {
  const onChange = vi.fn();
  render(
    <Stepper
      steps={['Company', 'Contacts', 'Review']}
      value={1}
      invalidSteps={[1]}
      onChange={onChange}
    />,
  );
  expect(screen.getByRole('button', { name: /Company/ })).not.toHaveAttribute(
    'aria-current',
  );
  expect(screen.getByRole('button', { name: /Contacts/ })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Company' }));
  expect(onChange).toHaveBeenCalledWith(0);
});

it('shows the displayed item range in the shared table footer', () => {
  render(
    <DataTableFooter
      total={42}
      page={2}
      pageSize={10}
      onPageChange={vi.fn()}
      onPageSizeChange={vi.fn()}
      itemName="clients"
    />,
  );
  expect(screen.getByText(/Showing 11.*20 of 42 clients/)).toBeInTheDocument();
});

it('reports field-level validation and focuses the first invalid field', () => {
  const form = document.createElement('form');
  const input = document.createElement('input');
  input.name = 'name';
  form.append(input);
  document.body.append(form);
  const focus = vi.spyOn(input, 'focus');
  const schema = {
    safeParse: () => ({
      success: false,
      error: { issues: [{ path: ['name'], message: 'Required.' }] },
    }),
  };
  const result = validateFormStep(schema, {}, { form });
  expect(result).toMatchObject({ valid: false, errors: { name: 'Required.' } });
  expect(focus).toHaveBeenCalled();
  form.remove();
});
