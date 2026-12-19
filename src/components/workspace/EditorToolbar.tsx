import {
  Braces,
  Columns2,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  PanelLeft,
  PanelRight,
  Play,
  Redo2,
  Search,
  Settings,
  Undo2,
} from 'lucide-react';
import type { WorkspaceFile } from '../../types/workspace';
import { getLanguageById } from '../../utils/languages';

interface EditorToolbarProps {
  activeFile: WorkspaceFile | null;
  isRunning: boolean;
  isEditorExpanded: boolean;
  isExplorerCollapsed: boolean;
  isCompilerCollapsed: boolean;
  isMinimapEnabled: boolean;
  isSplitView: boolean;
  onChangeCompilerVersion: (version: string) => void;
  onRun: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onFind: () => void;
  onFormat: () => void;
  onToggleMinimap: () => void;
  onToggleSplitView: () => void;
  onOpenEditorSettings: () => void;
  onToggleExpandEditor: () => void;
  onToggleExplorer: () => void;
  onToggleCompiler: () => void;
}

export default function EditorToolbar({
  activeFile,
  isRunning,
  isEditorExpanded,
  isExplorerCollapsed,
  isCompilerCollapsed,
  isMinimapEnabled,
  isSplitView,
  onChangeCompilerVersion,
  onRun,
  onUndo,
  onRedo,
  onFind,
  onFormat,
  onToggleMinimap,
  onToggleSplitView,
  onOpenEditorSettings,
  onToggleExpandEditor,
  onToggleExplorer,
  onToggleCompiler,
}: EditorToolbarProps) {
  const language = activeFile ? getLanguageById(activeFile.languageId) : null;

  return (
    <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--ide-border)] bg-[var(--ide-surface)] px-2.5">
      {/* Left: Compiler Mode Selector + Action Icons */}
      <div className="cs-ide-scroll flex min-w-0 items-center gap-1 overflow-x-auto">
        {language && activeFile ? (
          <select
            aria-label="Editor compiler version"
            value={activeFile.compilerVersion}
            onChange={(e) => onChangeCompilerVersion(e.target.value)}
            className="h-7 max-w-[180px] shrink-0 rounded border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2 text-xs font-medium text-[var(--ide-text)] focus:border-[var(--ide-accent-bright)] focus:outline-none"
          >
            {language.compilers.map((compiler) => (
              <option key={compiler} value={compiler}>
                {compiler}
              </option>
            ))}
          </select>
        ) : (
          <span className="shrink-0 px-2 text-xs text-[var(--ide-subtle)]">No file selected</span>
        )}

        <span className="mx-0.5 h-4 w-[1px] shrink-0 bg-[var(--ide-border)]" aria-hidden="true" />

        <button
          type="button"
          disabled={!activeFile || isRunning}
          onClick={onRun}
          title="Run code (Ctrl+Enter)"
          aria-label="Run code"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--ide-accent-bright)] transition-colors hover:bg-[var(--ide-accent-soft)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          disabled={!activeFile}
          onClick={onUndo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          disabled={!activeFile}
          onClick={onRedo}
          title="Redo (Ctrl+Shift+Z)"
          aria-label="Redo"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          disabled={!activeFile}
          onClick={onFind}
          title="Find (Ctrl+F)"
          aria-label="Find in editor"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          disabled={!activeFile}
          onClick={onFormat}
          title="Format Document"
          aria-label="Format document"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Braces className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleMinimap}
          title={isMinimapEnabled ? 'Hide minimap' : 'Show minimap'}
          aria-label={isMinimapEnabled ? 'Hide minimap' : 'Show minimap'}
          aria-pressed={isMinimapEnabled}
          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
            isMinimapEnabled
              ? 'bg-[var(--ide-accent-soft)] text-[var(--ide-accent-bright)]'
              : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
          }`}
        >
          <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onOpenEditorSettings}
          title="Editor Settings"
          aria-label="Editor settings"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
        >
          <Settings className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Right: Split, Panel & Fullscreen Expand Controls */}
      <div className="hidden items-center gap-1 lg:flex">
        <button
          type="button"
          disabled={!activeFile}
          onClick={onToggleSplitView}
          title={isSplitView ? 'Close split editor' : 'Split editor view'}
          aria-label={isSplitView ? 'Close split editor' : 'Split editor view'}
          aria-pressed={isSplitView}
          className={`inline-flex h-7 w-7 items-center justify-center rounded transition-colors disabled:opacity-45 ${
            isSplitView
              ? 'bg-[var(--ide-accent-soft)] text-[var(--ide-accent-bright)]'
              : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
          }`}
        >
          <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleExplorer}
          title={isExplorerCollapsed ? 'Show Languages panel' : 'Hide Languages panel'}
          aria-label={isExplorerCollapsed ? 'Show Languages panel' : 'Hide Languages panel'}
          aria-pressed={!isExplorerCollapsed}
          className={`inline-flex h-7 w-7 items-center justify-center rounded transition-colors ${
            !isExplorerCollapsed
              ? 'bg-[var(--ide-surface-hover)] text-[var(--ide-text)]'
              : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
          }`}
        >
          <PanelLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleCompiler}
          title={isCompilerCollapsed ? 'Show Compiler panel' : 'Hide Compiler panel'}
          aria-label={isCompilerCollapsed ? 'Show Compiler panel' : 'Hide Compiler panel'}
          aria-pressed={!isCompilerCollapsed}
          className={`inline-flex h-7 w-7 items-center justify-center rounded transition-colors ${
            !isCompilerCollapsed
              ? 'bg-[var(--ide-surface-hover)] text-[var(--ide-text)]'
              : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
          }`}
        >
          <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleExpandEditor}
          title={isEditorExpanded ? 'Restore side panels' : 'Fullscreen editor'}
          aria-label={isEditorExpanded ? 'Restore side panels' : 'Fullscreen editor'}
          aria-pressed={isEditorExpanded}
          className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
        >
          {isEditorExpanded ? (
            <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}
