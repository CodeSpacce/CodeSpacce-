import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { BackendFolder, WorkspaceFile } from '../../../types/workspace';
import LanguageExplorer from '../LanguageExplorer';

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
  overrides: Partial<WorkspaceFile> = {}
): WorkspaceFile {
  return {
    id,
    name,
    languageId: 'python',
    content: 'print("hello")',
    savedContent: 'print("hello")',
    compilerVersion: '3.12',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    version: 1,
    folderId: null,
    filePath: name,
    contentLoaded: true,
    ...overrides,
  };
}

type ExplorerProps = ComponentProps<typeof LanguageExplorer>;

function renderExplorer(overrides: Partial<ExplorerProps> = {}) {
  const props: ExplorerProps = {
    selectedLanguageId: 'python',
    files: [],
    activeFileId: null,
    isBackendProjectMode: true,
    folders: [],
    expandedFolderIds: new Set<number>(),
    selectedFolderId: null,
    onSelectLanguage: vi.fn(),
    onSelectFile: vi.fn(),
    onRenameFile: vi.fn(),
    onDeleteFile: vi.fn(),
    onNewFile: vi.fn(),
    onToggleFolder: vi.fn(),
    onSelectFolder: vi.fn(),
    onNewFolder: vi.fn(),
    onRenameFolder: vi.fn(),
    onDeleteFolder: vi.fn(),
    onMoveFile: vi.fn(),
    onCollapse: vi.fn(),
    ...overrides,
  };

  const view = render(<LanguageExplorer {...props} />);
  return { ...view, props };
}

