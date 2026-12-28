import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BackendFolder, WorkspaceFile } from '../../../types/workspace';
import Modal from '../../ui/Modal';
import {
  DeleteFolderModal,
  MoveFileModal,
  NewFolderModal,
  RenameFolderModal,
} from '../WorkspaceModals';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFolder(
  id: number,
  name: string,
  parentFolderId: number | null = null,
  projectId = 10
): BackendFolder {
  return {
    id,
    name,
    project_id: projectId,
    parent_folder_id: parentFolderId,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

function makeFile(
  id: string,
  name: string,
  folderId: number | null = null
): WorkspaceFile {
  return {
    id,
    name,
    languageId: 'python',
    content: 'print(1)',
    savedContent: 'print(1)',
    compilerVersion: '3.12',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    version: 1,
    folderId,
    filePath: name,
    contentLoaded: true,
  };
}

describe('WorkspaceModals', () => {
  describe('NewFolderModal', () => {
    it('does not render when closed and renders root vs nested descriptions when open', () => {
      const onClose = vi.fn();
      const onCreate = vi.fn(async () => true);

      const { rerender } = render(
        <NewFolderModal open={false} parentFolderName={null} onClose={onClose} onCreate={onCreate} />
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

      rerender(
        <NewFolderModal open parentFolderName={null} onClose={onClose} onCreate={onCreate} />
      );
      expect(screen.getByRole('dialog', { name: 'Create New Folder' })).toBeInTheDocument();
      expect(screen.getByText('Create a folder at the project root.')).toBeInTheDocument();
      const input = screen.getByLabelText('Folder Name');
      expect(input).toHaveAttribute('placeholder', 'e.g. src');
      expect(input).toHaveValue('');

      rerender(
        <NewFolderModal open parentFolderName="src" onClose={onClose} onCreate={onCreate} />
      );
      expect(screen.getByText('Create a subfolder inside "src".')).toBeInTheDocument();
    });

    it('validates empty, whitespace-only, invalid characters, and . / .. and clears error on typing', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onCreate = vi.fn(async () => true);

      render(<NewFolderModal open parentFolderName={null} onClose={onClose} onCreate={onCreate} />);

      const input = screen.getByLabelText('Folder Name');
      const submitBtn = screen.getByRole('button', { name: 'Create Folder' });

      // Empty
      await user.click(submitBtn);
      expect(screen.getByText('Folder name is required.')).toBeInTheDocument();
      expect(onCreate).not.toHaveBeenCalled();

      // Typing clears error
      await user.type(input, '   ');
      expect(screen.queryByText('Folder name is required.')).not.toBeInTheDocument();

      // Whitespace-only
      await user.click(submitBtn);
      expect(screen.getByText('Folder name is required.')).toBeInTheDocument();
      expect(onCreate).not.toHaveBeenCalled();

      // Invalid characters and special names
      for (const bad of ['bad/name', 'a:b', '.', '..']) {
        await user.clear(input);
        await user.type(input, bad);
        await user.click(submitBtn);
        expect(screen.getByText('Folder name contains invalid characters.')).toBeInTheDocument();
      }
      expect(onCreate).not.toHaveBeenCalled();
    });

    it('trims submitted name, closes on true, and stays open on false', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onCreate = vi.fn(async () => false);

      render(<NewFolderModal open parentFolderName={null} onClose={onClose} onCreate={onCreate} />);

      const input = screen.getByLabelText('Folder Name');
      await user.type(input, '  components  ');
      await user.click(screen.getByRole('button', { name: 'Create Folder' }));

      expect(onCreate).toHaveBeenCalledTimes(1);
      expect(onCreate).toHaveBeenCalledWith('components');
      expect(onClose).not.toHaveBeenCalled();

      onCreate.mockResolvedValueOnce(true);
      await user.click(screen.getByRole('button', { name: 'Create Folder' }));
      expect(onCreate).toHaveBeenCalledTimes(2);
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('prevents double submission and blocks Cancel, Escape, and backdrop dismissal while submitting', async () => {
      const user = userEvent.setup();
      const deferred = createDeferred<boolean>();
      const onClose = vi.fn();
      const onCreate = vi.fn(() => deferred.promise);

      render(<NewFolderModal open parentFolderName={null} onClose={onClose} onCreate={onCreate} />);

      const input = screen.getByLabelText('Folder Name');
      await user.type(input, 'utils');
      await user.click(screen.getByRole('button', { name: 'Create Folder' }));

      const submittingBtn = screen.getByRole('button', { name: 'Creating...' });
      const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
      expect(submittingBtn).toBeDisabled();
      expect(cancelBtn).toBeDisabled();

      // Repeated form submit, Escape, and backdrop click must be ignored
      const form = submittingBtn.closest('form')!;
      fireEvent.submit(form);
      await user.keyboard('{Escape}');
      const backdrop = screen.getByRole('dialog').parentElement?.firstElementChild as HTMLElement;
      await user.click(backdrop);

      expect(onCreate).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();

      await act(async () => {
        deferred.resolve(true);
        await Promise.resolve();
      });

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('RenameFolderModal', () => {
    it('initializes with currentName and resets stale input and errors on reopen', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onRename = vi.fn(async () => true);

      const { rerender } = render(
        <RenameFolderModal open currentName="src" onClose={onClose} onRename={onRename} />
      );

      const input = screen.getByLabelText('Folder Name');
      expect(input).toHaveValue('src');

      await user.clear(input);
      await user.click(screen.getByRole('button', { name: 'Rename' }));
      expect(screen.getByText('Folder name is required.')).toBeInTheDocument();

      rerender(
        <RenameFolderModal open={false} currentName="src" onClose={onClose} onRename={onRename} />
      );
      rerender(
        <RenameFolderModal open currentName="lib" onClose={onClose} onRename={onRename} />
      );

      expect(screen.getByLabelText('Folder Name')).toHaveValue('lib');
      expect(screen.queryByText('Folder name is required.')).not.toBeInTheDocument();
    });

    it('validates empty and invalid names and closes directly without calling onRename when unchanged', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onRename = vi.fn(async () => true);

      render(<RenameFolderModal open currentName="src" onClose={onClose} onRename={onRename} />);

      const input = screen.getByLabelText('Folder Name');
      const renameBtn = screen.getByRole('button', { name: 'Rename' });

      await user.clear(input);
      await user.click(renameBtn);
      expect(screen.getByText('Folder name is required.')).toBeInTheDocument();

      await user.type(input, '..');
      await user.click(renameBtn);
      expect(screen.getByText('Folder name contains invalid characters.')).toBeInTheDocument();
      expect(onRename).not.toHaveBeenCalled();

      // Unchanged trimmed name closes directly
      await user.clear(input);
      await user.type(input, '  src  ');
      await user.click(renameBtn);
      expect(onRename).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('trims changed name, closes on true, stays open on false, and prevents double submit/Escape while submitting', async () => {
      const user = userEvent.setup();
      const deferred = createDeferred<boolean>();
      const onClose = vi.fn();
      const onRename = vi.fn(async () => false);

      render(<RenameFolderModal open currentName="old" onClose={onClose} onRename={onRename} />);

      const input = screen.getByLabelText('Folder Name');
      await user.clear(input);
      await user.type(input, '  new_name  ');
      await user.click(screen.getByRole('button', { name: 'Rename' }));

      expect(onRename).toHaveBeenCalledTimes(1);
      expect(onRename).toHaveBeenCalledWith('new_name');
      expect(onClose).not.toHaveBeenCalled();

      onRename.mockImplementationOnce(() => deferred.promise);
      await user.click(screen.getByRole('button', { name: 'Rename' }));

      const renamingBtn = screen.getByRole('button', { name: 'Renaming...' });
      expect(renamingBtn).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

      fireEvent.submit(renamingBtn.closest('form')!);
      await user.keyboard('{Escape}');
      expect(onRename).toHaveBeenCalledTimes(2);
      expect(onClose).not.toHaveBeenCalled();

      await act(async () => {
        deferred.resolve(true);
        await Promise.resolve();
      });

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('DeleteFolderModal', () => {
    it('renders title, description, and singular/plural descendant counts', () => {
      const onClose = vi.fn();
      const onConfirm = vi.fn(async () => true);

      const { rerender } = render(
        <DeleteFolderModal
          open
          folderName="assets"
          descendantFolderCount={1}
          affectedFileCount={1}
          hasUnsavedFiles={false}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      );

      expect(screen.getByRole('dialog', { name: 'Delete Folder' })).toBeInTheDocument();
      expect(
        screen.getByText(
          'Deleting "assets" permanently removes all nested folders and files inside it.'
        )
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          (_content, element) =>
            element?.tagName === 'P' &&
            /Affected items:\s*1\s+nested\s+folder\s+and\s+1\s+file\./i.test(
              element.textContent ?? ''
            )
        )
      ).toBeInTheDocument();

      rerender(
        <DeleteFolderModal
          open
          folderName="assets"
          descendantFolderCount={2}
          affectedFileCount={3}
          hasUnsavedFiles={false}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      );
      expect(
        screen.getByText(
          (_content, element) =>
            element?.tagName === 'P' &&
            /Affected items:\s*2\s+nested\s+folders\s+and\s+3\s+files\./i.test(
              element.textContent ?? ''
            )
        )
      ).toBeInTheDocument();
    });

    it('blocks confirmation and dismissal via delete when hasUnsavedFiles is true', async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();
      const onConfirm = vi.fn(async () => true);

      render(
        <DeleteFolderModal
          open
          folderName="src"
          descendantFolderCount={0}
          affectedFileCount={2}
          hasUnsavedFiles
          onClose={onClose}
          onConfirm={onConfirm}
        />
      );

      expect(
        screen.getByText(
          'This folder contains unsaved file changes. Save or discard them before deleting.'
        )
      ).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Delete Folder' }));
      expect(onConfirm).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('shows inline error on false, closes on true, and blocks repeat confirm/Escape while submitting', async () => {
      const user = userEvent.setup();
      const deferred = createDeferred<boolean>();
      const onClose = vi.fn();
      const onConfirm = vi.fn(async () => false);

      render(
        <DeleteFolderModal
          open
          folderName="src"
          descendantFolderCount={1}
          affectedFileCount={1}
          hasUnsavedFiles={false}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      );

      await user.click(screen.getByRole('button', { name: 'Delete Folder' }));
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
      expect(
        screen.getByText(
          'Unable to delete folder. Resolve any unsaved files or permissions issues.'
        )
      ).toBeInTheDocument();

      onConfirm.mockImplementationOnce(() => deferred.promise);
      await user.click(screen.getByRole('button', { name: 'Delete Folder' }));

      const deletingBtn = screen.getByRole('button', { name: 'Deleting...' });
      expect(deletingBtn).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

      await user.click(deletingBtn);
      await user.keyboard('{Escape}');
      expect(onConfirm).toHaveBeenCalledTimes(2);
      expect(onClose).not.toHaveBeenCalled();

      await act(async () => {
        deferred.resolve(true);
        await Promise.resolve();
      });

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('MoveFileModal', () => {
    it('renders Project Root, sorted hierarchical paths, excludes current folder, and submits null or numeric ID', async () => {
      const user = userEvent.setup();
      const src = makeFolder(1, 'src', null);
      const components = makeFolder(2, 'components', 1);
      const utils = makeFolder(3, 'utils', null);
      const file = makeFile('101', 'App.tsx', 2);
      const onClose = vi.fn();
      const onMove = vi.fn(async () => true);

      render(
        <MoveFileModal
          open
          file={file}
          folders={[utils, components, src]}
          onClose={onClose}
          onMove={onMove}
        />
      );

      expect(screen.getByRole('dialog', { name: 'Move File' })).toBeInTheDocument();
      expect(screen.getByText('Choose a new destination for "App.tsx".')).toBeInTheDocument();

      // Open Dropdown and verify options: Project Root first, then alphabetical paths excluding current (2)
      const trigger = screen.getByRole('button', { name: /Destination/i });
      await user.click(trigger);

      const listbox = screen.getByRole('listbox', { name: 'Destination' });
      const optionTexts = within(listbox)
        .getAllByRole('option')
        .map((opt) => opt.textContent);
      expect(optionTexts).toEqual(['Project Root/', 'src', 'utils']);
      expect(within(listbox).queryByText('src/components')).not.toBeInTheDocument();

      // Default selection is Project Root -> submits null
      await user.click(within(listbox).getByRole('option', { name: /Project Root/i }));
      await user.click(screen.getByRole('button', { name: 'Move File' }));
      expect(onMove).toHaveBeenCalledTimes(1);
      expect(onMove).toHaveBeenCalledWith(null);
      expect(onClose).toHaveBeenCalledTimes(1);

      // Select folder 'utils' (id: 3) -> submits 3
      await user.click(screen.getByRole('button', { name: /Destination/i }));
      await user.click(screen.getByRole('option', { name: 'utils' }));
      await user.click(screen.getByRole('button', { name: 'Move File' }));
      expect(onMove).toHaveBeenLastCalledWith(3);
    });

    it('disables Move File when no destination folders are available and handles file={null} safely', () => {
      const rootFile = makeFile('101', 'root.py', null);
      const onClose = vi.fn();
      const onMove = vi.fn(async () => true);

      const { rerender } = render(
        <MoveFileModal open file={rootFile} folders={[]} onClose={onClose} onMove={onMove} />
      );

      expect(
        screen.getByText('No other destination folders are available. Create a folder first.')
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Move File' })).toBeDisabled();

      rerender(<MoveFileModal open file={null} folders={[]} onClose={onClose} onMove={onMove} />);
      expect(
        screen.getByText('No other destination folders are available. Create a folder first.')
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Move File' })).toBeDisabled();
    });

    it('handles cyclic folder hierarchy without infinite recursion', async () => {
      const user = userEvent.setup();
      const f1 = makeFolder(1, 'alpha', 2);
      const f2 = makeFolder(2, 'beta', 1);
      const rootFile = makeFile('101', 'main.py', null);
      const onClose = vi.fn();
      const onMove = vi.fn(async () => true);

      render(
        <MoveFileModal
          open
          file={rootFile}
          folders={[f1, f2]}
          onClose={onClose}
          onMove={onMove}
        />
      );

      await user.click(screen.getByRole('button', { name: /Destination/i }));
      const listbox = screen.getByRole('listbox', { name: 'Destination' });
      expect(within(listbox).getAllByRole('option')).toHaveLength(2);
    });

    it('keeps modal open on false, shows Moving..., and blocks repeat submit/Escape while submitting', async () => {
      const user = userEvent.setup();
      const deferred = createDeferred<boolean>();
      const folder = makeFolder(5, 'src', null);
      const rootFile = makeFile('101', 'main.py', null);
      const onClose = vi.fn();
      const onMove = vi.fn(async () => false);

      render(
        <MoveFileModal
          open
          file={rootFile}
          folders={[folder]}
          onClose={onClose}
          onMove={onMove}
        />
      );

      await user.click(screen.getByRole('button', { name: 'Move File' }));
      expect(onMove).toHaveBeenCalledTimes(1);
      expect(onMove).toHaveBeenCalledWith(5);
      expect(onClose).not.toHaveBeenCalled();

      onMove.mockImplementationOnce(() => deferred.promise);
      await user.click(screen.getByRole('button', { name: 'Move File' }));

      const movingBtn = screen.getByRole('button', { name: 'Moving...' });
      expect(movingBtn).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();

      fireEvent.submit(movingBtn.closest('form')!);
      await user.keyboard('{Escape}');
      expect(onMove).toHaveBeenCalledTimes(2);
      expect(onClose).not.toHaveBeenCalled();

      await act(async () => {
        deferred.resolve(true);
        await Promise.resolve();
      });

      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe('Modal focus lifecycle', () => {
    it('moves initial focus into the dialog when no child element is focused', async () => {
      render(
        <Modal open onClose={vi.fn()} title="Test Modal">
          <input aria-label="Inner Input" />
        </Modal>
      );

      const dialog = screen.getByRole('dialog', { name: 'Test Modal' });
      await waitFor(() => {
        expect(document.activeElement).toBe(dialog);
      });
    });

    it('preserves focus on an inner input if focused before the scheduled animation frame', async () => {
      const rafCallbacks: FrameRequestCallback[] = [];
      const rafSpy = vi
        .spyOn(window, 'requestAnimationFrame')
        .mockImplementation((cb) => {
          rafCallbacks.push(cb);
          return rafCallbacks.length;
        });
      const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

      try {
        render(
          <Modal open onClose={vi.fn()} title="Focus Guard Modal">
            <input aria-label="Inner Input" />
          </Modal>
        );

        const input = screen.getByLabelText('Inner Input');
        input.focus();
        expect(document.activeElement).toBe(input);

        act(() => {
          rafCallbacks.forEach((cb) => cb(0));
        });

        expect(document.activeElement).toBe(input);
      } finally {
        rafSpy.mockRestore();
        cancelSpy.mockRestore();
      }
    });

    it('does not restart autofocus on inline onClose changes, invokes latest onClose, and restores previous focus on close', async () => {
      const trigger = document.createElement('button');
      trigger.textContent = 'Open Modal';
      document.body.appendChild(trigger);
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      const firstOnClose = vi.fn();
      const latestOnClose = vi.fn();

      try {
        const { rerender } = render(
          <Modal open onClose={() => firstOnClose()} title="Lifecycle Modal">
            <input aria-label="Inner Input" />
          </Modal>
        );

        const input = screen.getByLabelText('Inner Input');
        input.focus();
        expect(document.activeElement).toBe(input);

        // Rerender with a new inline onClose callback identity
        rerender(
          <Modal open onClose={() => latestOnClose()} title="Lifecycle Modal">
            <input aria-label="Inner Input" />
          </Modal>
        );

        // Wait a tick for any rAF if it had been erroneously scheduled
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(document.activeElement).toBe(input);

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(firstOnClose).not.toHaveBeenCalled();
        expect(latestOnClose).toHaveBeenCalledTimes(1);

        rerender(
          <Modal open={false} onClose={() => latestOnClose()} title="Lifecycle Modal">
            <input aria-label="Inner Input" />
          </Modal>
        );
        expect(document.activeElement).toBe(trigger);
      } finally {
        trigger.remove();
      }
    });
  });
});
