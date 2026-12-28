import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import CreateProjectModal from '../CreateProjectModal';

describe('CreateProjectModal', () => {
  it('closes on successful submission', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onCreate = vi.fn(async () => {});

    render(
      <CreateProjectModal
        open
        existingProjects={[]}
        isSubmitting={false}
        onClose={onClose}
        onCreate={onCreate}
      />
    );

    await user.type(screen.getByLabelText('Project Name'), 'Graph Lab');
    await user.click(screen.getByRole('button', { name: 'Create Project' }));

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate).toHaveBeenCalledWith({
      name: 'Graph Lab',
      languageId: 'cpp',
      description: '',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps modal open on rejected onCreate without unhandled rejection and allows subsequent success', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onCreate = vi
      .fn()
      .mockRejectedValueOnce(new Error('Quota exceeded'))
      .mockResolvedValueOnce(undefined);

    render(
      <CreateProjectModal
        open
        existingProjects={[]}
        isSubmitting={false}
        onClose={onClose}
        onCreate={onCreate}
      />
    );

    await user.type(screen.getByLabelText('Project Name'), 'Retryable App');
    await user.click(screen.getByRole('button', { name: 'Create Project' }));

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Create New Project' })).toBeInTheDocument();

    // Subsequent successful submission closes modal
    await user.click(screen.getByRole('button', { name: 'Create Project' }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(2));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
