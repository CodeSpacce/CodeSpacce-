import type { BeforeMount, OnMount } from '@monaco-editor/react';
import type * as monacoType from 'monaco-editor/editor/editor.api';
import { useCallback, useEffect, useRef } from 'react';
import {
  configureMonacoEnvironment,
  registerCodeSpacceMonaco,
} from '../utils/monacoSetup';

configureMonacoEnvironment();

interface UseMonacoEditorOptions {
  onCursorChange: (line: number, column: number) => void;
  onSaveShortcut?: () => void;
  onRunShortcut?: () => void;
  onCommandPaletteShortcut?: () => void;
  onReady?: () => void;
}

export function useMonacoEditor({
  onCursorChange,
  onSaveShortcut,
  onRunShortcut,
  onCommandPaletteShortcut,
  onReady,
}: UseMonacoEditorOptions) {
  const editorRef = useRef<monacoType.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof monacoType | null>(null);
  const disposablesRef = useRef<monacoType.IDisposable[]>([]);

  const onCursorChangeRef = useRef(onCursorChange);
  onCursorChangeRef.current = onCursorChange;
  const onSaveRef = useRef(onSaveShortcut);
  onSaveRef.current = onSaveShortcut;
  const onRunRef = useRef(onRunShortcut);
  onRunRef.current = onRunShortcut;
  const onPaletteRef = useRef(onCommandPaletteShortcut);
  onPaletteRef.current = onCommandPaletteShortcut;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  const disposeListeners = useCallback(() => {
    for (const d of disposablesRef.current) {
      d.dispose();
    }
    disposablesRef.current = [];
  }, []);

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

      const pos = editor.getPosition();
      if (pos) {
        onCursorChangeRef.current(pos.lineNumber, pos.column);
      }

      disposablesRef.current.push(
        editor.onDidChangeCursorPosition((event) => {
          onCursorChangeRef.current(event.position.lineNumber, event.position.column);
        })
      );

      // Intercept IDE shortcuts inside Monaco before Monaco's built-in keybindings consume them
      disposablesRef.current.push(
        editor.onKeyDown((event) => {
          const isMod = event.ctrlKey || event.metaKey;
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
          } else if (event.shiftKey && event.keyCode === monacoInstance.KeyCode.KeyP) {
            event.preventDefault();
            event.stopPropagation();
            onPaletteRef.current?.();
          }
        })
      );

      onReadyRef.current?.();
    },
    [disposeListeners]
  );

  const undo = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.trigger('toolbar', 'undo', null);
    editor.focus();
  }, []);

  const redo = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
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
    void editor.getAction('editor.action.startFindReplaceAction')?.run();
  }, []);

  const triggerSuggest = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    editor.trigger('toolbar', 'editor.action.triggerSuggest', null);
  }, []);

  const formatDocument = useCallback(async (): Promise<boolean> => {
    const editor = editorRef.current;
    if (!editor) return false;
    const action = editor.getAction('editor.action.formatDocument');
    if (action && action.isSupported()) {
      await action.run();
      return true;
    }
    return false;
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
    focus,
    revealPosition,
    getSelectedText,
  };
}
