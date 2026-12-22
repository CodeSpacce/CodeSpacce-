import { type FormEvent, useEffect, useState } from 'react';
import type { PendingDiscardAction } from '../../hooks/useWorkspaceFiles';
import type {
  EditorAutoIndent,
  EditorSettings,
  EditorThemePreference,
  LanguageId,
} from '../../types/workspace';
import { getLanguageById, LANGUAGES } from '../../utils/languages';
import { Button, Dropdown, Input, Modal } from '../ui';

interface NewFileModalProps {
  open: boolean;
  defaultLanguageId: LanguageId;
  onClose: () => void;
  onCreate: (fileName: string, languageId: LanguageId) => void;
}

export function NewFileModal({
  open,
  defaultLanguageId,
  onClose,
  onCreate,
}: NewFileModalProps) {
  const [languageId, setLanguageId] = useState<LanguageId>(defaultLanguageId);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!open) return;
    setLanguageId(defaultLanguageId);
    setFileName(getLanguageById(defaultLanguageId).defaultFileName);
    setError(undefined);
  }, [open, defaultLanguageId]);

  const handleLanguageChange = (nextLang: LanguageId) => {
    setLanguageId(nextLang);
    setFileName(getLanguageById(nextLang).defaultFileName);
    setError(undefined);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = fileName.trim();
    if (!trimmed) {
      setError('File name is required.');
      return;
    }
    if (/[\\/:*?"<>|]/.test(trimmed)) {
      setError('File name contains invalid characters.');
      return;
    }
    onCreate(trimmed, languageId);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create New File"
      description="Select a language template and enter a file name."
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Dropdown<LanguageId>
          label="Programming Language"
          value={languageId}
          onChange={handleLanguageChange}
          options={LANGUAGES.map((lang) => ({
            value: lang.id,
            label: lang.name,
            description: lang.defaultCompiler,
          }))}
        />

        <Input
          label="File Name"
          value={fileName}
          onChange={(e) => {
            setFileName(e.target.value);
            if (error) setError(undefined);
          }}
          placeholder="e.g. solution.cpp"
          error={error}
          autoFocus
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm">
            Create File
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface SaveAsModalProps {
  open: boolean;
  currentName: string;
  onClose: () => void;
  onSaveAs: (nextName: string) => void;
}

export function SaveAsModal({ open, currentName, onClose, onSaveAs }: SaveAsModalProps) {
  const [fileName, setFileName] = useState(currentName);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (open) {
      setFileName(currentName);
      setError(undefined);
    }
  }, [open, currentName]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = fileName.trim();
    if (!trimmed) {
      setError('File name is required.');
      return;
    }
    if (/[\\/:*?"<>|]/.test(trimmed)) {
      setError('File name contains invalid characters.');
      return;
    }
    onSaveAs(trimmed);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Save File As"
      description="Create a saved copy or rename the active file in this workspace."
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="New File Name"
          value={fileName}
          onChange={(e) => {
            setFileName(e.target.value);
            if (error) setError(undefined);
          }}
          error={error}
          autoFocus
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm">
            Save As
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface RenameFileModalProps {
  open: boolean;
  currentName: string;
  onClose: () => void;
  onRename: (nextName: string) => void;
}

export function RenameFileModal({
  open,
  currentName,
  onClose,
  onRename,
}: RenameFileModalProps) {
  const [fileName, setFileName] = useState(currentName);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (open) {
      setFileName(currentName);
      setError(undefined);
    }
  }, [open, currentName]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = fileName.trim();
    if (!trimmed) {
      setError('File name is required.');
      return;
    }
    if (/[\\/:*?"<>|]/.test(trimmed)) {
      setError('File name contains invalid characters.');
      return;
    }
    onRename(trimmed);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Rename File"
      description="Updating the file extension will also switch the Monaco language mode."
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="File Name"
          value={fileName}
          onChange={(e) => {
            setFileName(e.target.value);
            if (error) setError(undefined);
          }}
          error={error}
          autoFocus
        />

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm">
            Rename
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface ConfirmDiscardModalProps {
  pending: PendingDiscardAction | null;
  onResolve: (choice: 'save' | 'discard' | 'cancel') => void;
}

export function ConfirmDiscardModal({ pending, onResolve }: ConfirmDiscardModalProps) {
  const fileName = pending?.file.name ?? '';
  const isDelete = pending?.type === 'delete-file';

  return (
    <Modal
      open={pending !== null}
      onClose={() => onResolve('cancel')}
      title={isDelete ? 'Delete unsaved file?' : 'Save changes before closing?'}
      description={`"${fileName}" has unsaved modifications.`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => onResolve('cancel')}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" onClick={() => onResolve('discard')}>
            {isDelete ? 'Delete Anyway' : 'Discard Changes'}
          </Button>
          {!isDelete ? (
            <Button variant="primary" size="sm" onClick={() => onResolve('save')}>
              Save &amp; Close
            </Button>
          ) : null}
        </>
      }
    >
      <p className="text-xs leading-relaxed text-[var(--cs-muted)]">
        {isDelete
          ? 'Deleting this file will permanently remove it from the local workspace.'
          : 'Your unsaved edits will be discarded if you close this tab without saving.'}
      </p>
    </Modal>
  );
}

interface EditorSettingsModalProps {
  open: boolean;
  settings: EditorSettings;
  onChange: (next: EditorSettings) => void;
  onClose: () => void;
}

export function EditorSettingsModal({
  open,
  settings,
  onChange,
  onClose,
}: EditorSettingsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Editor & Workspace Settings"
      description="Monaco editor preferences are saved locally in your browser."
      size="md"
      footer={
        <Button variant="primary" size="sm" onClick={onClose}>
          Done
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Dropdown<string>
          label="Editor Font Size"
          value={String(settings.fontSize)}
          onChange={(val) => onChange({ ...settings, fontSize: Number(val) })}
          options={[
            { value: '10', label: '10 px (Micro)' },
            { value: '11', label: '11 px' },
            { value: '12', label: '12 px (Compact)' },
            { value: '13', label: '13 px' },
            { value: '14', label: '14 px (Default)' },
            { value: '15', label: '15 px' },
            { value: '16', label: '16 px (Large)' },
            { value: '17', label: '17 px' },
            { value: '18', label: '18 px (Extra Large)' },
            { value: '20', label: '20 px' },
            { value: '22', label: '22 px' },
            { value: '24', label: '24 px' },
            { value: '28', label: '28 px (Max)' },
          ]}
        />

        <Dropdown<string>
          label="Tab Size"
          value={String(settings.tabSize)}
          onChange={(val) => onChange({ ...settings, tabSize: Number(val) })}
          options={[
            { value: '2', label: '2 spaces' },
            { value: '4', label: '4 spaces (Default)' },
          ]}
        />

        <Dropdown<EditorThemePreference>
          label="Editor Theme"
          value={settings.theme}
          onChange={(theme) => onChange({ ...settings, theme })}
          options={[
            { value: 'auto', label: 'Auto (Follow App Theme)' },
            { value: 'codespacce-dark', label: 'CodeSpacce Dark' },
            { value: 'codespacce-light', label: 'CodeSpacce Light' },
            { value: 'vs-dark', label: 'VS Code Dark' },
            { value: 'vs', label: 'VS Code Light' },
          ]}
        />

        <Dropdown<EditorAutoIndent>
          label="Auto Indentation"
          value={settings.autoIndent}
          onChange={(autoIndent) => onChange({ ...settings, autoIndent })}
          options={[
            { value: 'advanced', label: 'Advanced (Full)' },
            { value: 'brackets', label: 'Brackets' },
            { value: 'keep', label: 'Keep Indent' },
            { value: 'none', label: 'None' },
          ]}
        />

        <Dropdown<'LF' | 'CRLF'>
          label="Line Endings"
          value={settings.eol}
          onChange={(eol) => onChange({ ...settings, eol })}
          options={[
            { value: 'CRLF', label: 'CRLF' },
            { value: 'LF', label: 'LF' },
          ]}
        />

        <div className="flex flex-col justify-center space-y-2.5 pt-1">
          <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-[var(--cs-navy)]">
            <span>Show line numbers</span>
            <input
              type="checkbox"
              checked={settings.lineNumbers}
              onChange={(e) => onChange({ ...settings, lineNumbers: e.target.checked })}
              className="h-4 w-4 accent-[var(--cs-emerald)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-[var(--cs-navy)]">
            <span>Word wrap</span>
            <input
              type="checkbox"
              checked={settings.wordWrap}
              onChange={(e) => onChange({ ...settings, wordWrap: e.target.checked })}
              className="h-4 w-4 accent-[var(--cs-emerald)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-[var(--cs-navy)]">
            <span>Minimap visibility</span>
            <input
              type="checkbox"
              checked={settings.minimap}
              onChange={(e) => onChange({ ...settings, minimap: e.target.checked })}
              className="h-4 w-4 accent-[var(--cs-emerald)]"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between text-xs font-medium text-[var(--cs-navy)]">
            <span>Bracket pair colorization</span>
            <input
              type="checkbox"
              checked={settings.bracketPairColorization}
              onChange={(e) =>
                onChange({ ...settings, bracketPairColorization: e.target.checked })
              }
              className="h-4 w-4 accent-[var(--cs-emerald)]"
            />
          </label>
        </div>
      </div>
    </Modal>
  );
}

const SHORTCUTS = [
  { keys: 'Ctrl + S', action: 'Save active file locally (or remotely when configured)' },
  { keys: 'Ctrl + Enter', action: 'Run code in Compiler panel' },
  { keys: 'Ctrl + Space', action: 'Trigger IntelliSense / language completions' },
  { keys: 'Shift + Alt + F', action: 'Format active document' },
  { keys: 'Ctrl + = / Ctrl + - / Ctrl + 0', action: 'Zoom In / Zoom Out / Reset Editor Zoom' },
  { keys: 'Ctrl + F / Ctrl + H', action: 'Find / Replace in Monaco editor' },
  { keys: 'Ctrl + Z / Ctrl + Shift + Z', action: 'Undo / Redo in Monaco editor' },
  { keys: 'Ctrl + Alt + N', action: 'Open New File dialog' },
  { keys: 'Ctrl + Shift + P', action: 'Open Command Palette' },
  { keys: 'Esc', action: 'Close active overlay, palette, or AI drawer' },
] as const;

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keyboard Shortcuts"
      description="IDE workspace shortcuts (avoiding browser-reserved tab shortcuts)."
      size="sm"
      footer={
        <Button variant="primary" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      <ul className="divide-y divide-[var(--cs-border)]">
        {SHORTCUTS.map((item) => (
          <li key={item.keys} className="flex items-center justify-between gap-4 py-2 text-xs">
            <span className="text-[var(--cs-muted)]">{item.action}</span>
            <kbd className="shrink-0 rounded border border-[var(--cs-border)] bg-[var(--cs-surface)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--cs-navy)]">
              {item.keys}
            </kbd>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export function PlaceholderDestinationModal({
  title,
  onClose,
}: {
  title: string | null;
  onClose: () => void;
}) {
  return (
    <Modal
      open={title !== null}
      onClose={onClose}
      title={title ?? ''}
      description="Module status"
      size="sm"
      footer={
        <Button variant="primary" size="sm" onClick={onClose}>
          Return to Workspace
        </Button>
      }
    >
      <p className="text-sm text-[var(--cs-muted)]">
        The <strong className="text-[var(--cs-navy)]">{title}</strong> view is a placeholder in Phase
        2 and will be implemented in an upcoming phase once backend project storage is connected.
      </p>
    </Modal>
  );
}

export function ProfileModal({
  open,
  displayName,
  email,
  github,
  onClose,
}: {
  open: boolean;
  displayName?: string;
  email?: string;
  github?: string;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Session Profile"
      description="Current workspace identity state"
      size="sm"
      footer={
        <Button variant="primary" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-2 text-xs">
        <div className="flex justify-between gap-4 border-b border-[var(--cs-border)] pb-2">
          <span className="text-[var(--cs-muted)]">Name</span>
          <span className="font-medium text-[var(--cs-navy)]">
            {displayName || 'Local Session (Guest)'}
          </span>
        </div>
        <div className="flex justify-between gap-4 border-b border-[var(--cs-border)] pb-2">
          <span className="text-[var(--cs-muted)]">Email</span>
          <span className="font-medium text-[var(--cs-navy)]">
            {email || 'Not signed in'}
          </span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[var(--cs-muted)]">GitHub</span>
          <span className="font-medium text-[var(--cs-navy)]">
            {github || 'Not linked'}
          </span>
        </div>
      </div>
    </Modal>
  );
}
