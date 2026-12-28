import {
  Code2,
  FolderOpen,
  Maximize2,
  PanelBottom,
  PanelLeftOpen,
  PanelRightOpen,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
  Sparkles,
  Terminal as TerminalIcon,
} from 'lucide-react';
import {
  type ChangeEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { isAbortApiError, isApiConfigured } from '../api/client';
import { Button, EmptyState, Spinner, useToast } from '../components/ui';
import ActivityRail from '../components/workspace/ActivityRail';
import AIAssistant, { AIAssistantTrigger } from '../components/workspace/AIAssistant';
import CommandPalette, { type CommandItem } from '../components/workspace/CommandPalette';
import CompilerPanel from '../components/workspace/CompilerPanel';
import EditorTabs from '../components/workspace/EditorTabs';
import EditorToolbar from '../components/workspace/EditorToolbar';
import LanguageExplorer from '../components/workspace/LanguageExplorer';
import MonacoCodeEditor, {
  type MonacoCodeEditorHandle,
} from '../components/workspace/MonacoCodeEditor';
import TerminalPanel, { type TerminalLine } from '../components/workspace/TerminalPanel';
import WorkspaceHeader from '../components/workspace/WorkspaceHeader';
import {
  ConfirmDiscardModal,
  DeleteFolderModal,
  EditorSettingsModal,
  MoveFileModal,
  NewFileModal,
  NewFolderModal,
  PlaceholderDestinationModal,
  ProfileModal,
  RenameFileModal,
  RenameFolderModal,
  SaveAsModal,
  ShortcutsModal,
} from '../components/workspace/WorkspaceModals';
import WorkspaceStatusBar from '../components/workspace/WorkspaceStatusBar';
import { useAuth } from '../contexts/AuthContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useMonacoDiagnostics } from '../hooks/useMonacoDiagnostics';
import { useTheme } from '../hooks/useTheme';
import { useWorkspaceFiles } from '../hooks/useWorkspaceFiles';
import { compilerService, mapCompilerClientError } from '../services/compilerService';
import { dashboardService } from '../services/dashboardService';
import '../styles/workspace.css';
import type { RegisterLocationState } from '../types/auth';
import type { DashboardProject } from '../types/dashboard';
import type {
  ActivitySectionId,
  BackendFolder,
  BottomDockTab,
  CompilerRunResult,
  CompilerTab,
  ConsoleLogEntry,
  MobileWorkspaceView,
  WorkspaceFile,
  WorkspaceNotification,
  WorkspacePreferences,
  WorkspaceProblem,
} from '../types/workspace';
import { getLanguageById } from '../utils/languages';
import {
  DEFAULT_EDITOR_FONT_SIZE,
  DEFAULT_WORKSPACE_PREFERENCES,
  clampEditorFontSize,
  loadWorkspacePreferences,
  saveWorkspacePreferences,
} from '../utils/workspace';
import { formatWithLocalFormatter } from '../utils/codeFormatter';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

type WorkspaceLocationState = RegisterLocationState & {
  project?: DashboardProject;
};

export default function Workspace() {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user, accessToken, isAuthInitializing } = useAuth();
  const routeState = location.state as WorkspaceLocationState | null;
  const projectIdParam = searchParams.get('project')?.trim() || undefined;
  const isRemoteProjectId = Boolean(
    isApiConfigured() && projectIdParam && /^\d+$/.test(projectIdParam)
  );

  const routeMatchedProject =
    routeState?.project && (!projectIdParam || routeState.project.id === projectIdParam)
      ? routeState.project
      : undefined;

  const [remoteProject, setRemoteProject] = useState<DashboardProject | undefined>(
    routeMatchedProject
  );
  const [isProjectLoading, setIsProjectLoading] = useState<boolean>(
    Boolean(isRemoteProjectId && !routeMatchedProject)
  );
  const [projectLoadError, setProjectLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (routeMatchedProject) {
      setRemoteProject(routeMatchedProject);
      setIsProjectLoading(false);
      setProjectLoadError(null);
      return;
    }
    if (!isRemoteProjectId || !projectIdParam) {
      setRemoteProject(undefined);
      setIsProjectLoading(false);
      setProjectLoadError(null);
      return;
    }
    if (isAuthInitializing) {
      setIsProjectLoading(true);
      return;
    }
    if (!accessToken || user?.id == null) {
      setRemoteProject(undefined);
      setIsProjectLoading(false);
      setProjectLoadError('Sign in to access this project workspace.');
      return;
    }

    let active = true;
    const controller = new AbortController();
    setIsProjectLoading(true);
    setProjectLoadError(null);

    dashboardService
      .getRemoteProjectById(projectIdParam, accessToken, user.id, controller.signal)
      .then((proj) => {
        if (!active || controller.signal.aborted) return;
        setRemoteProject(proj);
      })
      .catch((error) => {
        if (!active || controller.signal.aborted || isAbortApiError(error)) return;
        setRemoteProject(undefined);
        setProjectLoadError(
          error instanceof Error ? error.message : 'Unable to load project workspace.'
        );
      })
      .finally(() => {
        if (active) setIsProjectLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    routeMatchedProject,
    isRemoteProjectId,
    projectIdParam,
    isAuthInitializing,
    accessToken,
    user?.id,
  ]);

  const activeProject = useMemo(() => {
    if (isRemoteProjectId) {
      return remoteProject;
    }
    if (routeMatchedProject) {
      return routeMatchedProject;
    }
    if (projectIdParam) {
      return dashboardService.getProjectById(projectIdParam) ?? undefined;
    }
    return undefined;
  }, [isRemoteProjectId, remoteProject, routeMatchedProject, projectIdParam]);

  if (isRemoteProjectId && isProjectLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--ide-bg)]">
        <Spinner size="lg" label="Loading project workspace" />
      </div>
    );
  }

  if (isRemoteProjectId && projectLoadError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--ide-bg)] p-6">
        <EmptyState
          icon={<FolderOpen className="h-6 w-6" />}
          title="Unable to open project"
          description={projectLoadError}
          action={
            <Button variant="primary" size="sm" onClick={() => navigate('/dashboard')}>
              Back to Dashboard
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <WorkspaceInner
      key={activeProject?.id ?? projectIdParam ?? 'default'}
      activeProject={activeProject}
      routeState={routeState}
    />
  );
}

