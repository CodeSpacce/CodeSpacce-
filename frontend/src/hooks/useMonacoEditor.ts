import type { BeforeMount, OnMount } from '@monaco-editor/react';
import type * as monacoType from 'monaco-editor/editor/editor.api';
import { useCallback, useEffect, useRef } from 'react';
import {
  configureMonacoEnvironment,
  ensureMonacoLanguageFeatures,
  registerCodeSpacceMonaco,
} from '../utils/monacoSetup';
import { buildMonacoDebugDecorations } from '../utils/debugger';

configureMonacoEnvironment();

interface UseMonacoEditorOptions {
  readOnly?: boolean;
  fileId?: string;
  monacoLanguage?: string;
  enableBreakpoints?: boolean;
  breakpoints?: readonly number[];
  activeDebugLine?: number | null;
  onToggleBreakpoint?: (line: number) => void;
  onCursorChange: (line: number, column: number) => void;
  onSaveShortcut?: () => void;
  onRunShortcut?: () => void;
  onFormatShortcut?: () => void;
  onZoomInShortcut?: () => void;
  onZoomOutShortcut?: () => void;
  onResetZoomShortcut?: () => void;
  onCommandPaletteShortcut?: () => void;
  onReady?: () => void;
}

export function useMonacoEditor({
  readOnly = false,
  fileId,
  monacoLanguage,
  enableBreakpoints = false,
  breakpoints = [],
  activeDebugLine = null,
  onToggleBreakpoint,
  onCursorChange,
  onSaveShortcut,
  onRunShortcut,
  onFormatShortcut,
  onZoomInShortcut,
  onZoomOutShortcut,
  onResetZoomShortcut,
  onCommandPaletteShortcut,
  onReady,
}: UseMonacoEditorOptions) {
  const editorRef = useRef<monacoType.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monacoType | null>(null);
  const disposablesRef = useRef<monacoType.IDisposable[]>([]);
  const decorationsCollectionRef =
    useRef<monacoType.editor.IEditorDecorationsCollection | null>(null);

  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const enableBreakpointsRef = useRef(enableBreakpoints);
  enableBreakpointsRef.current = enableBreakpoints;
  const onToggleBreakpointRef = useRef(onToggleBreakpoint);
  onToggleBreakpointRef.current = onToggleBreakpoint;
  const onCursorChangeRef = useRef(onCursorChange);
  onCursorChangeRef.current = onCursorChange;
  const onSaveRef = useRef(onSaveShortcut);
  onSaveRef.current = onSaveShortcut;
  const onRunRef = useRef(onRunShortcut);
  onRunRef.current = onRunShortcut;
  const onFormatRef = useRef(onFormatShortcut);
  onFormatRef.current = onFormatShortcut;
  const onZoomInRef = useRef(onZoomInShortcut);
  onZoomInRef.current = onZoomInShortcut;
  const onZoomOutRef = useRef(onZoomOutShortcut);
  onZoomOutRef.current = onZoomOutShortcut;
  const onResetZoomRef = useRef(onResetZoomShortcut);
  onResetZoomRef.current = onResetZoomShortcut;
  const onPaletteRef = useRef(onCommandPaletteShortcut);
  onPaletteRef.current = onCommandPaletteShortcut;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  const syncDebugDecorations = useCallback(() => {
    const editor = editorRef.current;
    const monacoInstance = monacoRef.current;
    const collection = decorationsCollectionRef.current;
    if (!editor || !monacoInstance || !collection) return;

    if (!enableBreakpoints) {
      collection.clear();
      return;
    }

    const totalLines = editor.getModel()?.getLineCount();
    const specs = buildMonacoDebugDecorations(
      enableBreakpoints,
      breakpoints,
      activeDebugLine,
      totalLines
    );

    collection.set(
      specs.map((spec) => ({
        range: new monacoInstance.Range(spec.lineNumber, 1, spec.lineNumber, 1),
        options: {
          isWholeLine: spec.kind === 'active-line',
          glyphMarginClassName: spec.glyphMarginClassName,
          className: spec.className,
          glyphMarginHoverMessage: { value: spec.hoverMessage },
        },
      }))
    );
  }, [activeDebugLine, breakpoints, enableBreakpoints]);

  const disposeListeners = useCallback(() => {
    for (const d of disposablesRef.current) {
      d.dispose();
    }
    disposablesRef.current = [];
    decorationsCollectionRef.current?.clear();
    decorationsCollectionRef.current = null;
  }, []);

  useEffect(() => {
    if (!monacoLanguage) return;
    void ensureMonacoLanguageFeatures(monacoLanguage);
  }, [monacoLanguage]);

  useEffect(() => {
    return () => {
      disposeListeners();
      editorRef.current = null;
    };
  }, [disposeListeners]);

  const handleBeforeMount: BeforeMount = useCallback((monacoInstance) => {
    monacoRef.current = monacoInstance;
    registerCodeSpacceMonaco(monacoInstance);
  }, []);

  const handleMount: OnMount = useCallback(
    (editor, monacoInstance) => {
      disposeListeners();
      editorRef.current = editor;
      monacoRef.current = monacoInstance;
      decorationsCollectionRef.current =
        typeof editor.createDecorationsCollection === 'function'
          ? editor.createDecorationsCollection([])
          : null;

      const pos = editor.getPosition();
      if (pos) {
        onCursorChangeRef.current(pos.lineNumber, pos.column);
      }

      disposablesRef.current.push(
        editor.onDidChangeCursorPosition((event) => {
          onCursorChangeRef.current(event.position.lineNumber, event.position.column);
        })
      );

      if (typeof editor.onMouseDown === 'function') {
        disposablesRef.current.push(
          editor.onMouseDown((event) => {
            if (!enableBreakpointsRef.current || !onToggleBreakpointRef.current) return;
            const mouseTarget = monacoInstance?.editor?.MouseTargetType;
            if (!mouseTarget) return;
            const targetType = event.target.type;
            const lineNumber = event.target.position?.lineNumber;
            if (
              typeof lineNumber === 'number' &&
              (targetType === mouseTarget.GUTTER_GLYPH_MARGIN ||
                targetType === mouseTarget.GUTTER_LINE_NUMBERS)
            ) {
              onToggleBreakpointRef.current(lineNumber);
            }
          })
        );
      }

      // Intercept IDE shortcuts inside Monaco before Monaco's built-in keybindings consume them
      disposablesRef.current.push(
        editor.onKeyDown((event) => {
          const isMod = event.ctrlKey || event.metaKey;

          // Shift + Alt + F: Format Document
          if (!isMod && event.shiftKey && event.altKey && event.keyCode === monacoInstance.KeyCode.KeyF) {
            event.preventDefault();
            event.stopPropagation();
            onFormatRef.current?.();
            return;
          }

          if (!isMod || event.altKey) return;

          if (!event.shiftKey && event.keyCode === monacoInstance.KeyCode.KeyS) {
            event.preventDefault();
            event.stopPropagation();
            onSaveRef.current?.();
          } else if (
            !event.shiftKey &&
            (event.keyCode === monacoInstance.KeyCode.Enter ||
              event.keyCode === monacoInstance.KeyCode.NumpadEnter)
          ) {
            event.preventDefault();
            event.stopPropagation();
            onRunRef.current?.();
          } else if (
            event.keyCode === monacoInstance.KeyCode.Equal ||
            event.keyCode === monacoInstance.KeyCode.NumpadAdd
          ) {
            event.preventDefault();
            event.stopPropagation();
            onZoomInRef.current?.();
          } else if (
            event.keyCode === monacoInstance.KeyCode.Minus ||
            event.keyCode === monacoInstance.KeyCode.NumpadSubtract
          ) {
            event.preventDefault();
            event.stopPropagation();
            onZoomOutRef.current?.();
          } else if (
            !event.shiftKey &&
            (event.keyCode === monacoInstance.KeyCode.Digit0 ||
              event.keyCode === monacoInstance.KeyCode.Numpad0)
          ) {
            event.preventDefault();
            event.stopPropagation();
            onResetZoomRef.current?.();
          } else if (event.shiftKey && event.keyCode === monacoInstance.KeyCode.KeyP) {
            event.preventDefault();
            event.stopPropagation();
            onPaletteRef.current?.();
          }
        })
      );

      onReadyRef.current?.();
      syncDebugDecorations();
    },
    [disposeListeners, syncDebugDecorations]
  );

  useEffect(() => {
    syncDebugDecorations();
  }, [fileId, syncDebugDecorations]);

  const undo = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || readOnlyRef.current) return;
    editor.trigger('toolbar', 'undo', null);
    editor.focus();
  }, []);

  const redo = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || readOnlyRef.current) return;
    editor.trigger('toolbar', 'redo', null);
    editor.focus();
  }, []);

  const triggerFind = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    void editor.getAction('actions.find')?.run();
  }, []);

  const triggerReplace = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    if (readOnlyRef.current) {
      void editor.getAction('actions.find')?.run();
      return;
    }
    void editor.getAction('editor.action.startFindReplaceAction')?.run();
  }, []);

  const triggerSuggest = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || readOnlyRef.current) return;
    editor.focus();
    editor.trigger('toolbar', 'editor.action.triggerSuggest', null);
  }, []);

  const formatDocument = useCallback(async (): Promise<boolean> => {
    const editor = editorRef.current;
    if (!editor || readOnlyRef.current) return false;
    const action = editor.getAction('editor.action.formatDocument');
    if (action && action.isSupported()) {
      await action.run();
      return true;
    }
    return false;
  }, []);

  const applyFormattedContent = useCallback((nextContent: string): boolean => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model || readOnlyRef.current) return false;

    const currentValue = model.getValue();
    if (currentValue === nextContent) return true;

    const position = editor.getPosition();
    editor.pushUndoStop();
    const applied = editor.executeEdits('codespacce-format', [
      {
        range: model.getFullModelRange(),
        text: nextContent,
        forceMoveMarkers: true,
      },
    ]);
    editor.pushUndoStop();

    if (applied && position) {
      const safeLine = Math.min(position.lineNumber, model.getLineCount());
      const safeCol = Math.min(position.column, model.getLineMaxColumn(safeLine));
      editor.setPosition({ lineNumber: safeLine, column: safeCol });
    }
    editor.focus();
    return applied;
  }, []);

  const focus = useCallback(() => {
    editorRef.current?.focus();
  }, []);

  const revealPosition = useCallback((line: number, column: number) => {
    const editor = editorRef.current;
    if (!editor) return;
    const model = editor.getModel();
    const safeLine = model
      ? Math.min(Math.max(1, line), model.getLineCount())
      : Math.max(1, line);
    const safeColumn = model
      ? Math.min(Math.max(1, column), model.getLineMaxColumn(safeLine))
      : Math.max(1, column);
    const target = { lineNumber: safeLine, column: safeColumn };
    editor.setPosition(target);
    editor.revealPositionInCenter(target);
    editor.focus();
    onCursorChangeRef.current(safeLine, safeColumn);
  }, []);

  const getSelectedText = useCallback((): string => {
    const editor = editorRef.current;
    if (!editor) return '';
    const selection = editor.getSelection();
    const model = editor.getModel();
    if (!selection || !model || selection.isEmpty()) return '';
    return model.getValueInRange(selection);
  }, []);

  return {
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
  };
}
