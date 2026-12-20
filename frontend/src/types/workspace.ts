export type LanguageId =
  | 'c'
  | 'cpp'
  | 'python'
  | 'html'
  | 'css'
  | 'javascript'
  | 'java';

export interface LanguageDefinition {
  id: LanguageId;
  monacoLanguage: LanguageId;
  name: string;
  shortLabel: string;
  extension: string;
  defaultFileName: string;
  compilers: ReadonlyArray<string>;
  defaultCompiler: string;
  starterCode: string;
}

export interface WorkspaceFile {
  id: string;
  name: string;
  languageId: LanguageId;
  content: string;
  savedContent: string;
  compilerVersion: string;
  createdAt: number;
  updatedAt: number;
}

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export type CompilerTab = 'output' | 'input' | 'errors';

export type BottomDockTab = 'terminal' | 'problems' | 'console';

export type MobileWorkspaceView = 'explorer' | 'editor' | 'compiler' | 'terminal' | 'ai';

export type ProblemSeverity = 'error' | 'warning' | 'info' | 'hint';

export type ProblemOrigin = 'monaco' | 'compiler';

export interface WorkspaceProblem {
  id: string;
  fileId: string;
  fileName: string;
  line: number;
  column: number;
  severity: ProblemSeverity;
  message: string;
  origin?: ProblemOrigin;
  sourceLabel?: string;
  code?: string;
}

export interface ConsoleLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
}

export interface CompilerRunResult {
  isMock: boolean;
  status: 'idle' | 'success' | 'error';
  stdout: string;
  stderr: string;
  durationMs: number;
  compilerVersion: string;
  problems: WorkspaceProblem[];
  previewHtml?: string;
}

export type EditorThemePreference =
  | 'auto'
  | 'codespacce-dark'
  | 'codespacce-light'
  | 'vs-dark'
  | 'vs';

export type EditorAutoIndent = 'none' | 'keep' | 'brackets' | 'advanced';

export interface EditorSettings {
  fontSize: number;
  tabSize: number;
  wordWrap: boolean;
  lineNumbers: boolean;
  minimap: boolean;
  autoIndent: EditorAutoIndent;
  bracketPairColorization: boolean;
  theme: EditorThemePreference;
  eol: 'LF' | 'CRLF';
}

export interface WorkspacePreferences {
  explorerWidth: number;
  compilerWidth: number;
  terminalHeight: number;
  isExplorerCollapsed: boolean;
  isCompilerCollapsed: boolean;
  isTerminalCollapsed: boolean;
  isEditorExpanded: boolean;
  isSplitView: boolean;
  isRailCollapsed: boolean;
  editorSettings: EditorSettings;
}

export type ActivitySectionId =
  | 'workspace'
  | 'dashboard'
  | 'projects'
  | 'files'
  | 'activity'
  | 'achievements'
  | 'settings'
  | 'help';

export interface WorkspaceNotification {
  id: string;
  title: string;
  description: string;
  time: string;
  read: boolean;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
  actionLabel?: string;
  timestamp: string;
}