describe('LanguageExplorer', () => {
  describe('A. Backend hierarchical folder tree', () => {
    it('renders root folders/files, nested expanded children, alphabetical sorting, and counters', () => {
      const folderZ = makeFolder(1, 'z_utils', null);
      const folderA = makeFolder(2, 'a_src', null);
      const nestedB = makeFolder(3, 'b_components', 2);
      const nestedA = makeFolder(4, 'a_hooks', 2);

      const rootZ = makeFile('101', 'z_root.py', { folderId: null });
      const rootA = makeFile('102', 'a_root.py', { folderId: null });
      const inSrcZ = makeFile('103', 'z_main.py', { folderId: 2 });
      const inSrcA = makeFile('104', 'a_app.py', { folderId: 2 });
      const inHooks = makeFile('105', 'useThing.ts', { folderId: 4 });

      renderExplorer({
        folders: [folderZ, folderA, nestedB, nestedA],
        files: [rootZ, rootA, inSrcZ, inSrcA, inHooks],
        expandedFolderIds: new Set([2, 4]),
      });

      expect(screen.getByText('Explorer')).toBeInTheDocument();
      expect(screen.getByText('Files (5) · Folders (4)')).toBeInTheDocument();

      // Verify alphabetical ordering of folders & files via DOM order
      const labels = [
        'a_src',
        'a_hooks',
        'useThing.ts',
        'b_components',
        'a_app.py',
        'z_main.py',
        'z_utils',
        'a_root.py',
        'z_root.py',
      ];
      const elements = labels.map((label) => screen.getByText(label));
      for (let i = 0; i < elements.length - 1; i += 1) {
        const position = elements[i].compareDocumentPosition(elements[i + 1]);
        expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
    });

    it('hides descendants when parent folder is collapsed', () => {
      const parent = makeFolder(1, 'src', null);
      const childFolder = makeFolder(2, 'nested', 1);
      const childFile = makeFile('101', 'hidden.py', { folderId: 1 });

      renderExplorer({
        folders: [parent, childFolder],
        files: [childFile],
        expandedFolderIds: new Set(),
      });

      expect(screen.getByText('src')).toBeInTheDocument();
      expect(screen.queryByText('nested')).not.toBeInTheDocument();
      expect(screen.queryByText('hidden.py')).not.toBeInTheDocument();
    });

    it('shows Empty folder when an expanded folder has no children', () => {
      const emptyDir = makeFolder(1, 'empty_dir', null);

      renderExplorer({
        folders: [emptyDir],
        files: [],
        expandedFolderIds: new Set([1]),
      });

      expect(screen.getByText('Empty folder')).toBeInTheDocument();
    });

    it('shows No workspace files when both files and folders are empty', () => {
      renderExplorer({
        folders: [],
        files: [],
      });

      expect(screen.getByText('No workspace files')).toBeInTheDocument();
      expect(screen.getByText('Click New File to create one.')).toBeInTheDocument();
    });

    it('guards against reachable cyclic folder graphs while keeping valid sibling branches visible', () => {
      // Reachable cycle: root (1) -> nodeA (2) -> nodeB (3) -> nodeA (2)
      const root = makeFolder(1, 'root_cycle', null);
      const nodeA = makeFolder(2, 'cycle_a', 1);
      const nodeB = makeFolder(3, 'cycle_b', 2);
      const nodeALoop: BackendFolder = { ...nodeA, parent_folder_id: 3 };
      const sibling = makeFolder(4, 'valid_sibling', null);
      const siblingFile = makeFile('201', 'ok.py', { folderId: 4 });

      renderExplorer({
        folders: [root, nodeA, nodeB, nodeALoop, sibling],
        files: [siblingFile],
        expandedFolderIds: new Set([1, 2, 3, 4]),
      });

      expect(screen.getByText('root_cycle')).toBeInTheDocument();
      expect(screen.getAllByText('cycle_a')).toHaveLength(1);
      expect(screen.getAllByText('cycle_b')).toHaveLength(1);
      expect(screen.getByText('valid_sibling')).toBeInTheDocument();
      expect(screen.getByText('ok.py')).toBeInTheDocument();
    });
  });

  describe('B. Selection and visual state', () => {
    it('invokes both onToggleFolder and onSelectFolder on folder click, and deselects when already selected', async () => {
      const user = userEvent.setup();
      const folder = makeFolder(10, 'src', null);

      const { props, rerender } = renderExplorer({
        folders: [folder],
        selectedFolderId: null,
      });

      await user.click(screen.getByRole('button', { name: 'src' }));
      expect(props.onSelectFolder).toHaveBeenCalledWith(10);
      expect(props.onToggleFolder).toHaveBeenCalledWith(10);

      // Re-render with folder already selected -> clicking should pass null to onSelectFolder
      rerender(<LanguageExplorer {...props} selectedFolderId={10} />);
      await user.click(screen.getByRole('button', { name: 'src' }));
      expect(props.onSelectFolder).toHaveBeenLastCalledWith(null);
      expect(props.onToggleFolder).toHaveBeenCalledTimes(2);
    });

    it('invokes onSelectFile and applies active styling to activeFileId', async () => {
      const user = userEvent.setup();
      const active = makeFile('101', 'active.py');
      const inactive = makeFile('102', 'other.py');

      const { props } = renderExplorer({
        files: [active, inactive],
        activeFileId: '101',
      });

      const activeRow = screen.getByRole('button', { name: 'active.py' }).closest('li');
      const inactiveRow = screen.getByRole('button', { name: 'other.py' }).closest('li');
      expect(activeRow).toHaveClass('bg-[var(--ide-surface-hover)]', 'font-medium');
      expect(inactiveRow).not.toHaveClass('font-medium');

      await user.click(screen.getByRole('button', { name: 'other.py' }));
      expect(props.onSelectFile).toHaveBeenCalledWith('102');
    });

    it('shows dirty indicator only for files with unsaved changes', () => {
      const dirty = makeFile('101', 'dirty.py', {
        content: 'modified',
        savedContent: 'original',
      });
      const clean = makeFile('102', 'clean.py', {
        content: 'same',
        savedContent: 'same',
      });

      renderExplorer({
        files: [dirty, clean],
      });

      const dirtyBtn = screen.getByRole('button', { name: 'dirty.py' });
      const cleanBtn = screen.getByRole('button', { name: 'clean.py' });
      expect(within(dirtyBtn).getByTitle('Unsaved changes')).toBeInTheDocument();
      expect(within(cleanBtn).queryByTitle('Unsaved changes')).not.toBeInTheDocument();
    });

    it('applies selected styling to the selected folder', () => {
      const selected = makeFolder(1, 'selected_dir', null);
      const unselected = makeFolder(2, 'other_dir', null);

      renderExplorer({
        folders: [selected, unselected],
        selectedFolderId: 1,
      });

      const selectedContainer = screen.getByRole('button', { name: 'selected_dir' }).closest('div');
      const unselectedContainer = screen.getByRole('button', { name: 'other_dir' }).closest('div');
      expect(selectedContainer).toHaveClass('bg-[var(--ide-accent-soft)]', 'font-medium');
      expect(unselectedContainer).not.toHaveClass('bg-[var(--ide-accent-soft)]');
    });
  });

  describe('C. Folder and file actions', () => {
    it('executes folder row actions with exact arguments without triggering folder toggle/selection', async () => {
      const user = userEvent.setup();
      const folder = makeFolder(5, 'app', null);

      const { props } = renderExplorer({
        folders: [folder],
      });

      await user.click(screen.getByRole('button', { name: 'New file in app' }));
      expect(props.onNewFile).toHaveBeenCalledWith(5);

      await user.click(screen.getByRole('button', { name: 'New subfolder in app' }));
      expect(props.onNewFolder).toHaveBeenCalledWith(5);

      await user.click(screen.getByRole('button', { name: 'Rename app' }));
      expect(props.onRenameFolder).toHaveBeenCalledWith(folder);

      await user.click(screen.getByRole('button', { name: 'Delete app' }));
      expect(props.onDeleteFolder).toHaveBeenCalledWith(folder);

      expect(props.onToggleFolder).not.toHaveBeenCalled();
      expect(props.onSelectFolder).not.toHaveBeenCalled();
    });

    it('executes file row actions with exact arguments without triggering file selection', async () => {
      const user = userEvent.setup();
      const file = makeFile('42', 'main.py');

      const { props } = renderExplorer({
        files: [file],
      });

      await user.click(screen.getByRole('button', { name: 'Move main.py' }));
      expect(props.onMoveFile).toHaveBeenCalledWith(file);

      await user.click(screen.getByRole('button', { name: 'Rename main.py' }));
      expect(props.onRenameFile).toHaveBeenCalledWith(file);

      await user.click(screen.getByRole('button', { name: 'Delete main.py' }));
      expect(props.onDeleteFile).toHaveBeenCalledWith('42');

      expect(props.onSelectFile).not.toHaveBeenCalled();
    });

    it('passes selectedFolderId from header New File and New Folder buttons and hides New Folder/Move when unavailable', async () => {
      const user = userEvent.setup();
      const file = makeFile('1', 'root.py');

      const { props, rerender } = renderExplorer({
        files: [file],
        selectedFolderId: 9,
      });

      await user.click(screen.getByRole('button', { name: 'New File' }));
      expect(props.onNewFile).toHaveBeenCalledWith(9);

      await user.click(screen.getByRole('button', { name: 'New Folder' }));
      expect(props.onNewFolder).toHaveBeenCalledWith(9);

      // Conditional hiding when optional callbacks are omitted in backend mode
      rerender(
        <LanguageExplorer
          {...props}
          files={[makeFile('2', 'other.py')]}
          onNewFolder={undefined}
          onMoveFile={undefined}
        />
      );
      expect(screen.queryByRole('button', { name: 'New Folder' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Move other.py' })).not.toBeInTheDocument();
    });
  });

  describe('D. Scratchpad compatibility', () => {
    it('renders Languages header, preserves flat input file order, and omits backend-only actions', async () => {
      const user = userEvent.setup();
      const fileZ = makeFile('1', 'z_first.py', { folderId: 99 });
      const fileA = makeFile('2', 'a_second.py', { folderId: null });

      const { props } = renderExplorer({
        isBackendProjectMode: false,
        folders: [makeFolder(99, 'ignored_folder', null)],
        files: [fileZ, fileA],
        selectedFolderId: 99,
      });

      expect(screen.getByText('Languages')).toBeInTheDocument();
      expect(screen.getByText('Files (2)')).toBeInTheDocument();
      expect(screen.queryByText('ignored_folder')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'New Folder' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Move z_first.py' })).not.toBeInTheDocument();

      // Input order preserved (z_first.py before a_second.py)
      const firstEl = screen.getByText('z_first.py');
      const secondEl = screen.getByText('a_second.py');
      expect(
        firstEl.compareDocumentPosition(secondEl) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();

      await user.click(screen.getByRole('button', { name: 'New File' }));
      expect(props.onNewFile).toHaveBeenCalledWith(undefined);

      await user.click(screen.getByRole('option', { name: 'C++' }));
      expect(props.onSelectLanguage).toHaveBeenCalledWith('cpp');
    });
  });

  describe('E. Accessibility and interaction', () => {
    it('exposes explorer landmark, language listbox/options, aria-selected, and aria-expanded states', async () => {
      const user = userEvent.setup();
      const expanded = makeFolder(1, 'expanded_dir', null);
      const collapsed = makeFolder(2, 'collapsed_dir', null);

      const { props } = renderExplorer({
        selectedLanguageId: 'python',
        folders: [expanded, collapsed],
        expandedFolderIds: new Set([1]),
      });

      expect(
        screen.getByRole('region', { name: 'Programming Language Explorer' })
      ).toBeInTheDocument();

      const listbox = screen.getByRole('listbox', { name: 'Programming languages' });
      const pythonOption = within(listbox).getByRole('option', { name: 'Python' });
      const cppOption = within(listbox).getByRole('option', { name: 'C++' });
      expect(pythonOption).toHaveAttribute('aria-selected', 'true');
      expect(cppOption).toHaveAttribute('aria-selected', 'false');

      await user.click(cppOption);
      expect(props.onSelectLanguage).toHaveBeenCalledWith('cpp');

      expect(screen.getByRole('button', { name: 'expanded_dir' })).toHaveAttribute(
        'aria-expanded',
        'true'
      );
      expect(screen.getByRole('button', { name: 'collapsed_dir' })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
    });

    it('supports keyboard activation on folder toggles, file rows, and icon-only action buttons', async () => {
      const user = userEvent.setup();
      const folder = makeFolder(1, 'src', null);
      const file = makeFile('10', 'main.py');

      const { props } = renderExplorer({
        folders: [folder],
        files: [file],
      });

      const folderToggle = screen.getByRole('button', { name: 'src' });
      folderToggle.focus();
      await user.keyboard('{Enter}');
      expect(props.onToggleFolder).toHaveBeenCalledWith(1);
      expect(props.onSelectFolder).toHaveBeenCalledWith(1);

      const fileButton = screen.getByRole('button', { name: 'main.py' });
      fileButton.focus();
      await user.keyboard(' ');
      expect(props.onSelectFile).toHaveBeenCalledWith('10');

      const renameButton = screen.getByRole('button', { name: 'Rename main.py' });
      renameButton.focus();
      await user.keyboard('{Enter}');
      expect(props.onRenameFile).toHaveBeenCalledWith(file);
    });
  });

  describe('F. Layout and optional controls', () => {
    it('applies desktop width styling and omits fixed width in mobile mode', () => {
      const { rerender, props } = renderExplorer({
        width: 260,
        isMobile: false,
      });

      const region = screen.getByRole('region', { name: 'Programming Language Explorer' });
      expect(region).toHaveStyle({ width: '260px' });
      expect(region).toHaveClass('min-w-[180px]');

      rerender(<LanguageExplorer {...props} width={260} isMobile />);
      expect(region).not.toHaveStyle({ width: '260px' });
      expect(region).toHaveClass('w-full');
    });

    it('renders Collapse button conditionally on onCollapse and invokes it on click', async () => {
      const user = userEvent.setup();
      const { props, rerender } = renderExplorer();

      const collapseBtn = screen.getByRole('button', { name: 'Collapse Languages panel' });
      await user.click(collapseBtn);
      expect(props.onCollapse).toHaveBeenCalledTimes(1);

      rerender(<LanguageExplorer {...props} onCollapse={undefined} />);
      expect(
        screen.queryByRole('button', { name: 'Collapse Languages panel' })
      ).not.toBeInTheDocument();
    });
  });
});
