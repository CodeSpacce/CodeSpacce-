import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/editor/editor.api';

// Core standalone Monaco editor widget & interactive features (excluding diffEditor, gpu, and lsp-client)
import '@monaco-codicon/codicon.css';
import '@monaco-codicon/codicon-modifiers.css';
import 'monaco-editor/editor/browser/widget/codeEditor/codeEditorWidget';
import 'monaco-editor/editor/browser/coreCommands';
import 'monaco-editor/editor/common/standaloneStrings';
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching';
import 'monaco-editor/editor/contrib/caretOperations/browser/caretOperations';
import 'monaco-editor/editor/contrib/caretOperations/browser/transpose';
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard';
import 'monaco-editor/editor/contrib/codeAction/browser/codeActionContributions';
// Pre-register CodeLens singleton (ICodeLensCache) before StandaloneServices initializes
import 'monaco-editor/editor/contrib/codelens/browser/codelensController';
import 'monaco-editor/editor/contrib/colorPicker/browser/colorPickerContribution';
import 'monaco-editor/editor/contrib/comment/browser/comment';
import 'monaco-editor/editor/contrib/contextmenu/browser/contextmenu';
import 'monaco-editor/editor/contrib/cursorUndo/browser/cursorUndo';
import 'monaco-editor/editor/contrib/dnd/browser/dnd';
import 'monaco-editor/editor/contrib/documentSymbols/browser/documentSymbols';
import 'monaco-editor/editor/contrib/dropOrPasteInto/browser/copyPasteContribution';
import 'monaco-editor/editor/contrib/dropOrPasteInto/browser/dropIntoEditorContribution';
import 'monaco-editor/features/find/register';
import 'monaco-editor/editor/contrib/find/browser/findController';
import 'monaco-editor/editor/contrib/folding/browser/folding';
import 'monaco-editor/editor/contrib/fontZoom/browser/fontZoom';
import 'monaco-editor/editor/contrib/format/browser/formatActions';
import 'monaco-editor/editor/contrib/gotoError/browser/gotoError';
import 'monaco-editor/editor/contrib/gotoError/browser/markerSelectionStatus';
import 'monaco-editor/editor/contrib/gotoSymbol/browser/goToCommands';
import 'monaco-editor/editor/contrib/gotoSymbol/browser/link/goToDefinitionAtPosition';
import 'monaco-editor/editor/contrib/hover/browser/hoverContribution';
import 'monaco-editor/editor/contrib/indentation/browser/indentation';
import 'monaco-editor/editor/contrib/inlayHints/browser/inlayHintsContribution';
import 'monaco-editor/editor/contrib/inPlaceReplace/browser/inPlaceReplace';
import 'monaco-editor/editor/contrib/lineSelection/browser/lineSelection';
import 'monaco-editor/editor/contrib/linesOperations/browser/linesOperations';
import 'monaco-editor/editor/contrib/linkedEditing/browser/linkedEditing';
import 'monaco-editor/editor/contrib/links/browser/links';
import 'monaco-editor/editor/contrib/longLinesHelper/browser/longLinesHelper';
import 'monaco-editor/editor/contrib/multicursor/browser/multicursor';
import 'monaco-editor/editor/contrib/parameterHints/browser/parameterHints';
import 'monaco-editor/editor/contrib/readOnlyMessage/browser/contribution';
import 'monaco-editor/editor/contrib/rename/browser/rename';
import 'monaco-editor/editor/contrib/smartSelect/browser/smartSelect';
import 'monaco-editor/editor/contrib/snippet/browser/snippetController2';
import 'monaco-editor/editor/contrib/suggest/browser/suggestController';
import 'monaco-editor/editor/contrib/suggest/browser/suggestInlineCompletions';
import 'monaco-editor/editor/contrib/toggleTabFocusMode/browser/toggleTabFocusMode';
import 'monaco-editor/editor/contrib/tokenization/browser/tokenization';
import 'monaco-editor/editor/contrib/wordHighlighter/browser/wordHighlighter';
import 'monaco-editor/editor/contrib/wordOperations/browser/wordOperations';
import 'monaco-editor/editor/contrib/wordPartOperations/browser/wordPartOperations';
import 'monaco-editor/editor/standalone/browser/quickAccess/standaloneCommandsQuickAccess';
import 'monaco-editor/editor/standalone/browser/quickAccess/standaloneGotoLineQuickAccess';