function WorkspaceInner({
  activeProject,
  routeState,
}: {
  activeProject?: DashboardProject;
  routeState: WorkspaceLocationState | null;
}) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const { toggleTheme } = useTheme();
  const { accessToken } = useAuth();
  const isDesktopLayout = useMediaQuery('(min-width: 1024px)');

  const sessionUser = routeState?.registration;

  const [preferences, setPreferences] = useState<WorkspacePreferences>(loadWorkspacePreferences);
  const [cursorPosition, setCursorPosition] = useState({ line: 1, column: 1 });

  // Compiler state
  const [compilerTab, setCompilerTab] = useState<CompilerTab>('output');
  const [stdin, setStdin] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [compilerResult, setCompilerResult] = useState<CompilerRunResult | null>(null);

  // Bottom dock state
  const [bottomDockTab, setBottomDockTab] = useState<BottomDockTab>('terminal');
  const [consoleLogs, setConsoleLogs] = useState<ConsoleLogEntry[]>([
    {
      id: 'log-init',
      timestamp: nowTimeLabel(),
      level: 'info',
      source: 'ide',
      message: 'CodeSpacce Monaco Workspace initialized (local mock compiler adapter active).',
    },
  ]);
  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>([
    {
      id: 'term-welcome',
      kind: 'output',
      text: "CodeSpacce Terminal — type 'help' for available workspace commands.",
    },
  ]);

  const appendConsoleLog = useCallback(
    (level: ConsoleLogEntry['level'], source: string, message: string) => {
      setConsoleLogs((prev) => [
        ...prev,
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: nowTimeLabel(),
          level,
          source,
          message,
        },
      ]);
    },
    []
  );

  const notifyMessage = useCallback(
    (variant: 'info' | 'success' | 'warning' | 'error', message: string) => {
      notify({ variant, message });
    },
    [notify]
  );

  const {
    files,
    folders,
    openTabs,
    activeFile,
    activeFileId,
    selectedLanguageId,
    saveStatus,
    isWorkspaceLoading,
    workspaceLoadError,
    retryWorkspaceLoad,
    isBackendProjectMode,
    canReopenClosedTab,
    pendingDiscard,
    openFile,
    selectLanguage,
    createFile,
    renameFile,
    moveFile,
    createFolder,
    renameFolder,
    deleteFolder,
    updateFileContent,
    updateFileCompiler,
    saveFile,
    saveAllFiles,
    saveAsFile,
    requestCloseTab,
    requestDeleteFile,
    resolvePendingDiscard,
    reopenClosedTab,
    openLocalFile,
    downloadActiveFile,
  } = useWorkspaceFiles({
    projectId: activeProject?.id,
    projectName: activeProject?.name,
    initialLanguageId: activeProject?.languageId,
    onLog: appendConsoleLog,
    onNotify: notifyMessage,
  });

  // Drawers, modals, & responsive views
  const [mobileView, setMobileView] = useState<MobileWorkspaceView>('editor');
  const [isAiOpen, setIsAiOpen] = useState(false);

  // Folder tree state
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<number>>(() => new Set());
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [newFileFolderId, setNewFileFolderId] = useState<number | null>(null);
  const [newFolderParentId, setNewFolderParentId] = useState<number | null | undefined>(undefined);
  const [renameTargetFolder, setRenameTargetFolder] = useState<BackendFolder | null>(null);
  const [deleteTargetFolder, setDeleteTargetFolder] = useState<BackendFolder | null>(null);
  const [moveTargetFile, setMoveTargetFile] = useState<WorkspaceFile | null>(null);

  const toggleFolderExpanded = useCallback((folderId: number) => {
    setExpandedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  }, []);

  const expandFolder = useCallback((folderId: number | null) => {
    if (folderId === null) return;
    setExpandedFolderIds((prev) => {
      if (prev.has(folderId)) return prev;
      const next = new Set(prev);
      next.add(folderId);
      return next;
    });
  }, []);

  useEffect(() => {
    if (selectedFolderId !== null && !folders.some((f) => f.id === selectedFolderId)) {
      setSelectedFolderId(null);
    }
  }, [folders, selectedFolderId]);

  const deleteFolderStats = useMemo(() => {
    if (!deleteTargetFolder) {
      return { descendantFolderCount: 0, affectedFileCount: 0, hasUnsavedFiles: false };
    }
    const allIds = new Set<number>([deleteTargetFolder.id]);
    const queue: number[] = [deleteTargetFolder.id];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const f of folders) {
        if (f.parent_folder_id === curr && !allIds.has(f.id)) {
          allIds.add(f.id);
          queue.push(f.id);
        }
      }
    }
    const affectedFiles = files.filter(
      (f) => f.folderId != null && allIds.has(f.folderId)
    );
    return {
      descendantFolderCount: Math.max(0, allIds.size - 1),
      affectedFileCount: affectedFiles.length,
      hasUnsavedFiles: affectedFiles.some((f) => f.content !== f.savedContent),
    };
  }, [deleteTargetFolder, folders, files]);

  const {
    monacoProblems,
    compilerProblems,
    syncCompilerProblems,
    clearCompilerProblems,
  } = useMonacoDiagnostics(files, activeFileId);

  const pendingProblemNavRef = useRef<{ fileId: string; line: number; column: number } | null>(
    null
  );

  const flushPendingNavigation = useCallback(() => {
    const pending = pendingProblemNavRef.current;
    if (!pending || !activeFile || pending.fileId !== activeFile.id || !editorRef.current) {
      return;
    }
    pendingProblemNavRef.current = null;
    editorRef.current.revealPosition(pending.line, pending.column);
  }, [activeFile]);

  useEffect(() => {
    if (!pendingProblemNavRef.current) return;
    if (activeFile?.id !== pendingProblemNavRef.current.fileId) return;
    if (!isDesktopLayout && mobileView !== 'editor') return;

    const frameId = window.requestAnimationFrame(() => {
      flushPendingNavigation();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [activeFile?.id, isDesktopLayout, mobileView, flushPendingNavigation]);

  const handleSelectProblem = useCallback(
    (problem: WorkspaceProblem) => {
      pendingProblemNavRef.current = {
        fileId: problem.fileId,
        line: problem.line,
        column: problem.column,
      };
      if (activeFile?.id !== problem.fileId) {
        openFile(problem.fileId);
      }
      if (!isDesktopLayout && mobileView !== 'editor') {
        setMobileView('editor');
      } else if (activeFile?.id === problem.fileId) {
        flushPendingNavigation();
      }
    },
    [activeFile?.id, openFile, isDesktopLayout, mobileView, flushPendingNavigation]
  );
  const [isNewFileOpen, setIsNewFileOpen] = useState(false);
  const [renameTargetFile, setRenameTargetFile] = useState<WorkspaceFile | null>(null);
  const [isSaveAsOpen, setIsSaveAsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [placeholderSection, setPlaceholderSection] = useState<string | null>(null);

  const [notifications, setNotifications] = useState<WorkspaceNotification[]>([
    {
      id: 'notif-1',
      title: 'Monaco Editor ready',
      description: 'Syntax highlighting, IntelliSense snippets, and local mock compiler active.',
      time: 'Just now',
      read: false,
    },
  ]);

  const editorRef = useRef<MonacoCodeEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragStateRef = useRef<{
    type: 'explorer' | 'compiler' | 'terminal';
    startPos: number;
    startSize: number;
  } | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<'explorer' | 'compiler' | 'terminal' | null>(
    null
  );

  // Persist workspace preferences
  useEffect(() => {
    saveWorkspacePreferences(preferences);
  }, [preferences]);

  // Resize drag listeners
  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;

      if (drag.type === 'explorer') {
        const delta = event.clientX - drag.startPos;
        setPreferences((prev) => ({
          ...prev,
          explorerWidth: clamp(drag.startSize + delta, 180, 340),
        }));
      } else if (drag.type === 'compiler') {
        const delta = drag.startPos - event.clientX;
        setPreferences((prev) => ({
          ...prev,
          compilerWidth: clamp(drag.startSize + delta, 270, 520),
        }));
      } else if (drag.type === 'terminal') {
        const delta = drag.startPos - event.clientY;
        setPreferences((prev) => ({
          ...prev,
          terminalHeight: clamp(drag.startSize + delta, 100, 340),
        }));
      }
    };

    const handlePointerUp = () => {
      if (dragStateRef.current) {
        dragStateRef.current = null;
        setDraggingHandle(null);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const startResize = (
    type: 'explorer' | 'compiler' | 'terminal',
    clientPos: number,
    startSize: number
  ) => {
    dragStateRef.current = { type, startPos: clientPos, startSize };
    setDraggingHandle(type);
  };

  const handleSelectFile = useCallback(
    (fileId: string) => {
      openFile(fileId);
      setMobileView('editor');
    },
    [openFile]
  );

  const handleSelectLanguage = useCallback(
    (languageId: Parameters<typeof selectLanguage>[0]) => {
      selectLanguage(languageId);
      setMobileView('editor');
    },
    [selectLanguage]
  );

  const handleLocalFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      openLocalFile(file.name, content).then((opened) => {
      if (opened) {
        setMobileView('editor');
      }
    });
      setMobileView('editor');
    };
    reader.readAsText(file);
  };

  const handleFormatCode = useCallback(async () => {
    if (!activeFile) {
      notify({ variant: 'warning', message: 'Open a file before formatting.' });
      return;
    }

    try {
      const formattedByMonaco = await editorRef.current?.formatDocument();
      if (formattedByMonaco) {
        appendConsoleLog('info', 'editor', `Formatted ${activeFile.name} with Monaco formatter.`);
        notify({ variant: 'success', message: `Formatted ${activeFile.name}` });
        return;
      }

      const localOutcome = formatWithLocalFormatter(
        activeFile.content,
        activeFile.languageId,
        preferences.editorSettings.tabSize
      );

      if (localOutcome.status === 'unsupported') {
        appendConsoleLog('warn', 'editor', localOutcome.message);
        notify({ variant: 'warning', message: localOutcome.message });
        return;
      }

      if (localOutcome.changed) {
        editorRef.current?.applyFormattedContent(localOutcome.content);
      }

      appendConsoleLog('info', 'editor', `${activeFile.name}: ${localOutcome.message}`);
      notify({
        variant: 'info',
        message: localOutcome.changed
          ? localOutcome.message
          : `${activeFile.name} is already cleanly formatted.`,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : `Unable to format ${activeFile.name}.`;
      appendConsoleLog('error', 'editor', message);
      notify({ variant: 'error', message });
    }
  }, [activeFile, preferences.editorSettings.tabSize, appendConsoleLog, notify]);

  const handleRunCode = useCallback(async () => {
    if (!activeFile || isRunning) return;
    setIsRunning(true);
    setPreferences((prev) => ({ ...prev, isCompilerCollapsed: false }));
    appendConsoleLog(
      'info',
      'compiler',
      `Running ${activeFile.name} (${activeFile.compilerVersion})...`
    );

    try {
      const numericProjectId =
        activeProject?.id && /^\d+$/.test(activeProject.id)
          ? Number.parseInt(activeProject.id, 10)
          : undefined;
      const result = await compilerService.execute(activeFile, stdin, {
        accessToken,
        projectId: numericProjectId,
      });
      setCompilerResult(result);
      syncCompilerProblems(activeFile.id, result.problems);

      if (result.status === 'error') {
        setCompilerTab('errors');
        const diagnostic =
          result.compileOutput?.trim() || result.stderr.trim() || 'Execution failed.';
        appendConsoleLog('error', 'compiler', diagnostic);
      } else {
        setCompilerTab('output');
        const timingNote =
          result.durationMs !== null ? ` in ${result.durationMs} ms` : '';
        appendConsoleLog(
          'info',
          'compiler',
          `Execution finished${timingNote} (${result.executionSource}).`
        );
      }
    } catch (error) {
      const fallback = mapCompilerClientError(error, activeFile);
      syncCompilerProblems(activeFile.id, fallback.problems);
      setCompilerResult(fallback);
      setCompilerTab('errors');
      appendConsoleLog('error', 'compiler', fallback.stderr || 'Compiler error.');
    } finally {
      setIsRunning(false);
    }
  }, [activeFile, activeProject?.id, accessToken, isRunning, stdin, appendConsoleLog, syncCompilerProblems]);

  // Terminal commands
  const handleTerminalCommand = useCallback(
    (rawCommand: string) => {
      const cmdLine: TerminalLine = {
        id: `cmd-${Date.now()}`,
        kind: 'command',
        text: `CodeSpacce ~/workspace > ${rawCommand}`,
      };
      const lower = rawCommand.toLowerCase();

      if (lower === 'clear' || lower === 'cls') {
        setTerminalLines([]);
        return;
      }

      let responseText = '';
      let kind: TerminalLine['kind'] = 'output';

      if (lower === 'help') {
        responseText =
          'Available local commands: help, ls, pwd, lang, run, status, clear';
      } else if (lower === 'ls') {
        responseText = files.length
          ? files.map((f) => (f.id === activeFileId ? `* ${f.name}` : `  ${f.name}`)).join('\n')
          : '(no files in workspace)';
      } else if (lower === 'pwd') {
        responseText = '/workspace';
      } else if (lower === 'lang') {
        responseText = activeFile
          ? `${getLanguageById(activeFile.languageId).name} — ${activeFile.compilerVersion}`
          : 'No active file';
      } else if (lower === 'status') {
        const totalProblems = monacoProblems.length + compilerProblems.length;
        responseText = `Files: ${files.length} | Tabs: ${openTabs.length} | Problems: ${totalProblems} | Save: ${saveStatus}`;
      } else if (lower === 'run') {
        responseText = activeFile
          ? `Triggering ${activeFile.name} execution...`
          : 'No active file to run.';
        if (activeFile) {
          void handleRunCode();
        }
      } else {
        kind = 'error';
        responseText = `Unknown local command '${rawCommand}'. Type 'help' for supported commands.`;
      }

      setTerminalLines((prev) => [
        ...prev,
        cmdLine,
        { id: `out-${Date.now()}-${Math.random()}`, kind, text: responseText },
      ]);
    },
    [
      files,
      openTabs.length,
      activeFileId,
      activeFile,
      monacoProblems.length,
      compilerProblems.length,
      saveStatus,
      handleRunCode,
    ]
  );

  // Panel toggles
  const toggleExplorer = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      isEditorExpanded: false,
      isExplorerCollapsed: !prev.isExplorerCollapsed,
    }));
  }, []);

  const toggleCompiler = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      isEditorExpanded: false,
      isCompilerCollapsed: !prev.isCompilerCollapsed,
    }));
  }, []);

  const toggleTerminal = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      isTerminalCollapsed: !prev.isTerminalCollapsed,
    }));
  }, []);

  const toggleExpandEditor = useCallback(() => {
    setPreferences((prev) => {
      const nextExpanded = !prev.isEditorExpanded;
      return {
        ...prev,
        isEditorExpanded: nextExpanded,
        isExplorerCollapsed: nextExpanded,
        isCompilerCollapsed: nextExpanded,
        isTerminalCollapsed: nextExpanded,
      };
    });
  }, []);

  const toggleMinimap = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      editorSettings: {
        ...prev.editorSettings,
        minimap: !prev.editorSettings.minimap,
      },
    }));
  }, []);

  const toggleSplitView = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      isSplitView: !prev.isSplitView,
    }));
  }, []);

  const zoomInEditor = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      editorSettings: {
        ...prev.editorSettings,
        fontSize: clampEditorFontSize(prev.editorSettings.fontSize + 1),
      },
    }));
  }, []);

  const zoomOutEditor = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      editorSettings: {
        ...prev.editorSettings,
        fontSize: clampEditorFontSize(prev.editorSettings.fontSize - 1),
      },
    }));
  }, []);

  const resetEditorZoom = useCallback(() => {
    setPreferences((prev) => ({
      ...prev,
      editorSettings: {
        ...prev.editorSettings,
        fontSize: DEFAULT_EDITOR_FONT_SIZE,
      },
    }));
  }, []);

  const resetLayout = useCallback(() => {
    setPreferences(DEFAULT_WORKSPACE_PREFERENCES);
    notify({ variant: 'info', message: 'Workspace layout reset to defaults.' });
  }, [notify]);

  const toggleAiPanel = useCallback(() => {
    if (isDesktopLayout) {
      setIsAiOpen((prev) => {
        const nextOpen = !prev;
        if (nextOpen && typeof window !== 'undefined' && window.innerWidth < 1280) {
          setPreferences((prefs) =>
            prefs.isExplorerCollapsed ? prefs : { ...prefs, isExplorerCollapsed: true }
          );
        }
        return nextOpen;
      });
      return;
    }
    setMobileView((prev) => (prev === 'ai' ? 'editor' : 'ai'));
  }, [isDesktopLayout]);

  const handleSelectRailSection = useCallback(
    (section: ActivitySectionId) => {
      switch (section) {
        case 'workspace':
          break;
        case 'dashboard':
          navigate('/dashboard', {
            state: sessionUser ? { registration: sessionUser } : undefined,
          });
          break;
        case 'settings':
          setIsSettingsOpen(true);
          break;
        case 'help':
          setIsShortcutsOpen(true);
          break;
        case 'projects':
          setPlaceholderSection('My Projects');
          break;
        case 'files':
          setPlaceholderSection('My Files');
          break;
        case 'activity':
          setPlaceholderSection('Activity');
          break;
        case 'achievements':
          setPlaceholderSection('Achievements');
          break;
      }
    },
    [navigate, routeState]
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isMod = event.ctrlKey || event.metaKey;

      if (isMod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveFile();
        return;
      }

      if (!isMod && event.shiftKey && event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        void handleFormatCode();
        return;
      }

      if (isMod && !event.altKey && (event.key === '=' || event.key === '+')) {
        event.preventDefault();
        zoomInEditor();
        return;
      }

      if (isMod && !event.altKey && event.key === '-') {
        event.preventDefault();
        zoomOutEditor();
        return;
      }

      if (isMod && !event.shiftKey && !event.altKey && event.key === '0') {
        event.preventDefault();
        resetEditorZoom();
        return;
      }

      if (isMod && !event.shiftKey && !event.altKey && event.key === 'Enter') {
        event.preventDefault();
        void handleRunCode();
        return;
      }

      if (isMod && event.altKey && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        setIsNewFileOpen(true);
        return;
      }

      if (isMod && event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }

      const target = event.target as HTMLElement | null;
      const inEditor = Boolean(target?.closest('.monaco-editor'));
      const inFormControl =
        !inEditor &&
        (target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement);

      if (isMod && !event.shiftKey && !event.altKey && !inEditor && !inFormControl) {
        const lower = event.key.toLowerCase();
        if (lower === 'f') {
          event.preventDefault();
          editorRef.current?.triggerFind();
          return;
        }
        if (lower === 'h') {
          event.preventDefault();
          editorRef.current?.triggerReplace();
          return;
        }
      }

      if (event.key === 'Escape') {
        if (isCommandPaletteOpen) {
          setIsCommandPaletteOpen(false);
        } else if (isAiOpen) {
          setIsAiOpen(false);
        } else if (!isDesktopLayout && mobileView === 'ai') {
          setMobileView('editor');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    saveFile,
    handleRunCode,
    handleFormatCode,
    zoomInEditor,
    zoomOutEditor,
    resetEditorZoom,
    isCommandPaletteOpen,
    isAiOpen,
    isDesktopLayout,
    mobileView,
  ]);

  const commandPaletteItems = useMemo<CommandItem[]>(
    () => [
      {
        id: 'cmd-run',
        label: 'Run Active File',
        category: 'Compiler',
        shortcut: 'Ctrl+Enter',
        icon: <Play className="h-3.5 w-3.5" />,
        action: () => void handleRunCode(),
      },
      {
        id: 'cmd-save',
        label: 'Save Active File',
        category: 'File',
        shortcut: 'Ctrl+S',
        icon: <Save className="h-3.5 w-3.5" />,
        action: () => void saveFile(),
      },
      {
        id: 'cmd-save-all',
        label: 'Save All Workspace Files',
        category: 'File',
        icon: <Save className="h-3.5 w-3.5" />,
        action: () => void saveAllFiles(),
      },
      {
        id: 'cmd-new',
        label: 'New File',
        category: 'File',
        shortcut: 'Ctrl+Alt+N',
        icon: <Plus className="h-3.5 w-3.5" />,
        action: () => setIsNewFileOpen(true),
      },
      {
        id: 'cmd-rename',
        label: 'Rename Active File',
        category: 'File',
        icon: <Code2 className="h-3.5 w-3.5" />,
        action: () => {
          if (activeFile) setRenameTargetFile(activeFile);
        },
      },
      {
        id: 'cmd-open',
        label: 'Open Local File...',
        category: 'File',
        icon: <FolderOpen className="h-3.5 w-3.5" />,
        action: () => fileInputRef.current?.click(),
      },
      {
        id: 'cmd-find',
        label: 'Find in File',
        category: 'Editor',
        shortcut: 'Ctrl+F',
        icon: <Search className="h-3.5 w-3.5" />,
        action: () => editorRef.current?.triggerFind(),
      },
      {
        id: 'cmd-replace',
        label: 'Find and Replace',
        category: 'Editor',
        shortcut: 'Ctrl+H',
        icon: <Search className="h-3.5 w-3.5" />,
        action: () => editorRef.current?.triggerReplace(),
      },
      {
        id: 'cmd-format',
        label: 'Format Document',
        category: 'Editor',
        shortcut: 'Shift+Alt+F',
        icon: <Code2 className="h-3.5 w-3.5" />,
        action: () => void handleFormatCode(),
      },
      {
        id: 'cmd-zoom-in',
        label: 'Editor: Zoom In',
        category: 'Editor',
        shortcut: 'Ctrl+=',
        action: zoomInEditor,
      },
      {
        id: 'cmd-zoom-out',
        label: 'Editor: Zoom Out',
        category: 'Editor',
        shortcut: 'Ctrl+-',
        action: zoomOutEditor,
      },
      {
        id: 'cmd-zoom-reset',
        label: 'Editor: Reset Zoom (14px)',
        category: 'Editor',
        shortcut: 'Ctrl+0',
        action: resetEditorZoom,
      },
      {
        id: 'cmd-minimap',
        label: preferences.editorSettings.minimap ? 'Hide Minimap' : 'Show Minimap',
        category: 'Editor',
        action: toggleMinimap,
      },
      {
        id: 'cmd-split',
        label: preferences.isSplitView ? 'Close Split Editor' : 'Split Editor View',
        category: 'View',
        action: toggleSplitView,
      },
      {
        id: 'cmd-explorer',
        label: 'Toggle Languages Explorer',
        category: 'View',
        action: toggleExplorer,
      },
      {
        id: 'cmd-compiler',
        label: 'Toggle Compiler Panel',
        category: 'View',
        action: toggleCompiler,
      },
      {
        id: 'cmd-terminal',
        label: 'Toggle Bottom Terminal',
        category: 'View',
        icon: <TerminalIcon className="h-3.5 w-3.5" />,
        action: toggleTerminal,
      },
      {
        id: 'cmd-expand',
        label: preferences.isEditorExpanded ? 'Restore Workspace Panels' : 'Fullscreen Editor',
        category: 'View',
        icon: <Maximize2 className="h-3.5 w-3.5" />,
        action: toggleExpandEditor,
      },
      {
        id: 'cmd-ai',
        label: (isDesktopLayout ? isAiOpen : mobileView === 'ai')
          ? 'Close AI Assistant'
          : 'Open AI Assistant',
        category: 'Assistant',
        icon: <Sparkles className="h-3.5 w-3.5" />,
        action: toggleAiPanel,
      },
      {
        id: 'cmd-theme',
        label: 'Toggle Light / Dark Theme',
        category: 'Appearance',
        action: toggleTheme,
      },
      {
        id: 'cmd-settings',
        label: 'Open Editor Settings',
        category: 'Preferences',
        icon: <Settings className="h-3.5 w-3.5" />,
        action: () => setIsSettingsOpen(true),
      },
      {
        id: 'cmd-reset',
        label: 'Reset Workspace Layout',
        category: 'View',
        icon: <RotateCcw className="h-3.5 w-3.5" />,
        action: resetLayout,
      },
    ],
    [
      handleRunCode,
      saveFile,
      saveAllFiles,
      activeFile,
      handleFormatCode,
      preferences.editorSettings.minimap,
      preferences.isSplitView,
      preferences.isEditorExpanded,
      toggleMinimap,
      toggleSplitView,
      toggleExplorer,
      toggleCompiler,
      toggleTerminal,
      toggleExpandEditor,
      isDesktopLayout,
      isAiOpen,
      mobileView,
      toggleAiPanel,
      toggleTheme,
      zoomInEditor,
      zoomOutEditor,
      resetEditorZoom,
      resetLayout,
    ]
  );

  const renderEditorPane = (mobileMode: boolean) => (
    <main
      aria-label="Central code editor"
      className={`flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-[var(--ide-border)] bg-[var(--ide-editor-bg)] ${
        mobileMode ? 'w-full' : 'min-w-[240px]'
      }`}
    >
      <EditorTabs
        files={openTabs}
        activeFileId={activeFileId}
        canReopenClosedTab={canReopenClosedTab}
        onSelectTab={handleSelectFile}
        onCloseTab={requestCloseTab}
        onRenameTab={(file) => setRenameTargetFile(file)}
        onReopenClosedTab={reopenClosedTab}
        onNewFile={() => setIsNewFileOpen(true)}
      />

      <EditorToolbar
        activeFile={activeFile}
        fontSize={preferences.editorSettings.fontSize}
        isRunning={isRunning}
        isEditorExpanded={preferences.isEditorExpanded}
        isExplorerCollapsed={preferences.isExplorerCollapsed}
        isCompilerCollapsed={preferences.isCompilerCollapsed}
        isMinimapEnabled={preferences.editorSettings.minimap}
        isSplitView={preferences.isSplitView}
        onChangeCompilerVersion={updateFileCompiler}
        onRun={() => {
          void handleRunCode();
          if (mobileMode) setMobileView('compiler');
        }}
        onUndo={() => editorRef.current?.undo()}
        onRedo={() => editorRef.current?.redo()}
        onFind={() => editorRef.current?.triggerFind()}
        onFormat={() => void handleFormatCode()}
        onZoomIn={zoomInEditor}
        onZoomOut={zoomOutEditor}
        onResetZoom={resetEditorZoom}
        onToggleMinimap={toggleMinimap}
        onToggleSplitView={toggleSplitView}
        onOpenEditorSettings={() => setIsSettingsOpen(true)}
        onToggleExpandEditor={toggleExpandEditor}
        onToggleExplorer={toggleExplorer}
        onToggleCompiler={toggleCompiler}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {isWorkspaceLoading && !activeFile ? (
          <div className="flex h-full w-full items-center justify-center p-6">
            <Spinner size="lg" label="Loading workspace files" />
          </div>
        ) : workspaceLoadError && !activeFile ? (
          <div className="flex h-full w-full items-center justify-center p-4 sm:p-6">
            <EmptyState
              icon={<FolderOpen className="h-6 w-6" />}
              title="Unable to load workspace files"
              description={workspaceLoadError}
              action={
                <Button variant="primary" size="sm" onClick={retryWorkspaceLoad}>
                  Retry
                </Button>
              }
            />
          </div>
        ) : activeFile ? (
          <>
            <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
              <MonacoCodeEditor
                ref={editorRef}
                fileId={activeFile.id}
                value={activeFile.content}
                languageId={activeFile.languageId}
                settings={preferences.editorSettings}
                readOnly={activeFile.contentLoaded === false}
                onChange={updateFileContent}
                onCursorChange={(line, column) => setCursorPosition({ line, column })}
                onSaveShortcut={() => void saveFile()}
                onRunShortcut={() => void handleRunCode()}
                onFormatShortcut={() => void handleFormatCode()}
                onZoomInShortcut={zoomInEditor}
                onZoomOutShortcut={zoomOutEditor}
                onResetZoomShortcut={resetEditorZoom}
                onCommandPaletteShortcut={() => setIsCommandPaletteOpen(true)}
                onEditorReady={flushPendingNavigation}
              />
            </div>

            {!mobileMode && preferences.isSplitView ? (
              <div className="hidden min-h-0 min-w-0 flex-1 flex-col border-l border-[var(--ide-border)] xl:flex">
                <div className="flex h-7 shrink-0 items-center justify-between border-b border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2.5 text-[11px] text-[var(--ide-muted)]">
                  <span className="truncate">Split Preview — {activeFile.name} (Read-only)</span>
                  <button
                    type="button"
                    onClick={toggleSplitView}
                    className="text-[11px] text-[var(--ide-accent-bright)] hover:underline"
                  >
                    Close
                  </button>
                </div>
                <div className="min-h-0 flex-1 overflow-hidden">
                  <MonacoCodeEditor
                    fileId={activeFile.id}
                    value={activeFile.content}
                    languageId={activeFile.languageId}
                    settings={preferences.editorSettings}
                    readOnly
                    onCursorChange={() => {}}
                  />
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4 sm:p-6">
            <EmptyState
              icon={<Code2 className="h-6 w-6" />}
              title="No file open"
              description="Create a new source file, pick a language, or open an existing workspace file."
              action={
                <>
                  <Button
                    variant="primary"
                    size="sm"
                    leftIcon={<Plus className="h-4 w-4" />}
                    onClick={() => setIsNewFileOpen(true)}
                  >
                    New File
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<FolderOpen className="h-4 w-4" />}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Open Local File
                  </Button>
                </>
              }
            />
          </div>
        )}
      </div>
    </main>
  );

  return (
    <div className="cs-ide flex h-dvh w-full flex-col overflow-hidden bg-[var(--ide-bg)] text-[var(--ide-text)]">
      <input
        ref={fileInputRef}
        type="file"
        accept=".c,.cpp,.cc,.h,.hpp,.py,.html,.htm,.css,.js,.jsx,.java,.txt"
        onChange={handleLocalFileSelected}
        className="hidden"
        aria-hidden="true"
      />

      {/* A. Top Navigation Bar */}
      <WorkspaceHeader
        projectName={activeProject?.name}
        activeFileName={activeFile?.name ?? 'Untitled'}
        saveStatus={saveStatus}
        preferences={preferences}
        isAiOpen={isDesktopLayout ? isAiOpen : mobileView === 'ai'}
        notifications={notifications}
        userDisplayName={sessionUser?.fullName}
        userEmail={sessionUser?.email}
        onOpenDashboard={() =>
          navigate('/dashboard', {
            state: sessionUser ? { registration: sessionUser } : undefined,
          })
        }
        onNewFile={() => setIsNewFileOpen(true)}
        onOpenLocalFile={() => fileInputRef.current?.click()}
        onSaveFile={() => void saveFile()}
        onSaveAllFiles={() => void saveAllFiles()}
        onSaveAsFile={() => {
          if (activeFile) setIsSaveAsOpen(true);
        }}
        onReopenClosedTab={reopenClosedTab}
        canReopenClosedTab={canReopenClosedTab}
        onDownloadFile={downloadActiveFile}
        onToggleExplorer={toggleExplorer}
        onToggleCompiler={toggleCompiler}
        onToggleTerminal={toggleTerminal}
        onToggleAi={toggleAiPanel}
        onToggleExpandEditor={toggleExpandEditor}
        onResetLayout={resetLayout}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onOpenProfileModal={() => setIsProfileOpen(true)}
        onMarkAllNotificationsRead={() =>
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
        }
      />

      {/* Tablet & Mobile Active Project Bar (< lg) */}
      {activeProject ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--ide-border)] bg-[var(--ide-surface)] px-3 py-1.5 text-xs lg:hidden">
          <div className="flex min-w-0 items-center gap-1.5 text-[var(--ide-muted)]">
            <button
              type="button"
              onClick={() =>
                navigate('/dashboard', {
                  state: sessionUser ? { registration: sessionUser } : undefined,
                })
              }
              className="shrink-0 font-medium text-[var(--ide-accent-bright)] hover:underline"
            >
              Dashboard
            </button>
            <span className="text-[var(--ide-subtle)]">/</span>
            <span className="truncate font-semibold text-[var(--ide-text)]">
              {activeProject.name}
            </span>
          </div>
          <span className="shrink-0 rounded border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ide-muted)]">
            {getLanguageById(activeProject.languageId).name}
          </span>
        </div>
      ) : null}

      {/* Tablet & Mobile View Switcher (< lg) */}
      <div
        role="tablist"
        aria-label="Responsive workspace sections"
        className="flex shrink-0 items-center justify-around gap-1 border-b border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1.5 py-1.5 lg:hidden"
      >
        {(
          [
            { id: 'explorer', label: 'Languages' },
            { id: 'editor', label: 'Editor' },
            { id: 'compiler', label: 'Compiler' },
            { id: 'terminal', label: 'Terminal' },
            { id: 'ai', label: 'AI' },
          ] as const
        ).map((tab) => {
          const active = mobileView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setMobileView(tab.id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors sm:px-3 ${
                active
                  ? tab.id === 'ai'
                    ? 'bg-[var(--ide-ai-soft)] text-[var(--ide-ai)]'
                    : 'bg-[var(--ide-accent-soft)] text-[var(--ide-accent-bright)]'
                  : 'text-[var(--ide-muted)]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Main Body: Left Rail + Workspace Area */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* B. Left Application Navigation Rail */}
        <ActivityRail
          activeSection="workspace"
          isCollapsed={preferences.isRailCollapsed}
          onSelectSection={handleSelectRailSection}
          onToggleCollapse={() =>
            setPreferences((prev) => ({ ...prev, isRailCollapsed: !prev.isRailCollapsed }))
          }
        />

        {/* Workspace Content Column */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-2">
          {/* Workspace Sub-header */}
          <div className="hidden shrink-0 items-center justify-between gap-3 px-1 pt-0.5 lg:flex">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--ide-accent-border)] bg-[var(--ide-accent-soft)] text-[var(--ide-accent-bright)]">
                <Code2 className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="text-left">
                <h1 className="text-sm font-bold leading-tight text-[var(--ide-text)]">
                  {activeProject?.name ?? 'Workspace'}
                </h1>
                <p className="text-[11px] text-[var(--ide-muted)]">
                  {activeProject?.description ?? 'Write, Compile and Run Code'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {preferences.isExplorerCollapsed ? (
                <button
                  type="button"
                  onClick={toggleExplorer}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface)] px-2.5 text-[11px] font-medium text-[var(--ide-muted)] hover:text-[var(--ide-text)]"
                >
                  <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Languages</span>
                </button>
              ) : null}

              {preferences.isCompilerCollapsed ? (
                <button
                  type="button"
                  onClick={toggleCompiler}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface)] px-2.5 text-[11px] font-medium text-[var(--ide-muted)] hover:text-[var(--ide-text)]"
                >
                  <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Compiler</span>
                </button>
              ) : null}

              {preferences.isTerminalCollapsed ? (
                <button
                  type="button"
                  onClick={toggleTerminal}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface)] px-2.5 text-[11px] font-medium text-[var(--ide-muted)] hover:text-[var(--ide-text)]"
                >
                  <PanelBottom className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Terminal</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Desktop 3-Column IDE Grid + Resizers OR Tablet/Mobile Single-Panel View */}
          {isDesktopLayout ? (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {/* C. Programming Language Explorer */}
              {!preferences.isExplorerCollapsed ? (
                <>
                  <LanguageExplorer
                    selectedLanguageId={selectedLanguageId}
                    files={files}
                    activeFileId={activeFileId}
                    width={preferences.explorerWidth}
                    isBackendProjectMode={isBackendProjectMode}
                    folders={folders}
                    expandedFolderIds={expandedFolderIds}
                    selectedFolderId={selectedFolderId}
                    onSelectLanguage={handleSelectLanguage}
                    onSelectFile={handleSelectFile}
                    onRenameFile={(file) => setRenameTargetFile(file)}
                    onDeleteFile={requestDeleteFile}
                    onNewFile={(folderId) => {
                      setNewFileFolderId(folderId ?? null);
                      setIsNewFileOpen(true);
                    }}
                    onToggleFolder={toggleFolderExpanded}
                    onSelectFolder={setSelectedFolderId}
                    onNewFolder={(parentId) => setNewFolderParentId(parentId)}
                    onRenameFolder={(folder) => setRenameTargetFolder(folder)}
                    onDeleteFolder={(folder) => setDeleteTargetFolder(folder)}
                    onMoveFile={(file) => setMoveTargetFile(file)}
                    onCollapse={toggleExplorer}
                  />
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize Languages panel"
                    data-dragging={draggingHandle === 'explorer'}
                    onPointerDown={(e) =>
                      startResize('explorer', e.clientX, preferences.explorerWidth)
                    }
                    className="cs-resize-handle-x mx-0.5 rounded-full"
                  />
                </>
              ) : null}

              {/* D. Central Monaco Code Editor */}
              {renderEditorPane(false)}

              {/* E. Right Compiler Panel */}
              {!preferences.isCompilerCollapsed ? (
                <>
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize Compiler panel"
                    data-dragging={draggingHandle === 'compiler'}
                    onPointerDown={(e) =>
                      startResize('compiler', e.clientX, preferences.compilerWidth)
                    }
                    className="cs-resize-handle-x mx-0.5 rounded-full"
                  />
                  <CompilerPanel
                    activeFile={activeFile}
                    activeTab={compilerTab}
                    stdin={stdin}
                    isRunning={isRunning}
                    result={compilerResult}
                    width={preferences.compilerWidth}
                    onSelectTab={setCompilerTab}
                    onChangeCompilerVersion={updateFileCompiler}
                    onChangeStdin={setStdin}
                    onRun={() => void handleRunCode()}
                    onClearOutput={() => setCompilerResult(null)}
                    onCollapse={toggleCompiler}
                  />
                </>
              ) : null}

              {/* G. Desktop Docked AI Assistant Side Panel */}
              {isAiOpen ? (
                <div className="ml-2 flex h-full shrink-0">
                  <AIAssistant
                    open={isAiOpen}
                    activeFile={activeFile}
                    getSelectedCode={() => editorRef.current?.getSelectedText() ?? ''}
                    onClose={() => setIsAiOpen(false)}
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {mobileView === 'explorer' ? (
                <LanguageExplorer
                  isMobile
                  selectedLanguageId={selectedLanguageId}
                  files={files}
                  activeFileId={activeFileId}
                  isBackendProjectMode={isBackendProjectMode}
                  folders={folders}
                  expandedFolderIds={expandedFolderIds}
                  selectedFolderId={selectedFolderId}
                  onSelectLanguage={handleSelectLanguage}
                  onSelectFile={handleSelectFile}
                  onRenameFile={(file) => setRenameTargetFile(file)}
                  onDeleteFile={requestDeleteFile}
                  onNewFile={(folderId) => {
                    setNewFileFolderId(folderId ?? null);
                    setIsNewFileOpen(true);
                  }}
                  onToggleFolder={toggleFolderExpanded}
                  onSelectFolder={setSelectedFolderId}
                  onNewFolder={(parentId) => setNewFolderParentId(parentId)}
                  onRenameFolder={(folder) => setRenameTargetFolder(folder)}
                  onDeleteFolder={(folder) => setDeleteTargetFolder(folder)}
                  onMoveFile={(file) => setMoveTargetFile(file)}
                />
              ) : null}

              <div className={mobileView === 'editor' ? 'flex min-h-0 w-full flex-1' : 'hidden'}>
                {renderEditorPane(true)}
              </div>

              {mobileView === 'compiler' ? (
                <CompilerPanel
                  isMobile
                  activeFile={activeFile}
                  activeTab={compilerTab}
                  stdin={stdin}
                  isRunning={isRunning}
                  result={compilerResult}
                  onSelectTab={setCompilerTab}
                  onChangeCompilerVersion={updateFileCompiler}
                  onChangeStdin={setStdin}
                  onRun={() => void handleRunCode()}
                  onClearOutput={() => setCompilerResult(null)}
                />
              ) : null}

              {mobileView === 'terminal' ? (
                <TerminalPanel
                  isMobile
                  activeTab={bottomDockTab}
                  height={preferences.terminalHeight}
                  isCollapsed={false}
                  monacoProblems={monacoProblems}
                  compilerProblems={compilerProblems}
                  consoleLogs={consoleLogs}
                  terminalLines={terminalLines}
                  onSelectTab={setBottomDockTab}
                  onSelectProblem={handleSelectProblem}
                  onToggleCollapse={toggleTerminal}
                  onClearActiveTab={() => {
                    if (bottomDockTab === 'terminal') setTerminalLines([]);
                    if (bottomDockTab === 'problems') clearCompilerProblems();
                    if (bottomDockTab === 'console') setConsoleLogs([]);
                  }}
                  onSubmitCommand={handleTerminalCommand}
                />
              ) : null}

              {mobileView === 'ai' ? (
                <AIAssistant
                  open
                  isMobile
                  activeFile={activeFile}
                  getSelectedCode={() => editorRef.current?.getSelectedText() ?? ''}
                  onClose={() => setMobileView('editor')}
                />
              ) : null}
            </div>
          )}

          {/* F. Desktop Resizable Bottom Terminal Panel + Non-overlapping AI Assistant Trigger */}
          {isDesktopLayout ? (
            <div className="flex shrink-0 items-end gap-2">
              <div className="flex min-w-0 flex-1 flex-col">
                {!preferences.isTerminalCollapsed ? (
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="Resize bottom terminal dock"
                    data-dragging={draggingHandle === 'terminal'}
                    onPointerDown={(e) =>
                      startResize('terminal', e.clientY, preferences.terminalHeight)
                    }
                    className="cs-resize-handle-y mb-0.5 rounded-full"
                  />
                ) : null}

                <TerminalPanel
                  activeTab={bottomDockTab}
                  height={preferences.terminalHeight}
                  isCollapsed={preferences.isTerminalCollapsed}
                  monacoProblems={monacoProblems}
                  compilerProblems={compilerProblems}
                  consoleLogs={consoleLogs}
                  terminalLines={terminalLines}
                  onSelectTab={setBottomDockTab}
                  onSelectProblem={handleSelectProblem}
                  onToggleCollapse={toggleTerminal}
                  onClearActiveTab={() => {
                    if (bottomDockTab === 'terminal') setTerminalLines([]);
                    if (bottomDockTab === 'problems') clearCompilerProblems();
                    if (bottomDockTab === 'console') setConsoleLogs([]);
                  }}
                  onSubmitCommand={handleTerminalCommand}
                />
              </div>

              <AIAssistantTrigger
                open={isAiOpen}
                onToggle={() => setIsAiOpen((prev) => !prev)}
              />
            </div>
          ) : null}
        </div>
      </div>

      {/* Bottom IDE Status Bar */}
      <WorkspaceStatusBar
        activeFile={activeFile}
        cursorLine={cursorPosition.line}
        cursorColumn={cursorPosition.column}
        isRunning={isRunning}
        saveStatus={saveStatus}
        editorSettings={preferences.editorSettings}
      />

      {/* Modals & Command Palette */}
      <NewFileModal
        open={isNewFileOpen}
        defaultLanguageId={selectedLanguageId}
        onClose={() => {
          setIsNewFileOpen(false);
          setNewFileFolderId(null);
        }}
        onCreate={(name, lang) => {
          const targetFolderId = isBackendProjectMode ? newFileFolderId : null;
          void createFile(name, lang, targetFolderId).then((created) => {
            if (created) {
              expandFolder(targetFolderId);
              setMobileView('editor');
            }
          });
        }}
      />

      <NewFolderModal
        open={newFolderParentId !== undefined}
        parentFolderName={
          newFolderParentId != null
            ? folders.find((f) => f.id === newFolderParentId)?.name ?? null
            : null
        }
        onClose={() => setNewFolderParentId(undefined)}
        onCreate={async (folderName) => {
          const parentId = newFolderParentId ?? null;
          const created = await createFolder(folderName, parentId);
          if (!created) return false;
          expandFolder(parentId);
          expandFolder(created.id);
          setSelectedFolderId(created.id);
          return true;
        }}
      />

      <RenameFolderModal
        open={renameTargetFolder !== null}
        currentName={renameTargetFolder?.name ?? ''}
        onClose={() => setRenameTargetFolder(null)}
        onRename={async (nextName) => {
          if (!renameTargetFolder) return false;
          const updated = await renameFolder(renameTargetFolder.id, nextName);
          return updated !== null;
        }}
      />

      <DeleteFolderModal
        open={deleteTargetFolder !== null}
        folderName={deleteTargetFolder?.name ?? ''}
        descendantFolderCount={deleteFolderStats.descendantFolderCount}
        affectedFileCount={deleteFolderStats.affectedFileCount}
        hasUnsavedFiles={deleteFolderStats.hasUnsavedFiles}
        onClose={() => setDeleteTargetFolder(null)}
        onConfirm={async () => {
          if (!deleteTargetFolder) return false;
          return deleteFolder(deleteTargetFolder.id);
        }}
      />

      <MoveFileModal
        open={moveTargetFile !== null}
        file={moveTargetFile}
        folders={folders}
        onClose={() => setMoveTargetFile(null)}
        onMove={async (targetFolderId) => {
          if (!moveTargetFile) return false;
          const moved = await moveFile(moveTargetFile.id, targetFolderId);
          if (!moved) return false;
          expandFolder(targetFolderId);
          return true;
        }}
      />

      <RenameFileModal
        open={renameTargetFile !== null}
        currentName={renameTargetFile?.name ?? ''}
        onClose={() => setRenameTargetFile(null)}
        onRename={(nextName) => {
          if (renameTargetFile) {
            void renameFile(renameTargetFile.id, nextName);
          }
        }}
      />

      <SaveAsModal
        open={isSaveAsOpen}
        currentName={activeFile?.name ?? 'Untitled'}
        onClose={() => setIsSaveAsOpen(false)}
        onSaveAs={(nextName) => {
          void saveAsFile(nextName);
        }}
      />

      <ConfirmDiscardModal
        pending={pendingDiscard}
        onResolve={(choice) => void resolvePendingDiscard(choice)}
      />

      <EditorSettingsModal
        open={isSettingsOpen}
        settings={preferences.editorSettings}
        onChange={(editorSettings) =>
          setPreferences((prev) => ({ ...prev, editorSettings }))
        }
        onClose={() => setIsSettingsOpen(false)}
      />

      <ShortcutsModal
        open={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      <PlaceholderDestinationModal
        title={placeholderSection}
        onClose={() => setPlaceholderSection(null)}
      />

      <ProfileModal
        open={isProfileOpen}
        displayName={sessionUser?.fullName}
        email={sessionUser?.email}
        github={sessionUser?.github}
        onClose={() => setIsProfileOpen(false)}
      />

      <CommandPalette
        open={isCommandPaletteOpen}
        commands={commandPaletteItems}
        onClose={() => setIsCommandPaletteOpen(false)}
      />
    </div>
  );
}
