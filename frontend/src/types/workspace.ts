export type LanguageId =
  | 'c'
  | 'cpp'
  | 'python'
  | 'html'
  | 'css'
  | 'javascript'
  | 'java'
  | 'php'
  | 'ruby'
  | 'go';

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

export interface WorkspaceFolder {
  id: string;
  name: string;
  parentFolderId: string | null;
  path: string;
  createdAt: number;
  updatedAt: number;
}

export interface BackendFolder {
  id: number;
  name: string;
  project_id: number;
  parent_folder_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface BackendFileSummary {
  id: number;
  name: string;
  file_path: string;
  language: string;
  project_id: number;
  folder_id: number | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface BackendFile extends BackendFileSummary {
  content: string | null;
}

export interface FolderCreateInput {
  name: string;
  parent_folder_id?: number | null;
}

export interface FolderUpdateInput {
  name?: string;
  parent_folder_id?: number | null;
}

export interface FileCreateInput {
  name: string;
  language: string;
  content?: string | null;
  folder_id?: number | null;
  file_path?: string;
}

export interface FileUpdateInput {
  name?: string;
  language?: string;
  content?: string | null;
  expected_version: number;
}

export interface FileMoveInput {
  folder_id: number | null;
}

export interface WorkspaceFile {
  id: string;
  name: string;
  filePath?: string;
  folderId?: string | number | null;
  languageId: LanguageId;
  content: string;
  savedContent: string;
  compilerVersion: string;
  version?: number;
  contentLoaded?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface FileVersionConflictInfo {
  fileId: string;
  fileName: string;
  message: string;
  expectedVersion: number | null;
  currentVersion: number | null;
  currentUpdatedAt: string | null;
}

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export type CloudSyncMode = 'cloud' | 'local';

export type CloudSyncState =
  | 'cloud-synced'
  | 'cloud-syncing'
  | 'cloud-unsaved'
  | 'cloud-local-buffer'
  | 'cloud-offline'
  | 'cloud-error'
  | 'local-only'
  | 'local-unsaved'
  | 'local-saving'
  | 'local-error';

export interface CloudSyncInfo {
  mode: CloudSyncMode;
  state: CloudSyncState;
  headerLabel: string;
  statusBarLabel: string;
  storageLabel: string;
  tooltip: string;
  lastSyncedAt: number | null;
  canRetry: boolean;
  pendingFileCount: number;
  localOnlyFileCount: number;
  errorMessage: string | null;
}

export type CompilerTab = 'output' | 'input' | 'errors' | 'debug';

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

export type CompilerExecutionStatus =
  | 'idle'
  | 'accepted'
  | 'cancelled'
  | 'compilation_error'
  | 'runtime_error'
  | 'time_limit_exceeded'
  | 'docker_unavailable'
  | 'service_unavailable'
  | 'validation_error'
  | 'timeout'
  | 'invalid_response'
  | 'internal_error';

export type CompilerExecutionSource =
  | 'compiler-api'
  | 'browser-runtime'
  | 'mock-adapter'
  | 'error';

export interface CompilerRunResult {
  isMock: boolean;
  executionSource: CompilerExecutionSource;
  status: 'idle' | 'success' | 'error';
  executionStatus: CompilerExecutionStatus;
  stdout: string;
  stderr: string;
  compileOutput?: string;
  durationMs: number | null;
  memoryKb?: number | null;
  peakMemoryKb?: number | null;
  compilerVersion: string;
  problems: WorkspaceProblem[];
  previewHtml?: string;
}

export type DebugExecutionStatus =
  | 'idle'
  | 'accepted'
  | 'runtime_error'
  | 'time_limit_exceeded'
  | 'docker_unavailable'
  | 'service_unavailable'
  | 'endpoint_unavailable'
  | 'unauthorized'
  | 'validation_error'
  | 'unsupported_language'
  | 'timeout'
  | 'invalid_response'
  | 'internal_error';

export interface DebugTraceEvent {
  step: number;
  event: 'breakpoint' | 'line' | 'exception' | string;
  line: number;
  function: string;
  locals: Record<string, string>;
}

export interface DebugSessionResult {
  executionSource: 'compiler-debug-api' | 'error';
  status: 'success' | 'error';
  executionStatus: DebugExecutionStatus;
  stdout: string;
  stderr: string;
  events: DebugTraceEvent[];
  durationMs: number | null;
  compilerVersion: string;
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