// Languages supported by CodeSpacce (cpp/register provides both 'c' and 'cpp')
import 'monaco-editor/languages/definitions/cpp/register';
import 'monaco-editor/languages/definitions/python/register';
import 'monaco-editor/languages/definitions/html/register';
import 'monaco-editor/languages/definitions/css/register';
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/definitions/java/register';
import 'monaco-editor/languages/definitions/php/register';
import 'monaco-editor/languages/definitions/ruby/register';
import 'monaco-editor/languages/definitions/go/register';

// Language services & worker registrations for CSS, HTML, and JavaScript
import 'monaco-editor/languages/features/css/register';
import 'monaco-editor/languages/features/html/register';
import {
  javascriptDefaults,
  ScriptTarget,
} from 'monaco-editor/languages/features/typescript/register';

import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import type { EditorThemePreference } from '../types/workspace';
import {
  CLIENT_STRUCTURAL_FORMAT_LANGUAGES,
  formatWithLocalFormatter,
} from './codeFormatter';
import {
  buildStaticCompletions,
  type CustomCompletionLanguageId,
  extractDocumentSymbols,
} from './editorCompletions';

let monacoConfigured = false;
let completionProvidersRegistered = false;
function configureJavaScriptSemantics(): void {
  javascriptDefaults.setEagerModelSync(true);

  javascriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: false,
    noSyntaxValidation: false,
    noSuggestionDiagnostics: true,
    onlyVisible: false,
  });

  javascriptDefaults.setCompilerOptions({
    target: ScriptTarget.ESNext,
    allowNonTsExtensions: true,
    allowJs: true,
    checkJs: true,
    strict: false,
    noImplicitAny: false,
    strictNullChecks: false,
    allowUnreachableCode: true,
    allowUnusedLabels: true,
  });
}

export function configureMonacoEnvironment(): void {
  if (monacoConfigured || typeof window === 'undefined') return;
  monacoConfigured = true;

  (self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
    getWorker(_moduleId: string, label: string) {
      if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
      if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
      if (label === 'typescript' || label === 'javascript') return new tsWorker();
      return new editorWorker();
    },
  };

  configureJavaScriptSemantics();
  loader.config({ monaco: monaco as unknown as Parameters<typeof loader.config>[0]['monaco'] });
}

