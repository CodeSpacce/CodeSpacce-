import Editor from '@monaco-editor/react';
import { forwardRef, useImperativeHandle, useMemo } from 'react';
import { useMonacoEditor } from '../../hooks/useMonacoEditor';
import { useTheme } from '../../hooks/useTheme';
import type { EditorSettings, LanguageId } from '../../types/workspace';
import { getLanguageById } from '../../utils/languages';
import { resolveMonacoTheme } from '../../utils/monacoSetup';
import { Spinner } from '../ui';

export interface MonacoCodeEditorHandle {
  undo: () => void;
  redo: () => void;
  focus: () => void;
  revealPosition: (line: number, column: number) => void;
  triggerFind: () => void;
  triggerReplace: () => void;
  triggerSuggest: () => void;
  formatDocument: () => Promise<boolean>;
  applyFormattedContent: (nextContent: string) => boolean;
  getSelectedText: () => string;
}

interface MonacoCodeEditorProps {
  fileId: string;
  value: string;
  languageId: LanguageId;
  settings: EditorSettings;
  readOnly?: boolean;
  editorLabel?: string;
  enableBreakpoints?: boolean;
  breakpoints?: readonly number[];
  activeDebugLine?: number | null;
  onToggleBreakpoint?: (line: number) => void;
  onChange?: (nextValue: string) => void;
  onCursorChange: (line: number, column: number) => void;
  onSaveShortcut?: () => void;
  onRunShortcut?: () => void;
  onFormatShortcut?: () => void;
  onZoomInShortcut?: () => void;
  onZoomOutShortcut?: () => void;
  onResetZoomShortcut?: () => void;
  onCommandPaletteShortcut?: () => void;
  onEditorReady?: () => void;
}

const MonacoCodeEditor = forwardRef<MonacoCodeEditorHandle, MonacoCodeEditorProps>(
  function MonacoCodeEditor(
    {
      fileId,
      value,
      languageId,
      settings,
      readOnly = false,
      editorLabel,
      enableBreakpoints = false,
      breakpoints = [],
      activeDebugLine = null,
      onToggleBreakpoint,
      onChange,
      onCursorChange,
      onSaveShortcut,
      onRunShortcut,
      onFormatShortcut,
      onZoomInShortcut,
      onZoomOutShortcut,
      onResetZoomShortcut,
      onCommandPaletteShortcut,
      onEditorReady,
    },
    ref
  ) {
    const { isDark } = useTheme();
    const monacoLanguage = getLanguageById(languageId).monacoLanguage;
    const monacoTheme = resolveMonacoTheme(settings.theme, isDark);

    const {
      handleBeforeMount,
      handleMount,
      undo,
      redo,
      triggerFind,
      triggerReplace,
      triggerSuggest,
      formatDocument,
      applyFormattedContent,
      focus,
      revealPosition,
      getSelectedText,
    } = useMonacoEditor({
      readOnly,
      fileId,
      monacoLanguage,
      enableBreakpoints,
      breakpoints,
      activeDebugLine,
      onToggleBreakpoint,
      onCursorChange,
      onSaveShortcut,
      onRunShortcut,
      onFormatShortcut,
      onZoomInShortcut,
      onZoomOutShortcut,
      onResetZoomShortcut,
      onCommandPaletteShortcut,
      onReady: onEditorReady,
    });

    useImperativeHandle(
      ref,
      () => ({
        undo,
        redo,
        focus,
        revealPosition,
        triggerFind,
        triggerReplace,
        triggerSuggest,
        formatDocument,
        applyFormattedContent,
        getSelectedText,
      }),
      [
        undo,
        redo,
        focus,
        revealPosition,
        triggerFind,
        triggerReplace,
        triggerSuggest,
        formatDocument,
        applyFormattedContent,
        getSelectedText,
      ]
    );

    const options = useMemo(
      () => ({
        readOnly,
        fontSize: settings.fontSize,
        fontFamily: 'var(--font-mono)',
        tabSize: settings.tabSize,
        insertSpaces: true,
        wordWrap: (settings.wordWrap ? 'on' : 'off') as 'on' | 'off',
        lineNumbers: (settings.lineNumbers ? 'on' : 'off') as 'on' | 'off',
        minimap: { enabled: settings.minimap },
        autoIndent: settings.autoIndent,
        bracketPairColorization: { enabled: settings.bracketPairColorization },
        matchBrackets: 'always' as const,
        autoClosingBrackets: 'always' as const,
        autoClosingQuotes: 'always' as const,
        folding: true,
        glyphMargin: enableBreakpoints,
        codeLens: false,
        multiCursorModifier: 'alt' as const,
        automaticLayout: true,
        quickSuggestions: true,
        suggestOnTriggerCharacters: true,
        wordBasedSuggestions: 'matchingDocuments' as const,
        parameterHints: { enabled: true },
        hover: { enabled: 'on' as const },
        renderLineHighlight: 'all' as const,
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        cursorBlinking: 'smooth' as const,
        padding: { top: 10, bottom: 10 },
      }),
      [readOnly, settings, enableBreakpoints]
    );

    return (
      <div
        aria-label={editorLabel ?? (readOnly ? 'Read-only code editor' : 'Monaco code editor')}
        className="h-full w-full overflow-hidden bg-[var(--ide-editor-bg)] text-left"
      >
        <Editor
          height="100%"
          width="100%"
          path={readOnly ? `inmemory://codespacce/split-${fileId}` : `inmemory://codespacce/${fileId}`}
          language={monacoLanguage}
          value={value}
          theme={monacoTheme}
          options={options}
          keepCurrentModel
          beforeMount={handleBeforeMount}
          onMount={handleMount}
          onChange={(next) => {
            if (!readOnly && next !== undefined) {
              onChange?.(next);
            }
          }}
          loading={
            <div className="flex h-full w-full items-center justify-center bg-[var(--ide-editor-bg)]">
              <Spinner size="md" label="Loading Monaco Editor" />
            </div>
          }
        />
      </div>
    );
  }
);

export default MonacoCodeEditor;