export function registerCodeSpacceMonaco(monacoInstance: typeof monaco): void {
  monacoInstance.editor.defineTheme('codespacce-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '7A8A9E', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'C678DD' },
      { token: 'string', foreground: '98C379' },
      { token: 'number', foreground: 'D19A66' },
      { token: 'type', foreground: 'E5C07B' },
      { token: 'identifier', foreground: 'E6EDF3' },
      { token: 'delimiter', foreground: 'ABB2BF' },
      { token: 'operator', foreground: '56B6C2' },
    ],
    colors: {
      'editor.background': '#0C121A',
      'editor.foreground': '#E6EDF3',
      'editor.lineHighlightBackground': '#141E29',
      'editor.selectionBackground': '#19A97F3A',
      'editor.inactiveSelectionBackground': '#19A97F22',
      'editorCursor.foreground': '#19A97F',
      'editorLineNumber.foreground': '#6D7B8C',
      'editorLineNumber.activeForeground': '#19A97F',
      'editorGutter.background': '#0C121A',
      'editorIndentGuide.background1': '#FFFFFF14',
      'editorIndentGuide.activeBackground1': '#19A97F55',
      'editorBracketMatch.background': '#19A97F25',
      'editorBracketMatch.border': '#19A97F',
      'editorWidget.background': '#141B24',
      'editorWidget.border': '#FFFFFF1E',
    },
  });

  monacoInstance.editor.defineTheme('codespacce-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '64748B', fontStyle: 'italic' },
      { token: 'keyword', foreground: '7C3AED' },
      { token: 'string', foreground: '15803D' },
      { token: 'number', foreground: 'B45309' },
      { token: 'type', foreground: 'B45309' },
      { token: 'identifier', foreground: '1C2228' },
      { token: 'operator', foreground: '0F766E' },
    ],
    colors: {
      'editor.background': '#FFFFFF',
      'editor.foreground': '#1C2228',
      'editor.lineHighlightBackground': '#F1F7F5',
      'editor.selectionBackground': '#1A7B6B2B',
      'editor.inactiveSelectionBackground': '#1A7B6B18',
      'editorCursor.foreground': '#1A7B6B',
      'editorLineNumber.foreground': '#788492',
      'editorLineNumber.activeForeground': '#1A7B6B',
      'editorGutter.background': '#FFFFFF',
      'editorBracketMatch.background': '#1A7B6B20',
      'editorBracketMatch.border': '#1A7B6B',
    },
  });

  if (!completionProvidersRegistered) {
    completionProvidersRegistered = true;
    const staticCompletions = buildStaticCompletions(monacoInstance);

    (Object.keys(staticCompletions) as Array<CustomCompletionLanguageId>).forEach((langId) => {
      monacoInstance.languages.registerCompletionItemProvider(langId, {
        triggerCharacters: ['.', ':', '#'],
        provideCompletionItems(model, position) {
          const word = model.getWordUntilPosition(position);
          const range = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endColumn: word.endColumn,
          };

          const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
          const isMemberContext = /(?:\.|->|::)\s*[A-Za-z_0-9]*$/.test(linePrefix);

          const seenLabels = new Set<string>();
          const suggestions: monaco.languages.CompletionItem[] = [];

          for (const item of staticCompletions[langId]) {
            if (item.memberOnly && !isMemberContext) continue;
            if (seenLabels.has(item.label)) continue;
            seenLabels.add(item.label);
            suggestions.push({
              label: item.label,
              kind: item.kind,
              insertText: item.insertText,
              insertTextRules: item.isSnippet
                ? monacoInstance.languages.CompletionItemInsertTextRule.InsertAsSnippet
                : undefined,
              detail: item.detail,
              documentation: item.documentation,
              range,
            });
          }

          if (!isMemberContext) {
            const symbols = extractDocumentSymbols(model.getValue(), langId);
            for (const sym of symbols) {
              if (seenLabels.has(sym.name)) continue;
              seenLabels.add(sym.name);
              suggestions.push({
                label: sym.name,
                kind:
                  sym.kind === 'function'
                    ? monacoInstance.languages.CompletionItemKind.Function
                    : sym.kind === 'type'
                      ? monacoInstance.languages.CompletionItemKind.Struct
                      : monacoInstance.languages.CompletionItemKind.Variable,
                insertText: sym.name,
                detail: `Local ${sym.kind} (current file)`,
                range,
              });
            }
          }

          return { suggestions };
        },
      });
    });

    CLIENT_STRUCTURAL_FORMAT_LANGUAGES.forEach((langId) => {
      monacoInstance.languages.registerDocumentFormattingEditProvider(langId, {
        provideDocumentFormattingEdits(model, formattingOptions) {
          const outcome = formatWithLocalFormatter(
            model.getValue(),
            langId,
            formattingOptions.tabSize
          );
          if (outcome.status !== 'formatted' || !outcome.changed) {
            return [];
          }
          return [
            {
              range: model.getFullModelRange(),
              text: outcome.content,
            },
          ];
        },
      });
    });
  }
}

export function resolveMonacoTheme(
  preference: EditorThemePreference,
  isAppDark: boolean
): string {
  if (preference === 'auto') {
    return isAppDark ? 'codespacce-dark' : 'codespacce-light';
  }
  return preference;
}

export { monaco as monacoApi };

export function disposeMonacoModel(fileId: string): void {
  if (typeof window === 'undefined') return;
  const targets = [
    monaco.Uri.parse(`inmemory://codespacce/${fileId}`),
    monaco.Uri.parse(`inmemory://codespacce/split-${fileId}`),
  ];
  for (const uri of targets) {
    const model = monaco.editor.getModel(uri);
    if (model && !model.isDisposed()) {
      model.dispose();
    }
  }
}
