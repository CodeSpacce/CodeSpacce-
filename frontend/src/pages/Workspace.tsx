import {
  Archive,
  Bug,
  Code2,
  FolderInput,
  FolderOpen,
  FolderPlus,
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
  Share2,
  Sparkles,
  Square,
  Terminal as TerminalIcon,
  Upload,
} from 'lucide-react';
import {
  type ChangeEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { isAbortApiError, isApiConfigured } from '../api/client';
import { Button, EmptyState, Spinner, useToast } from '../components/ui';
import RouteErrorBoundary from '../components/common/RouteErrorBoundary';
import ActivityRail from '../components/workspace/ActivityRail';
import AIAssistant, { AIAssistantTrigger } from '../components/workspace/AIAssistant';
import CommandPalette, { type CommandItem } from '../components/workspace/CommandPalette';
import CompilerPanel from '../components/workspace/CompilerPanel';
import EditorTabs from '../components/workspace/EditorTabs';
import EditorToolbar from '../components/workspace/EditorToolbar';
import LanguageExplorer from '../components/workspace/LanguageExplorer';
import type { MonacoCodeEditorHandle } from '../components/workspace/MonacoCodeEditor';

const MonacoCodeEditor = lazy(() => import('../components/workspace/MonacoCodeEditor'));
import {
  CollaborationStatusModal,
  FileConflictBanner,
} from '../components/workspace/CollaborationStatusPanel';
import { EditorPermissionBanner, RoleBadge } from '../components/workspace/RoleBadge';
import { GitHubModal } from '../components/workspace/GitHubModal';
import { ShareProjectModal } from '../components/workspace/ShareProjectModal';
import TerminalPanel, { type TerminalLine } from '../components/workspace/TerminalPanel';
import WorkspaceHeader from '../components/workspace/WorkspaceHeader';
import {
  ConfirmDiscardModal,
  DeleteFolderModal,
  EditorSettingsModal,
  MoveFileModal,
  NewFileModal,
  NewFolderModal,
  ProfileModal,
  ProjectsSwitcherModal,
  RenameFileModal,
  RenameFolderModal,
  SaveAsModal,
  ShortcutsModal,
  UploadFilesModal,
} from '../components/workspace/WorkspaceModals';
import WorkspaceStatusBar from '../components/workspace/WorkspaceStatusBar';
import { useAuth } from '../contexts/AuthContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useMonacoDiagnostics } from '../hooks/useMonacoDiagnostics';
import { useProjectPermissions } from '../hooks/useProjectPermissions';
import { useTheme } from '../hooks/useTheme';
import { useWorkspaceFiles } from '../hooks/useWorkspaceFiles';
import {
  CLIENT_CANCELLED_NOTICE,
  compilerService,
  createCancelledCompilerResult,
  mapCompilerClientError,
} from '../services/compilerService';
import { debuggerService } from '../services/debuggerService';
import { dashboardService } from '../services/dashboardService';
import { assessCollaborationStatus } from '../services/realtimeCollaborationService';
import {
  canManageCollaborators,
  canManageShareLinks,
  classifySharingError,
  sanitizeShareLinkErrorMessage,
  sharingService,
  upsertCollaboratorInList,
  upsertShareLinkInList,
} from '../services/sharingService';
import { workspaceService } from '../services/workspaceService';
import '../styles/workspace.css';
import type { RegisterLocationState } from '../types/auth';
import type { DashboardProject } from '../types/dashboard';
import type {
  CollaboratorActionFeedback,
  CollaboratorRole,
  CreatedShareLinkResult,
  CreateShareLinkInput,
  InviteCollaboratorInput,
  ProjectSharingOverview,
  ShareLinkActionFeedback,
} from '../types/sharing';
import type {
  ActivitySectionId,
  BackendFolder,
  BottomDockTab,
  CompilerRunResult,
  CompilerTab,
  ConsoleLogEntry,
  DebugSessionResult,
  MobileWorkspaceView,
  WorkspaceFile,
  WorkspaceNotification,
  WorkspacePreferences,
  WorkspaceProblem,
} from '../types/workspace';
import {
  clearFileExecutionResult,
  formatMemoryValue,
  pruneCompilerResultsByFileIds,
  setFileExecutionResult,
} from '../utils/executionMetrics';
import {
  clearFileDebugResult,
  isDebugSupportedLanguage,
  normalizeBreakpointsForContent,
  pruneDebugMapByFileIds,
  setFileDebugResult,
  toggleBreakpointLine,
} from '../utils/debugger';
import { createExecutionCoordinator } from '../utils/executionCancellation';
import { resolveFileDisplayPath, resolveFolderPaths } from '../utils/folderTree';
import { UPLOAD_ACCEPT_ATTR } from '../utils/fileUpload';
import { getLanguageById } from '../utils/languages';
import {
  DEFAULT_EDITOR_FONT_SIZE,
  DEFAULT_WORKSPACE_PREFERENCES,
  clampEditorFontSize,
  loadWorkspacePreferences,
  saveWorkspacePreferences,
} from '../utils/workspace';
import {
  computePointerResizeSize,
  PANEL_SIZE_BOUNDS,
  type ResizablePanelId,
  resolveSeparatorKeyResize,
} from '../utils/panelResize';
import {
  formatWithLocalFormatter,
  MONACO_WORKER_FORMAT_LANGUAGES,
} from '../utils/codeFormatter';
import {
  filterPaletteCommandsByPermissions,
  getPermissionBlockedMessage,
} from '../utils/projectPermissions';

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
  const { user: authUser, accessToken, isAuthInitializing } = useAuth();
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
    if (!accessToken || authUser?.id == null) {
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
      .getRemoteProjectById(projectIdParam, accessToken, authUser.id, controller.signal)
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
    authUser?.id,
  ]);

  const activeProject = useMemo(() => {
    if (isRemoteProjectId) {
      return remoteProject;
    }
    if (routeMatchedProject) {
      return routeMatchedProject;
    }
    if (remoteProject && remoteProject.id === projectIdParam) {
      return remoteProject;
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
      key={projectIdParam ?? 'default'}
      projectIdParam={projectIdParam}
      activeProject={activeProject}
      routeState={routeState}
    />
  );
}

function WorkspaceInner({
  projectIdParam,
  activeProject,
  routeState,
}: {
  projectIdParam?: string;
  activeProject?: DashboardProject;
  routeState: WorkspaceLocationState | null;
}) {
  const navigate = useNavigate();
  const { notify } = useToast();
  const { toggleTheme } = useTheme();
  const { user: authUser, accessToken } = useAuth();
  const isDesktopLayout = useMediaQuery('(min-width: 1024px)');

  const sessionUser =
    routeState?.registration ??
    (authUser
      ? { fullName: authUser.fullName, email: authUser.email, github: authUser.github }
      : undefined);

  const [preferences, setPreferences] = useState<WorkspacePreferences>(loadWorkspacePreferences);
  const [cursorPosition, setCursorPosition] = useState({ line: 1, column: 1 });

  // Compiler state (scoped per file ID so switching tabs or starting new runs never shows stale metrics)
  const [compilerTab, setCompilerTab] = useState<CompilerTab>('output');
  const [stdin, setStdin] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const executionCoordinatorRef = useRef(createExecutionCoordinator());
  const debugCoordinatorRef = useRef(createExecutionCoordinator());
  const [compilerResultsByFile, setCompilerResultsByFile] = useState<
    Record<string, CompilerRunResult>
  >({});
  const [isDebugging, setIsDebugging] = useState(false);
  const [breakpointsByFile, setBreakpointsByFile] = useState<Record<string, number[]>>({});
  const [breakpointErrorByFile, setBreakpointErrorByFile] = useState<
    Record<string, string | null>
  >({});
  const [debugResultsByFile, setDebugResultsByFile] = useState<
    Record<string, DebugSessionResult>
  >({});
  const [selectedDebugStepByFile, setSelectedDebugStepByFile] = useState<Record<string, number>>(
    {}
  );

  useEffect(() => {
    const coordinator = executionCoordinatorRef.current;
    const debugCoordinator = debugCoordinatorRef.current;
    return () => {
      coordinator.dispose();
      debugCoordinator.dispose();
    };
  }, []);

  // Bottom dock state
  const [bottomDockTab, setBottomDockTab] = useState<BottomDockTab>('terminal');
  const [consoleLogs, setConsoleLogs] = useState<ConsoleLogEntry[]>([
    {
      id: 'log-init',
      timestamp: nowTimeLabel(),
      level: 'info',
      source: 'ide',
      message: compilerService.isCompilerEngineConfigured()
        ? `Monaco Workspace ready (Compiler API: ${compilerService.getCompilerEngineUrl()}).`
        : 'Monaco Workspace initialized (offline local compiler adapter active).',
    },
  ]);
  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>([
    {
      id: 'term-welcome',
      kind: 'output',
      text: "CodeSpacce Local CLI (simulated workspace shell — OS PTY requires backend WebSocket service). Type 'help' for commands.",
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

  const { permissions, refreshPermissions } = useProjectPermissions({
    projectId: activeProject?.id ?? projectIdParam,
    projectSource: activeProject?.source,
    currentUserId: authUser?.id,
    accessToken,
  });

  const {
    files,
    folders,
    openTabs,
    activeFile,
    activeFileId,
    selectedLanguageId,
    isRemoteLoading,
    remoteLoadError,
    reloadRemoteFiles,
    saveStatus,
    isWorkspaceLoading,
    workspaceLoadError,
    retryWorkspaceLoad,
    isBackendProjectMode,
    cloudSync,
    retrySync,
    canReopenClosedTab,
    pendingDiscard,
    openFile,
    selectLanguage,
    createFile,
    createFolder,
    renameFile,
    moveFile,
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
    uploadFiles,
    downloadActiveFile,
    isExportingZip,
    exportProjectZip,
    exportFolderZip,
    fileConflictsById,
    reloadingConflictFileId,
    reloadFileFromServer,
    dismissFileConflict,
  } = useWorkspaceFiles({
    projectId: activeProject?.id ?? projectIdParam,
    projectName: activeProject?.name,
    initialLanguageId: activeProject?.languageId,
    permissions,
    onLog: appendConsoleLog,
    onNotify: notifyMessage,
  });

  const compilerResult = activeFileId ? (compilerResultsByFile[activeFileId] ?? null) : null;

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
    const affectedFiles = files.filter((f) => {
      const numericId =
        typeof f.folderId === 'number'
          ? f.folderId
          : typeof f.folderId === 'string' && /^\d+$/.test(f.folderId)
            ? Number(f.folderId)
            : null;
      return numericId != null && allIds.has(numericId);
    });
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
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [uploadTargetFolderId, setUploadTargetFolderId] = useState<string | null>(null);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isGitHubModalOpen, setIsGitHubModalOpen] = useState(false);
  const [isCollabStatusOpen, setIsCollabStatusOpen] = useState(false);
  const [isLoadingSharing, setIsLoadingSharing] = useState(false);
  const [isInvitingMember, setIsInvitingMember] = useState(false);
  const [mutatingMemberUserId, setMutatingMemberUserId] = useState<number | null>(null);
  const [collaboratorFeedback, setCollaboratorFeedback] =
    useState<CollaboratorActionFeedback | null>(null);
  const [isCreatingShareLink, setIsCreatingShareLink] = useState(false);
  const [revokingLinkId, setRevokingLinkId] = useState<number | null>(null);
  const [createdShareLink, setCreatedShareLink] = useState<CreatedShareLinkResult | null>(null);
  const [shareLinkFeedback, setShareLinkFeedback] = useState<ShareLinkActionFeedback | null>(null);
  const [sharingOverview, setSharingOverview] = useState<ProjectSharingOverview | null>(null);
  const shareLoadRequestIdRef = useRef(0);
  const isInvitingMemberRef = useRef(false);
  const mutatingMemberRef = useRef<number | null>(null);
  const isCreatingShareLinkRef = useRef(false);
  const revokingLinkIdRef = useRef<number | null>(null);
  const [renameTargetFile, setRenameTargetFile] = useState<WorkspaceFile | null>(null);
  const [isSaveAsOpen, setIsSaveAsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isProjectsSwitcherOpen, setIsProjectsSwitcherOpen] = useState(false);
  const [switcherProjects, setSwitcherProjects] = useState<DashboardProject[]>([]);
  const [isSwitcherLoading, setIsSwitcherLoading] = useState(false);
  const [switcherError, setSwitcherError] = useState<string | null>(null);

  const [notifications, setNotifications] = useState<WorkspaceNotification[]>([]);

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

      const currentPos = drag.type === 'terminal' ? event.clientY : event.clientX;
      const nextSize = computePointerResizeSize(
        drag.type,
        drag.startSize,
        drag.startPos,
        currentPos
      );
      const prefKey = PANEL_SIZE_BOUNDS[drag.type].preferenceKey;
      setPreferences((prev) => ({
        ...prev,
        [prefKey]: nextSize,
      }));
    };

    const handlePointerUp = () => {
      if (dragStateRef.current) {
        dragStateRef.current = null;
        setDraggingHandle(null);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, []);

  const startResize = (
    type: ResizablePanelId,
    clientPos: number,
    startSize: number
  ) => {
    dragStateRef.current = { type, startPos: clientPos, startSize };
    setDraggingHandle(type);
  };

  const handleResizeSeparatorKeyDown = (
    panel: ResizablePanelId,
    currentSize: number,
    event: React.KeyboardEvent<HTMLDivElement>
  ) => {
    const nextSize = resolveSeparatorKeyResize(panel, currentSize, event.key, event.shiftKey);
    if (nextSize === null) return;
    event.preventDefault();
    const prefKey = PANEL_SIZE_BOUNDS[panel].preferenceKey;
    setPreferences((prev) => ({
      ...prev,
      [prefKey]: nextSize,
    }));
  };

  const resetPanelSize = (panel: ResizablePanelId) => {
    const { preferenceKey, defaultSize } = PANEL_SIZE_BOUNDS[panel];
    setPreferences((prev) => ({
      ...prev,
      [preferenceKey]: defaultSize,
    }));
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

  const collaborationStatus = useMemo(
    () =>
      assessCollaborationStatus({
        projectId: activeProject?.id ?? projectIdParam,
        permissions,
        activeConflictCount: Object.keys(fileConflictsById).length,
      }),
    [activeProject?.id, projectIdParam, permissions, fileConflictsById]
  );

  const activeFileConflict = activeFileId ? (fileConflictsById[activeFileId] ?? null) : null;

  useEffect(() => {
    if (!permissions.canCreateFiles) setIsNewFileOpen(false);
    if (!permissions.canCreateFolders) setNewFolderParentId(undefined);
    if (!permissions.canUploadFiles) setIsUploadModalOpen(false);
    if (!permissions.canRenameFiles) setRenameTargetFile(null);
    if (!permissions.canMoveFiles) setMoveTargetFile(null);
    if (!permissions.canSaveFiles || !permissions.canCreateFiles) setIsSaveAsOpen(false);
  }, [
    permissions.canCreateFiles,
    permissions.canCreateFolders,
    permissions.canUploadFiles,
    permissions.canRenameFiles,
    permissions.canMoveFiles,
    permissions.canSaveFiles,
  ]);

  const warnBlockedAction = useCallback(
    (actionDescription: string) => {
      const msg = getPermissionBlockedMessage(permissions, actionDescription);
      appendConsoleLog('warn', 'permissions', msg);
      notify({ variant: 'warning', message: msg });
    },
    [permissions, appendConsoleLog, notify]
  );

  const openNewFileModal = useCallback(() => {
    if (!permissions.canCreateFiles) {
      warnBlockedAction('create files');
      return;
    }
    setIsNewFileOpen(true);
  }, [permissions.canCreateFiles, warnBlockedAction]);

  const openRenameFileModal = useCallback(
    (file: WorkspaceFile) => {
      if (!permissions.canRenameFiles) {
        warnBlockedAction('rename files');
        return;
      }
      setRenameTargetFile(file);
    },
    [permissions.canRenameFiles, warnBlockedAction]
  );

  const openMoveFileModal = useCallback(
    (file: WorkspaceFile) => {
      if (!permissions.canMoveFiles) {
        warnBlockedAction('move files');
        return;
      }
      setMoveTargetFile(file);
    },
    [permissions.canMoveFiles, warnBlockedAction]
  );

  const openSaveAsModal = useCallback(() => {
    if (!permissions.canSaveFiles || !permissions.canCreateFiles) {
      warnBlockedAction('save new file copies');
      return;
    }
    if (activeFile) setIsSaveAsOpen(true);
  }, [permissions.canSaveFiles, permissions.canCreateFiles, activeFile, warnBlockedAction]);

  const triggerLocalFilePicker = useCallback(() => {
    if (!permissions.canCreateFiles) {
      warnBlockedAction('import local files');
      return;
    }
    fileInputRef.current?.click();
  }, [permissions.canCreateFiles, warnBlockedAction]);

  const handleLocalFileSelected = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!permissions.canCreateFiles) {
      warnBlockedAction('import local files');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      openLocalFile(file.name, content).then((opened) => {
        if (opened) {
          setMobileView('editor');
        }
      });
    };
    reader.readAsText(file);
  };

  const handleFormatCode = useCallback(async () => {
    if (!permissions.canFormatCode) {
      warnBlockedAction('format code');
      return;
    }
    if (!activeFile) {
      notify({ variant: 'warning', message: 'Open a file before formatting.' });
      return;
    }

    try {
      if (MONACO_WORKER_FORMAT_LANGUAGES.has(activeFile.languageId)) {
        const formattedByMonaco = await editorRef.current?.formatDocument();
        if (formattedByMonaco) {
          appendConsoleLog(
            'info',
            'editor',
            `Formatted ${activeFile.name} using Monaco's built-in ${activeFile.languageId.toUpperCase()} language formatter.`
          );
          notify({
            variant: 'success',
            message: `Formatted ${activeFile.name} with Monaco ${activeFile.languageId.toUpperCase()} formatter.`,
          });
          return;
        }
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

      if (localOutcome.status === 'partial') {
        appendConsoleLog('warn', 'editor', `${activeFile.name}: ${localOutcome.message}`);
        notify({
          variant: 'warning',
          message: localOutcome.message,
        });
        return;
      }

      appendConsoleLog('info', 'editor', `${activeFile.name}: ${localOutcome.message}`);
      notify({
        variant: 'info',
        message: localOutcome.changed
          ? localOutcome.message
          : `${activeFile.name} is already indented. (${localOutcome.missingTool} backend formatter unavailable)`,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : `Unable to format ${activeFile.name}.`;
      appendConsoleLog('error', 'editor', message);
      notify({ variant: 'error', message });
    }
  }, [activeFile, preferences.editorSettings.tabSize, appendConsoleLog, notify]);

  const handleRunCode = useCallback(async () => {
    if (!activeFile || isDebugging) return;
    if (activeFile.contentLoaded === false) {
      notify({
        variant: 'warning',
        message: `Wait for ${activeFile.name} to finish loading before running.`,
      });
      return;
    }
    const started = executionCoordinatorRef.current.begin(activeFile.id);
    if (!started) return;
    const { executionId, signal } = started;
    const targetFile = activeFile;
    setIsRunning(true);
    setIsStopping(false);
    setCompilerResultsByFile((prev) => clearFileExecutionResult(prev, targetFile.id));
    clearCompilerProblems(targetFile.id);
    setPreferences((prev) => ({ ...prev, isCompilerCollapsed: false }));
    appendConsoleLog(
      'info',
      'compiler',
      `Running ${targetFile.name} (${targetFile.compilerVersion})...`
    );

    const useProxy = Boolean(isApiConfigured() && accessToken);
    const resolvedProjectIdStr = activeProject?.id ?? projectIdParam;
    const numericProjectId =
      resolvedProjectIdStr && /^\d+$/.test(resolvedProjectIdStr)
        ? Number.parseInt(resolvedProjectIdStr, 10)
        : undefined;

    try {
      const result = await compilerService.execute(targetFile, stdin, {
        signal,
        accessToken,
        projectId: numericProjectId,
      });
      if (!executionCoordinatorRef.current.isCurrent(executionId)) {
        return;
      }
      setCompilerResultsByFile((prev) => setFileExecutionResult(prev, targetFile.id, result));
      syncCompilerProblems(targetFile.id, result.problems);

      if (result.executionStatus === 'cancelled') {
        setCompilerTab('output');
        appendConsoleLog('warn', 'compiler', result.stderr || CLIENT_CANCELLED_NOTICE);
      } else if (result.status === 'error') {
        setCompilerTab('errors');
        const diagnostic =
          result.compileOutput?.trim() || result.stderr.trim() || 'Execution failed.';
        appendConsoleLog('error', 'compiler', diagnostic);
      } else {
        setCompilerTab('output');
        const timingNote =
          result.durationMs !== null ? ` in ${result.durationMs} ms` : '';
        const memoryNote =
          typeof result.memoryKb === 'number' ? `, ${formatMemoryValue(result.memoryKb)}` : '';
        appendConsoleLog(
          'info',
          'compiler',
          `Execution finished${timingNote}${memoryNote} (${result.executionSource}).`
        );
        dashboardService.appendActivity({
          type: 'code_executed',
          projectId: resolvedProjectIdStr ?? undefined,
          projectName: activeProject?.name ?? targetFile.name,
          languageId: targetFile.languageId,
          summary: `Executed ${targetFile.name} (${targetFile.compilerVersion})`,
        });
      }
    } catch (error) {
      if (!executionCoordinatorRef.current.isCurrent(executionId)) {
        return;
      }
      const fallback = mapCompilerClientError(error, targetFile, { viaProxy: useProxy });
      syncCompilerProblems(targetFile.id, fallback.problems);
      setCompilerResultsByFile((prev) => setFileExecutionResult(prev, targetFile.id, fallback));
      setCompilerTab(fallback.executionStatus === 'cancelled' ? 'output' : 'errors');
      appendConsoleLog(
        fallback.executionStatus === 'cancelled' ? 'warn' : 'error',
        'compiler',
        fallback.stderr || 'Compiler error.'
      );
    } finally {
      if (executionCoordinatorRef.current.finish(executionId)) {
        setIsRunning(false);
        setIsStopping(false);
      }
    }
  }, [
    activeFile,
    activeProject?.id,
    projectIdParam,
    accessToken,
    isDebugging,
    stdin,
    appendConsoleLog,
    clearCompilerProblems,
    syncCompilerProblems,
  ]);

  const handleStopCode = useCallback(() => {
    const stopOutcome = executionCoordinatorRef.current.cancel();
    if (!stopOutcome.cancelled) {
      return;
    }

    setIsRunning(false);
    setIsStopping(false);
    const targetFileId = stopOutcome.targetFileId ?? activeFileId;
    const targetFile = files.find((file) => file.id === targetFileId) ?? activeFile;
    if (targetFile) {
      clearCompilerProblems(targetFile.id);
      setCompilerResultsByFile((prev) =>
        setFileExecutionResult(
          prev,
          targetFile.id,
          createCancelledCompilerResult(targetFile, CLIENT_CANCELLED_NOTICE)
        )
      );
    }
    setCompilerTab('output');
    appendConsoleLog('warn', 'compiler', CLIENT_CANCELLED_NOTICE);
  }, [activeFile, activeFileId, appendConsoleLog, clearCompilerProblems, files]);

  const handleToggleBreakpoint = useCallback(
    (line: number) => {
      if (!activeFile || !isDebugSupportedLanguage(activeFile.languageId)) {
        return;
      }
      const lineCount = activeFile.content.split(/\r\n|\r|\n/).length;
      const existing = breakpointsByFile[activeFile.id] ?? [];
      const next = toggleBreakpointLine(existing, line, lineCount);
      setBreakpointErrorByFile((prev) => ({
        ...prev,
        [activeFile.id]: next.error ?? null,
      }));
      if (!next.error) {
        setBreakpointsByFile((prev) => ({
          ...prev,
          [activeFile.id]: next.breakpoints,
        }));
      }
    },
    [activeFile, breakpointsByFile]
  );

  const handleClearBreakpoints = useCallback(() => {
    if (!activeFile) return;
    setBreakpointsByFile((prev) => ({ ...prev, [activeFile.id]: [] }));
    setBreakpointErrorByFile((prev) => ({ ...prev, [activeFile.id]: null }));
  }, [activeFile]);

  const handleDebugCode = useCallback(async () => {
    if (!activeFile || isRunning) return;
    if (activeFile.contentLoaded === false) {
      notify({
        variant: 'warning',
        message: `Wait for ${activeFile.name} to finish loading before debugging.`,
      });
      return;
    }
    if (!debuggerService.isLanguageSupported(activeFile.languageId)) {
      notify({
        variant: 'info',
        message: 'Sandboxed debugging is currently supported for Python files only.',
      });
      return;
    }

    const started = debugCoordinatorRef.current.begin(activeFile.id);
    if (!started) return;
    const { executionId: debugId, signal } = started;
    const targetFile = activeFile;

    const normalized = normalizeBreakpointsForContent(
      breakpointsByFile[targetFile.id] ?? [],
      targetFile.content
    );
    if (normalized.removedLines.length > 0) {
      setBreakpointsByFile((prev) => ({
        ...prev,
        [targetFile.id]: normalized.breakpoints,
      }));
    }
    setBreakpointErrorByFile((prev) => ({ ...prev, [targetFile.id]: null }));

    setIsDebugging(true);
    setDebugResultsByFile((prev) => clearFileDebugResult(prev, targetFile.id));
    setSelectedDebugStepByFile((prev) => ({ ...prev, [targetFile.id]: 0 }));
    setCompilerTab('debug');
    setPreferences((prev) => ({ ...prev, isCompilerCollapsed: false }));
    appendConsoleLog(
      'info',
      'debugger',
      `Debugging ${targetFile.name} with ${normalized.breakpoints.length} breakpoint(s)...`
    );

    try {
      const resolvedProjectIdStr = activeProject?.id ?? projectIdParam;
      const numericProjectId =
        resolvedProjectIdStr && /^\d+$/.test(resolvedProjectIdStr)
          ? Number.parseInt(resolvedProjectIdStr, 10)
          : undefined;
      const result = await debuggerService.runDebugSession(
        targetFile,
        normalized.breakpoints,
        stdin,
        {
          signal,
          accessToken,
          projectId: numericProjectId,
        }
      );
      if (!debugCoordinatorRef.current.isCurrent(debugId)) {
        return;
      }

      setDebugResultsByFile((prev) => setFileDebugResult(prev, targetFile.id, result));
      setSelectedDebugStepByFile((prev) => ({ ...prev, [targetFile.id]: 0 }));

      if (result.events.length > 0) {
        editorRef.current?.revealPosition(result.events[0].line, 1);
      }

      if (result.status === 'success') {
        const timingNote = result.durationMs !== null ? ` in ${result.durationMs} ms` : '';
        appendConsoleLog(
          'info',
          'debugger',
          `Debug session finished${timingNote} (${result.events.length} trace events).`
        );
      } else if (result.executionStatus === 'endpoint_unavailable') {
        appendConsoleLog('warn', 'debugger', result.stderr);
      } else {
        appendConsoleLog('error', 'debugger', result.stderr || 'Debugger session failed.');
      }
    } finally {
      if (debugCoordinatorRef.current.finish(debugId)) {
        setIsDebugging(false);
      }
    }
  }, [activeFile, activeProject?.id, projectIdParam, accessToken, appendConsoleLog, breakpointsByFile, isRunning, notify, stdin]);

  const handleSelectDebugStep = useCallback(
    (stepIndex: number) => {
      if (!activeFile) return;
      const debugResult = debugResultsByFile[activeFile.id];
      if (!debugResult || debugResult.events.length === 0) return;
      const bounded = Math.min(Math.max(0, stepIndex), debugResult.events.length - 1);
      setSelectedDebugStepByFile((prev) => ({ ...prev, [activeFile.id]: bounded }));
      const evt = debugResult.events[bounded];
      if (evt) {
        editorRef.current?.revealPosition(evt.line, 1);
      }
    },
    [activeFile, debugResultsByFile]
  );

  // Clean up stale debug & execution metric state on file deletion or switching off Python
  useEffect(() => {
    const validIds = new Set(files.map((f) => f.id));
    setCompilerResultsByFile((prev) => pruneCompilerResultsByFileIds(prev, validIds));
    setBreakpointsByFile((prev) => pruneDebugMapByFileIds(prev, validIds));
    setBreakpointErrorByFile((prev) => pruneDebugMapByFileIds(prev, validIds));
    setDebugResultsByFile((prev) => pruneDebugMapByFileIds(prev, validIds));
    setSelectedDebugStepByFile((prev) => pruneDebugMapByFileIds(prev, validIds));
  }, [files]);

  useEffect(() => {
    if (compilerTab === 'input' && (activeFile?.languageId === 'html' || activeFile?.languageId === 'css')) {
      setCompilerTab('output');
    }
    if (compilerTab === 'debug' && (!activeFile || !isDebugSupportedLanguage(activeFile.languageId))) {
      setCompilerTab('output');
    }
  }, [activeFile, compilerTab]);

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
          'Available workspace commands: help, ls, pwd, lang, project, whoami, env, run, status, clear';
      } else if (lower === 'ls') {
        responseText = files.length
          ? files.map((f) => (f.id === activeFileId ? `* ${f.name}` : `  ${f.name}`)).join('\n')
          : '(no files in workspace)';
      } else if (lower === 'pwd') {
        responseText = projectIdParam ? `/workspace/projects/${projectIdParam}` : '/workspace/scratchpad';
      } else if (lower === 'lang') {
        responseText = activeFile
          ? `${getLanguageById(activeFile.languageId).name} — ${activeFile.compilerVersion}`
          : 'No active file';
      } else if (lower === 'project') {
        responseText = activeProject
          ? `${activeProject.name} (ID: ${activeProject.id}, source: ${activeProject.source ?? 'local'})`
          : projectIdParam
            ? `Project #${projectIdParam}`
            : 'Quick Scratchpad (browser local storage)';
      } else if (lower === 'whoami') {
        responseText = sessionUser?.email
          ? `${sessionUser.fullName ?? 'Developer'} <${sessionUser.email}>`
          : 'Guest local session';
      } else if (lower === 'env') {
        responseText = `Backend API: ${isApiConfigured() ? 'configured' : 'unset'} | Compiler API: ${
          compilerService.isCompilerEngineConfigured()
            ? compilerService.getCompilerEngineUrl()
            : 'unset (compiler unavailable)'
        }`;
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
      activeProject,
      projectIdParam,
      sessionUser?.fullName,
      sessionUser?.email,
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
          setIsProjectsSwitcherOpen(true);
          setIsSwitcherLoading(true);
          setSwitcherError(null);
          void dashboardService
            .listProjects(accessToken, authUser?.id)
            .then((items) => setSwitcherProjects(items))
            .catch((err) =>
              setSwitcherError(err instanceof Error ? err.message : 'Unable to load projects.')
            )
            .finally(() => setIsSwitcherLoading(false));
          break;
        case 'files':
          setPreferences((prev) => ({
            ...prev,
            isEditorExpanded: false,
            isExplorerCollapsed: false,
          }));
          setMobileView('explorer');
          break;
        case 'activity':
          navigate('/activity', {
            state: {
              ...(sessionUser ? { registration: sessionUser } : {}),
              fromProjectId: activeProject?.id ?? projectIdParam ?? undefined,
            },
          });
          break;
        case 'achievements':
          navigate('/achievements', {
            state: {
              ...(sessionUser ? { registration: sessionUser } : {}),
              fromProjectId: activeProject?.id ?? projectIdParam ?? undefined,
            },
          });
          break;
      }
    },
    [navigate, sessionUser, activeProject?.id, projectIdParam, accessToken, authUser?.id]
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
        openNewFileModal();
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
          if (permissions.canEditFiles) {
            editorRef.current?.triggerReplace();
          } else {
            editorRef.current?.triggerFind();
          }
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
    openNewFileModal,
    permissions.canEditFiles,
    zoomInEditor,
    zoomOutEditor,
    resetEditorZoom,
    isCommandPaletteOpen,
    isAiOpen,
    isDesktopLayout,
    mobileView,
  ]);

  const openNewFolderModal = useCallback(
    (parentId?: number | null) => {
      if (!permissions.canCreateFolders) {
        warnBlockedAction('create folders');
        return;
      }
      setNewFolderParentId(parentId !== undefined ? parentId : selectedFolderId);
    },
    [selectedFolderId, permissions.canCreateFolders, warnBlockedAction]
  );

  const openUploadModal = useCallback(
    (targetId?: string | number | null) => {
      if (!permissions.canUploadFiles) {
        warnBlockedAction('upload files');
        return;
      }
      const resolved =
        targetId !== undefined
          ? targetId !== null
            ? String(targetId)
            : null
          : selectedFolderId !== null
            ? String(selectedFolderId)
            : null;
      setUploadTargetFolderId(resolved);
      setIsUploadModalOpen(true);
    },
    [selectedFolderId, permissions.canUploadFiles, warnBlockedAction]
  );

  const loadSharingOverview = useCallback(async () => {
    const requestId = ++shareLoadRequestIdRef.current;
    setIsLoadingSharing(true);
    try {
      const overview = await sharingService.loadProjectSharingOverview({
        projectId: activeProject?.id ?? projectIdParam,
        projectName: activeProject?.name,
        projectSource: activeProject?.source,
        projectOwnerId: activeProject?.ownerId,
        currentUserId: authUser?.id,
        accessToken,
      });
      if (shareLoadRequestIdRef.current === requestId) {
        setSharingOverview(overview);
      }
    } finally {
      if (shareLoadRequestIdRef.current === requestId) {
        setIsLoadingSharing(false);
      }
    }
  }, [
    activeProject?.id,
    activeProject?.name,
    activeProject?.source,
    activeProject?.ownerId,
    projectIdParam,
    authUser?.id,
    accessToken,
  ]);

  const openShareModal = useCallback(() => {
    setCollaboratorFeedback(null);
    setShareLinkFeedback(null);
    setCreatedShareLink(null);
    setIsInvitingMember(false);
    setMutatingMemberUserId(null);
    setIsCreatingShareLink(false);
    setRevokingLinkId(null);
    isInvitingMemberRef.current = false;
    mutatingMemberRef.current = null;
    isCreatingShareLinkRef.current = false;
    revokingLinkIdRef.current = null;
    setIsShareModalOpen(true);
    void loadSharingOverview();
  }, [loadSharingOverview]);

  const closeShareModal = useCallback(() => {
    shareLoadRequestIdRef.current += 1;
    isInvitingMemberRef.current = false;
    mutatingMemberRef.current = null;
    isCreatingShareLinkRef.current = false;
    revokingLinkIdRef.current = null;
    setIsLoadingSharing(false);
    setIsInvitingMember(false);
    setMutatingMemberUserId(null);
    setIsCreatingShareLink(false);
    setRevokingLinkId(null);
    setCollaboratorFeedback(null);
    setShareLinkFeedback(null);
    setCreatedShareLink(null);
    setIsShareModalOpen(false);
  }, []);

  const handleCreateShareLink = useCallback(
    async (input: CreateShareLinkInput): Promise<CreatedShareLinkResult | null> => {
      if (isCreatingShareLinkRef.current || revokingLinkIdRef.current !== null) {
        return null;
      }
      if (
        !permissions.canManageShareLinks ||
        !canManageShareLinks(sharingOverview, permissions) ||
        !sharingOverview?.projectId ||
        !accessToken
      ) {
        const msg = 'Only the confirmed project owner can generate share links.';
        setShareLinkFeedback({
          type: 'error',
          message: msg,
          error: { kind: 'forbidden', statusCode: 403, message: msg, canRetry: false },
        });
        return null;
      }

      const sessionToken = shareLoadRequestIdRef.current;
      isCreatingShareLinkRef.current = true;
      setIsCreatingShareLink(true);
      setShareLinkFeedback(null);

      try {
        const result = await sharingService.createProjectShareLink(
          sharingOverview.projectId,
          input
        );
        if (shareLoadRequestIdRef.current !== sessionToken) return null;

        setSharingOverview((prev) =>
          prev
            ? {
                ...prev,
                shareLinks: {
                  ...prev.shareLinks,
                  items: upsertShareLinkInList(prev.shareLinks.items, result.link),
                },
              }
            : prev
        );
        setCreatedShareLink(result);
        const successMsg = result.shareUrl
          ? `Created ${result.link.permission} share link #${result.link.id}.`
          : `Created ${result.link.permission} share link #${result.link.id} (one-time token issued).`;
        setShareLinkFeedback({ type: 'success', message: successMsg });
        notify({ variant: 'success', message: successMsg });
        return result;
      } catch (error) {
        if (shareLoadRequestIdRef.current !== sessionToken) return null;
        const classified = classifySharingError(error, 'share link creation');
        const safeMessage = sanitizeShareLinkErrorMessage(classified.message);
        setShareLinkFeedback({
          type: 'error',
          message: safeMessage,
          error: { ...classified, message: safeMessage },
        });
        notify({ variant: 'error', message: safeMessage });
        return null;
      } finally {
        if (shareLoadRequestIdRef.current === sessionToken) {
          isCreatingShareLinkRef.current = false;
          setIsCreatingShareLink(false);
        }
      }
    },
    [sharingOverview, accessToken, notify, permissions]
  );

  const handleRevokeShareLink = useCallback(
    async (linkId: number): Promise<boolean> => {
      if (isCreatingShareLinkRef.current || revokingLinkIdRef.current !== null) {
        return false;
      }
      if (
        !permissions.canManageShareLinks ||
        !canManageShareLinks(sharingOverview, permissions) ||
        !sharingOverview?.projectId ||
        !accessToken
      ) {
        const msg = 'Only the confirmed project owner can revoke share links.';
        setShareLinkFeedback({
          type: 'error',
          message: msg,
          error: { kind: 'forbidden', statusCode: 403, message: msg, canRetry: false },
        });
        return false;
      }

      const sessionToken = shareLoadRequestIdRef.current;
      revokingLinkIdRef.current = linkId;
      setRevokingLinkId(linkId);
      setShareLinkFeedback(null);

      try {
        const revoked = await sharingService.revokeProjectShareLink(
          sharingOverview.projectId,
          linkId
        );
        if (shareLoadRequestIdRef.current !== sessionToken) return false;

        setSharingOverview((prev) =>
          prev
            ? {
                ...prev,
                shareLinks: {
                  ...prev.shareLinks,
                  items: upsertShareLinkInList(prev.shareLinks.items, revoked),
                },
              }
            : prev
        );
        setCreatedShareLink((prev) => (prev && prev.link.id === linkId ? null : prev));
        const successMsg = `Share link #${linkId} revoked.`;
        setShareLinkFeedback({ type: 'success', message: successMsg });
        notify({ variant: 'info', message: successMsg });
        return true;
      } catch (error) {
        if (shareLoadRequestIdRef.current !== sessionToken) return false;
        const classified = classifySharingError(error, 'share link revocation');
        setShareLinkFeedback({
          type: 'error',
          message: classified.message,
          error: classified,
        });
        notify({ variant: 'error', message: classified.message });
        return false;
      } finally {
        if (shareLoadRequestIdRef.current === sessionToken) {
          revokingLinkIdRef.current = null;
          setRevokingLinkId(null);
        }
      }
    },
    [sharingOverview, accessToken, notify, permissions]
  );

  const handleInviteCollaborator = useCallback(
    async (input: InviteCollaboratorInput): Promise<boolean> => {
      if (isInvitingMemberRef.current || mutatingMemberRef.current !== null) {
        return false;
      }
      if (
        !permissions.canManageCollaborators ||
        !canManageCollaborators(sharingOverview) ||
        !sharingOverview?.projectId ||
        !accessToken
      ) {
        const msg = 'Only the confirmed project owner can invite collaborators.';
        setCollaboratorFeedback({
          type: 'error',
          message: msg,
          error: { kind: 'forbidden', statusCode: 403, message: msg, canRetry: false },
        });
        return false;
      }

      const sessionToken = shareLoadRequestIdRef.current;
      isInvitingMemberRef.current = true;
      setIsInvitingMember(true);
      setCollaboratorFeedback(null);

      try {
        const invited = await sharingService.inviteProjectMember(sharingOverview.projectId, input);
        if (shareLoadRequestIdRef.current !== sessionToken) return false;

        setSharingOverview((prev) =>
          prev
            ? {
                ...prev,
                members: {
                  ...prev.members,
                  items: upsertCollaboratorInList(prev.members.items, invited),
                },
              }
            : prev
        );
        const identity =
          invited.userEmail || invited.userName || `User #${invited.userId}`;
        const successMsg = `Invited ${identity} as ${invited.role}.`;
        setCollaboratorFeedback({ type: 'success', message: successMsg });
        notify({ variant: 'success', message: successMsg });
        return true;
      } catch (error) {
        if (shareLoadRequestIdRef.current !== sessionToken) return false;
        const classified = classifySharingError(error, 'collaborator invitation');
        setCollaboratorFeedback({
          type: 'error',
          message: classified.message,
          error: classified,
        });
        notify({ variant: 'error', message: classified.message });
        return false;
      } finally {
        if (shareLoadRequestIdRef.current === sessionToken) {
          isInvitingMemberRef.current = false;
          setIsInvitingMember(false);
        }
      }
    },
    [sharingOverview, accessToken, notify, permissions.canManageCollaborators]
  );

  const handleUpdateCollaboratorRole = useCallback(
    async (userId: number, role: CollaboratorRole): Promise<boolean> => {
      if (isInvitingMemberRef.current || mutatingMemberRef.current !== null) {
        return false;
      }
      if (
        !permissions.canManageCollaborators ||
        !canManageCollaborators(sharingOverview) ||
        !sharingOverview?.projectId ||
        !accessToken
      ) {
        const msg = 'Only the confirmed project owner can update collaborator roles.';
        setCollaboratorFeedback({
          type: 'error',
          message: msg,
          error: { kind: 'forbidden', statusCode: 403, message: msg, canRetry: false },
        });
        return false;
      }

      const sessionToken = shareLoadRequestIdRef.current;
      mutatingMemberRef.current = userId;
      setMutatingMemberUserId(userId);
      setCollaboratorFeedback(null);

      try {
        const updated = await sharingService.updateProjectMemberRole(
          sharingOverview.projectId,
          userId,
          role
        );
        if (shareLoadRequestIdRef.current !== sessionToken) return false;

        setSharingOverview((prev) =>
          prev
            ? {
                ...prev,
                members: {
                  ...prev.members,
                  items: upsertCollaboratorInList(prev.members.items, updated),
                },
              }
            : prev
        );
        const identity =
          updated.userEmail || updated.userName || `User #${updated.userId}`;
        const successMsg = `Updated role for ${identity} to ${updated.role}.`;
        setCollaboratorFeedback({ type: 'success', message: successMsg });
        notify({ variant: 'success', message: successMsg });
        return true;
      } catch (error) {
        if (shareLoadRequestIdRef.current !== sessionToken) return false;
        const classified = classifySharingError(error, 'collaborator role update');
        setCollaboratorFeedback({
          type: 'error',
          message: classified.message,
          error: classified,
        });
        notify({ variant: 'error', message: classified.message });
        return false;
      } finally {
        if (shareLoadRequestIdRef.current === sessionToken) {
          mutatingMemberRef.current = null;
          setMutatingMemberUserId(null);
        }
      }
    },
    [sharingOverview, accessToken, notify, permissions.canManageCollaborators]
  );

  const handleRemoveCollaborator = useCallback(
    async (userId: number): Promise<boolean> => {
      if (isInvitingMemberRef.current || mutatingMemberRef.current !== null) {
        return false;
      }
      if (
        !permissions.canManageCollaborators ||
        !canManageCollaborators(sharingOverview) ||
        !sharingOverview?.projectId ||
        !accessToken
      ) {
        const msg = 'Only the confirmed project owner can remove collaborators.';
        setCollaboratorFeedback({
          type: 'error',
          message: msg,
          error: { kind: 'forbidden', statusCode: 403, message: msg, canRetry: false },
        });
        return false;
      }

      const sessionToken = shareLoadRequestIdRef.current;
      mutatingMemberRef.current = userId;
      setMutatingMemberUserId(userId);
      setCollaboratorFeedback(null);

      try {
        await sharingService.removeProjectMember(sharingOverview.projectId, userId);
        if (shareLoadRequestIdRef.current !== sessionToken) return false;

        setSharingOverview((prev) =>
          prev
            ? {
                ...prev,
                members: {
                  ...prev.members,
                  items: prev.members.items.filter((m) => m.userId !== userId),
                },
              }
            : prev
        );
        const successMsg = 'Collaborator access removed.';
        setCollaboratorFeedback({ type: 'success', message: successMsg });
        notify({ variant: 'info', message: successMsg });
        return true;
      } catch (error) {
        if (shareLoadRequestIdRef.current !== sessionToken) return false;
        const classified = classifySharingError(error, 'collaborator removal');
        setCollaboratorFeedback({
          type: 'error',
          message: classified.message,
          error: classified,
        });
        notify({ variant: 'error', message: classified.message });
        return false;
      } finally {
        if (shareLoadRequestIdRef.current === sessionToken) {
          mutatingMemberRef.current = null;
          setMutatingMemberUserId(null);
        }
      }
    },
    [sharingOverview, accessToken, notify, permissions.canManageCollaborators]
  );

  const commandPaletteItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [
      {
        id: 'cmd-run',
        label: 'Run Active File',
        category: 'Compiler',
        shortcut: 'Ctrl+Enter',
        icon: <Play className="h-3.5 w-3.5" />,
        action: () => void handleRunCode(),
      },
      ...(activeFile && isDebugSupportedLanguage(activeFile.languageId)
        ? [
            {
              id: 'cmd-debug',
              label: 'Debug Active Python File',
              category: 'Compiler',
              icon: <Bug className="h-3.5 w-3.5" />,
              action: () => void handleDebugCode(),
            },
          ]
        : []),
      ...(isRunning
        ? [
            {
              id: 'cmd-stop',
              label: 'Stop Active Execution (Client Abort)',
              category: 'Compiler',
              icon: <Square className="h-3.5 w-3.5" />,
              action: handleStopCode,
            },
          ]
        : []),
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
        action: openNewFileModal,
      },
      {
        id: 'cmd-new-folder',
        label: 'New Folder',
        category: 'File',
        icon: <FolderPlus className="h-3.5 w-3.5" />,
        action: () => openNewFolderModal(),
      },
      {
        id: 'cmd-rename',
        label: 'Rename Active File',
        category: 'File',
        icon: <Code2 className="h-3.5 w-3.5" />,
        action: () => {
          if (activeFile) openRenameFileModal(activeFile);
        },
      },
      {
        id: 'cmd-move-file',
        label: 'Move Active File to Folder',
        category: 'File',
        icon: <FolderInput className="h-3.5 w-3.5" />,
        action: () => {
          if (activeFile) openMoveFileModal(activeFile);
        },
      },
      {
        id: 'cmd-open',
        label: 'Open Local File...',
        category: 'File',
        icon: <FolderOpen className="h-3.5 w-3.5" />,
        action: triggerLocalFilePicker,
      },
      {
        id: 'cmd-upload-files',
        label: 'Upload Files...',
        category: 'File',
        icon: <Upload className="h-3.5 w-3.5" />,
        action: () => openUploadModal(),
      },
      {
        id: 'cmd-export-zip',
        label: 'Download Project as ZIP',
        category: 'File',
        icon: <Archive className="h-3.5 w-3.5" />,
        action: () => void exportProjectZip(),
      },
      {
        id: 'cmd-share-project',
        label: 'Share Project...',
        category: 'Project',
        icon: <Share2 className="h-3.5 w-3.5" />,
        action: openShareModal,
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
    ];
    return filterPaletteCommandsByPermissions(items, permissions);
  }, [
    handleRunCode,
    handleDebugCode,
    handleStopCode,
    isRunning,
    saveFile,
    saveAllFiles,
    openNewFileModal,
    openNewFolderModal,
    openRenameFileModal,
    openMoveFileModal,
    triggerLocalFilePicker,
    openUploadModal,
    exportProjectZip,
    openShareModal,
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
    permissions,
  ]);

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
        canCreateFiles={permissions.canCreateFiles}
        canRenameFiles={permissions.canRenameFiles}
        readOnlyReason={permissions.indicator.bannerTitle ?? undefined}
        onSelectTab={handleSelectFile}
        onCloseTab={requestCloseTab}
        onRenameTab={openRenameFileModal}
        onReopenClosedTab={reopenClosedTab}
        onNewFile={openNewFileModal}
      />

      <EditorToolbar
        activeFile={activeFile}
        fontSize={preferences.editorSettings.fontSize}
        isRunning={isRunning}
        isStopping={isStopping}
        isDebugging={isDebugging}
        isEditorExpanded={preferences.isEditorExpanded}
        isExplorerCollapsed={preferences.isExplorerCollapsed}
        isCompilerCollapsed={preferences.isCompilerCollapsed}
        isMinimapEnabled={preferences.editorSettings.minimap}
        isSplitView={preferences.isSplitView}
        canEditFiles={permissions.canEditFiles}
        canFormatCode={permissions.canFormatCode}
        canChangeCompilerVersion={permissions.canChangeCompilerVersion}
        readOnlyReason={permissions.indicator.bannerTitle ?? undefined}
        onChangeCompilerVersion={updateFileCompiler}
        onRun={() => {
          void handleRunCode();
          if (mobileMode) setMobileView('compiler');
        }}
        onStop={handleStopCode}
        onDebug={() => {
          void handleDebugCode();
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

      <EditorPermissionBanner permissions={permissions} onRetryRole={refreshPermissions} />

      <FileConflictBanner
        conflict={activeFileConflict}
        isReloading={
          activeFileConflict !== null && reloadingConflictFileId === activeFileConflict.fileId
        }
        onReloadFromServer={(fileId) => void reloadFileFromServer(fileId)}
        onDismiss={dismissFileConflict}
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
              <RouteErrorBoundary compact resetKey={activeFile.id}>
                <Suspense
                  fallback={
                    <div className="flex h-full w-full items-center justify-center bg-[var(--ide-editor-bg)]">
                      <Spinner size="md" label="Loading Monaco Editor" />
                    </div>
                  }
                >
                  <MonacoCodeEditor
                    ref={editorRef}
                    fileId={activeFile.id}
                    value={activeFile.content}
                    languageId={activeFile.languageId}
                    settings={preferences.editorSettings}
                    readOnly={activeFile.contentLoaded === false || !permissions.canEditFiles}
                    enableBreakpoints={isDebugSupportedLanguage(activeFile.languageId)}
                    breakpoints={breakpointsByFile[activeFile.id] ?? []}
                    activeDebugLine={(() => {
                      if (!isDebugSupportedLanguage(activeFile.languageId)) return null;
                      const debugRes = debugResultsByFile[activeFile.id];
                      if (!debugRes || debugRes.events.length === 0) return null;
                      const idx = Math.min(
                        Math.max(0, selectedDebugStepByFile[activeFile.id] ?? 0),
                        debugRes.events.length - 1
                      );
                      return debugRes.events[idx]?.line ?? null;
                    })()}
                    onToggleBreakpoint={handleToggleBreakpoint}
                    onChange={
                      permissions.canEditFiles && activeFile.contentLoaded !== false
                        ? updateFileContent
                        : undefined
                    }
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
                </Suspense>
              </RouteErrorBoundary>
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
                  <Suspense
                    fallback={
                      <div className="flex h-full w-full items-center justify-center bg-[var(--ide-editor-bg)]">
                        <Spinner size="md" label="Loading split editor" />
                      </div>
                    }
                  >
                    <MonacoCodeEditor
                      fileId={activeFile.id}
                      value={activeFile.content}
                      languageId={activeFile.languageId}
                      settings={preferences.editorSettings}
                      readOnly
                      editorLabel="Split view code editor (Read-only)"
                      onCursorChange={() => {}}
                    />
                  </Suspense>
                </div>
              </div>
            ) : null}
          </>
        ) : isRemoteLoading ? (
          <div className="flex h-full w-full items-center justify-center p-4 sm:p-6">
            <Spinner size="md" label="Loading project files from backend" />
          </div>
        ) : remoteLoadError ? (
          <div className="flex h-full w-full items-center justify-center p-4 sm:p-6">
            <EmptyState
              icon={<FolderOpen className="h-6 w-6" />}
              title="Unable to load project files"
              description={remoteLoadError}
              action={
                <Button variant="primary" size="sm" onClick={() => void reloadRemoteFiles()}>
                  Retry
                </Button>
              }
            />
          </div>
        ) : (
          <div className="flex h-full w-full items-center justify-center p-4 sm:p-6">
            <EmptyState
              icon={<Code2 className="h-6 w-6" />}
              title="No file open"
              description={
                permissions.canCreateFiles
                  ? 'Create a new source file, pick a language, or open an existing workspace file.'
                  : permissions.indicator.bannerDescription ??
                    'Select an existing file from the Explorer to inspect it in read-only mode.'
              }
              action={
                permissions.canCreateFiles ? (
                  <>
                    <Button
                      variant="primary"
                      size="sm"
                      leftIcon={<Plus className="h-4 w-4" />}
                      onClick={openNewFileModal}
                    >
                      New File
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<FolderOpen className="h-4 w-4" />}
                      onClick={triggerLocalFilePicker}
                    >
                      Open Local File
                    </Button>
                  </>
                ) : undefined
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
        accept={UPLOAD_ACCEPT_ATTR}
        onChange={handleLocalFileSelected}
        className="hidden"
        aria-hidden="true"
      />

      {/* A. Top Navigation Bar */}
      <WorkspaceHeader
        projectName={activeProject?.name}
        activeFileName={
          activeFile
            ? resolveFileDisplayPath(
                activeFile,
                folders.map((f) => ({
                  id: String(f.id),
                  name: f.name,
                  parentFolderId: f.parent_folder_id != null ? String(f.parent_folder_id) : null,
                  path: f.name,
                  createdAt: Date.parse(f.created_at) || Date.now(),
                  updatedAt: Date.parse(f.updated_at) || Date.now(),
                }))
              )
            : 'Untitled'
        }
        saveStatus={saveStatus}
        cloudSync={cloudSync}
        preferences={preferences}
        permissions={permissions}
        isAiOpen={isDesktopLayout ? isAiOpen : mobileView === 'ai'}
        notifications={notifications}
        userDisplayName={sessionUser?.fullName}
        userEmail={sessionUser?.email}
        onOpenDashboard={() =>
          navigate('/dashboard', {
            state: sessionUser ? { registration: sessionUser } : undefined,
          })
        }
        onRetrySync={() => void retrySync()}
        onNewFile={openNewFileModal}
        onNewFolder={() => openNewFolderModal()}
        onUploadFiles={() => openUploadModal()}
        onMoveFile={() => {
          if (activeFile) openMoveFileModal(activeFile);
        }}
        canMoveFile={activeFile !== null && permissions.canMoveFiles}
        onOpenLocalFile={triggerLocalFilePicker}
        onSaveFile={() => void saveFile()}
        onSaveAllFiles={() => void saveAllFiles()}
        onSaveAsFile={openSaveAsModal}
        onReopenClosedTab={reopenClosedTab}
        canReopenClosedTab={canReopenClosedTab}
        onDownloadFile={downloadActiveFile}
        onExportProjectZip={() => void exportProjectZip()}
        isExportingZip={isExportingZip}
        onShareProject={openShareModal}
        onOpenGitHub={() => setIsGitHubModalOpen(true)}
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
      {activeProject || permissions.mode === 'cloud' ? (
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
              {activeProject?.name ?? (projectIdParam ? `Project #${projectIdParam}` : 'Workspace')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <RoleBadge permissions={permissions} compact />
            <span
              title={cloudSync.tooltip}
              className="rounded border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ide-muted)]"
            >
              {cloudSync.statusBarLabel}
            </span>
            {activeProject ? (
              <span className="rounded border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ide-muted)]">
                {getLanguageById(activeProject.languageId).name}
              </span>
            ) : null}
          </div>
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
                    folders={folders}
                    expandedFolderIds={expandedFolderIds}
                    selectedFolderId={selectedFolderId}
                    isBackendProjectMode={isBackendProjectMode}
                    activeFileId={activeFileId}
                    permissions={permissions}
                    isExportingZip={isExportingZip}
                    width={preferences.explorerWidth}
                    onSelectLanguage={handleSelectLanguage}
                    onSelectFile={handleSelectFile}
                    onRenameFile={openRenameFileModal}
                    onMoveFile={openMoveFileModal}
                    onDeleteFile={requestDeleteFile}
                    onNewFile={(folderId) => {
                      if (!permissions.canCreateFiles) {
                        warnBlockedAction('create files');
                        return;
                      }
                      setNewFileFolderId(folderId ?? null);
                      setIsNewFileOpen(true);
                    }}
                    onToggleFolder={toggleFolderExpanded}
                    onSelectFolder={setSelectedFolderId}
                    onNewFolder={(parentId) => openNewFolderModal(parentId)}
                    onRenameFolder={(folder) => {
                      if (!permissions.canRenameFiles) {
                        warnBlockedAction('rename folders');
                        return;
                      }
                      setRenameTargetFolder(folder);
                    }}
                    onDeleteFolder={(folder) => {
                      if (!permissions.canDeleteFiles) {
                        warnBlockedAction('delete folders');
                        return;
                      }
                      setDeleteTargetFolder(folder);
                    }}
                    onUploadFiles={(targetId) => openUploadModal(targetId)}
                    onExportProjectZip={() => void exportProjectZip()}
                    onExportFolderZip={(folderId) => void exportFolderZip(folderId)}
                    onCollapse={toggleExplorer}
                  />
                  <div
                    role="separator"
                    tabIndex={0}
                    aria-orientation="vertical"
                    aria-label="Resize Languages panel"
                    aria-valuemin={PANEL_SIZE_BOUNDS.explorer.min}
                    aria-valuemax={PANEL_SIZE_BOUNDS.explorer.max}
                    aria-valuenow={preferences.explorerWidth}
                    aria-valuetext={`${preferences.explorerWidth} pixels`}
                    title="Drag or use Left/Right arrows to resize (Shift for larger steps, Enter or double-click to reset)"
                    data-dragging={draggingHandle === 'explorer'}
                    onPointerDown={(e) =>
                      startResize('explorer', e.clientX, preferences.explorerWidth)
                    }
                    onKeyDown={(e) =>
                      handleResizeSeparatorKeyDown('explorer', preferences.explorerWidth, e)
                    }
                    onDoubleClick={() => resetPanelSize('explorer')}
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
                    tabIndex={0}
                    aria-orientation="vertical"
                    aria-label="Resize Compiler panel"
                    aria-valuemin={PANEL_SIZE_BOUNDS.compiler.min}
                    aria-valuemax={PANEL_SIZE_BOUNDS.compiler.max}
                    aria-valuenow={preferences.compilerWidth}
                    aria-valuetext={`${preferences.compilerWidth} pixels`}
                    title="Drag or use Left/Right arrows to resize (Shift for larger steps, Enter or double-click to reset)"
                    data-dragging={draggingHandle === 'compiler'}
                    onPointerDown={(e) =>
                      startResize('compiler', e.clientX, preferences.compilerWidth)
                    }
                    onKeyDown={(e) =>
                      handleResizeSeparatorKeyDown('compiler', preferences.compilerWidth, e)
                    }
                    onDoubleClick={() => resetPanelSize('compiler')}
                    className="cs-resize-handle-x mx-0.5 rounded-full"
                  />
                  <CompilerPanel
                    activeFile={activeFile}
                    activeTab={compilerTab}
                    stdin={stdin}
                    accessToken={accessToken}
                    isRunning={isRunning}
                    isStopping={isStopping}
                    isDebugging={isDebugging}
                    result={compilerResult}
                    breakpoints={activeFileId ? breakpointsByFile[activeFileId] ?? [] : []}
                    debugResult={activeFileId ? debugResultsByFile[activeFileId] ?? null : null}
                    selectedDebugStep={activeFileId ? selectedDebugStepByFile[activeFileId] ?? 0 : 0}
                    breakpointError={activeFileId ? breakpointErrorByFile[activeFileId] ?? null : null}
                    width={preferences.compilerWidth}
                    onSelectTab={setCompilerTab}
                    onChangeCompilerVersion={updateFileCompiler}
                    onChangeStdin={setStdin}
                    onRun={() => void handleRunCode()}
                    onStop={handleStopCode}
                    onDebug={() => void handleDebugCode()}
                    onToggleBreakpoint={handleToggleBreakpoint}
                    onClearBreakpoints={handleClearBreakpoints}
                    onSelectDebugStep={handleSelectDebugStep}
                    onClearOutput={() => {
                      if (activeFileId) {
                        setCompilerResultsByFile((prev) =>
                          clearFileExecutionResult(prev, activeFileId)
                        );
                      }
                    }}
                    onClearDebugOutput={() => {
                      if (activeFileId) {
                        setDebugResultsByFile((prev) => clearFileDebugResult(prev, activeFileId));
                        setSelectedDebugStepByFile((prev) => ({ ...prev, [activeFileId]: 0 }));
                      }
                    }}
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
                  isBackendProjectMode={isBackendProjectMode}
                  folders={folders}
                  expandedFolderIds={expandedFolderIds}
                  selectedFolderId={selectedFolderId}
                  activeFileId={activeFileId}
                  permissions={permissions}
                  isExportingZip={isExportingZip}
                  onSelectLanguage={handleSelectLanguage}
                  onSelectFile={handleSelectFile}
                  onRenameFile={openRenameFileModal}
                  onMoveFile={openMoveFileModal}
                  onDeleteFile={requestDeleteFile}
                  onNewFile={(folderId) => {
                    if (!permissions.canCreateFiles) {
                      warnBlockedAction('create files');
                      return;
                    }
                    setNewFileFolderId(folderId ?? null);
                    setIsNewFileOpen(true);
                  }}
                  onToggleFolder={toggleFolderExpanded}
                  onSelectFolder={setSelectedFolderId}
                  onNewFolder={(parentId) => openNewFolderModal(parentId)}
                  onRenameFolder={(folder) => {
                    if (!permissions.canRenameFiles) {
                      warnBlockedAction('rename folders');
                      return;
                    }
                    setRenameTargetFolder(folder);
                  }}
                  onDeleteFolder={(folder) => {
                    if (!permissions.canDeleteFiles) {
                      warnBlockedAction('delete folders');
                      return;
                    }
                    setDeleteTargetFolder(folder);
                  }}
                  onUploadFiles={(targetId) => openUploadModal(targetId)}
                  onExportProjectZip={() => void exportProjectZip()}
                  onExportFolderZip={(folderId) => void exportFolderZip(folderId)}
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
                  accessToken={accessToken}
                  isRunning={isRunning}
                  isStopping={isStopping}
                  isDebugging={isDebugging}
                  result={compilerResult}
                  breakpoints={activeFileId ? breakpointsByFile[activeFileId] ?? [] : []}
                  debugResult={activeFileId ? debugResultsByFile[activeFileId] ?? null : null}
                  selectedDebugStep={activeFileId ? selectedDebugStepByFile[activeFileId] ?? 0 : 0}
                  breakpointError={activeFileId ? breakpointErrorByFile[activeFileId] ?? null : null}
                  onSelectTab={setCompilerTab}
                  onChangeCompilerVersion={updateFileCompiler}
                  onChangeStdin={setStdin}
                  onRun={() => void handleRunCode()}
                  onStop={handleStopCode}
                  onDebug={() => void handleDebugCode()}
                  onToggleBreakpoint={handleToggleBreakpoint}
                  onClearBreakpoints={handleClearBreakpoints}
                  onSelectDebugStep={handleSelectDebugStep}
                  onClearOutput={() => {
                    if (activeFileId) {
                      setCompilerResultsByFile((prev) =>
                        clearFileExecutionResult(prev, activeFileId)
                      );
                    }
                  }}
                  onClearDebugOutput={() => {
                    if (activeFileId) {
                      setDebugResultsByFile((prev) => clearFileDebugResult(prev, activeFileId));
                      setSelectedDebugStepByFile((prev) => ({ ...prev, [activeFileId]: 0 }));
                    }
                  }}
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
                    tabIndex={0}
                    aria-orientation="horizontal"
                    aria-label="Resize bottom terminal dock"
                    aria-valuemin={PANEL_SIZE_BOUNDS.terminal.min}
                    aria-valuemax={PANEL_SIZE_BOUNDS.terminal.max}
                    aria-valuenow={preferences.terminalHeight}
                    aria-valuetext={`${preferences.terminalHeight} pixels`}
                    title="Drag or use Up/Down arrows to resize (Shift for larger steps, Enter or double-click to reset)"
                    data-dragging={draggingHandle === 'terminal'}
                    onPointerDown={(e) =>
                      startResize('terminal', e.clientY, preferences.terminalHeight)
                    }
                    onKeyDown={(e) =>
                      handleResizeSeparatorKeyDown('terminal', preferences.terminalHeight, e)
                    }
                    onDoubleClick={() => resetPanelSize('terminal')}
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
        executionResult={compilerResult}
        cloudSync={cloudSync}
        editorSettings={preferences.editorSettings}
        permissions={permissions}
        collaborationStatus={collaborationStatus}
        onRetrySync={() => void retrySync()}
        onOpenCollaborationStatus={() => setIsCollabStatusOpen(true)}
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

      <UploadFilesModal
        open={isUploadModalOpen}
        folders={resolveFolderPaths(
          folders.map((f) => ({
            id: String(f.id),
            name: f.name,
            parentFolderId: f.parent_folder_id != null ? String(f.parent_folder_id) : null,
            createdAt: Date.parse(f.created_at) || Date.now(),
            updatedAt: Date.parse(f.updated_at) || Date.now(),
          }))
        )}
        files={files}
        defaultFolderId={uploadTargetFolderId}
        defaultLanguageId={selectedLanguageId}
        isRemoteMode={workspaceService.isRemoteProject(
          activeProject?.id ?? projectIdParam,
          accessToken
        )}
        onClose={() => setIsUploadModalOpen(false)}
        onUpload={async (items, targetFolderId, onProgress) => {
          const numericFolderId =
            targetFolderId && /^\d+$/.test(targetFolderId) ? Number(targetFolderId) : null;
          return uploadFiles(
            items.map((item) => ({
              ...item,
              languageId: item.languageId ?? selectedLanguageId,
            })),
            numericFolderId,
            onProgress
          );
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
        onSaveAs={(nextName) => void saveAsFile(nextName)}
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

      <ProjectsSwitcherModal
        open={isProjectsSwitcherOpen}
        projects={switcherProjects}
        activeProjectId={activeProject?.id ?? projectIdParam}
        isLoading={isSwitcherLoading}
        error={switcherError}
        onSelectProject={(project) => {
          dashboardService.touchProjectOpened(
            project.id,
            project.name,
            project.languageId,
            authUser?.id
          );
          navigate(`/workspace?project=${encodeURIComponent(project.id)}`, {
            state: {
              ...routeState,
              project,
            },
          });
        }}
        onOpenDashboard={() => {
          setIsProjectsSwitcherOpen(false);
          navigate('/dashboard', {
            state: sessionUser ? { registration: sessionUser } : undefined,
          });
        }}
        onClose={() => setIsProjectsSwitcherOpen(false)}
      />

      <ProfileModal
        open={isProfileOpen}
        displayName={sessionUser?.fullName}
        email={sessionUser?.email}
        github={sessionUser?.github}
        onClose={() => setIsProfileOpen(false)}
      />

      <ShareProjectModal
        open={isShareModalOpen}
        projectName={
          activeProject?.name ??
          (projectIdParam && /^\d+$/.test(projectIdParam)
            ? `Project #${projectIdParam}`
            : 'Quick Scratchpad')
        }
        isCloudProject={sharingService.isPersistedCloudProject({
          projectId: activeProject?.id ?? projectIdParam,
          projectSource: activeProject?.source,
        })}
        overview={sharingOverview}
        permissions={permissions}
        isLoading={isLoadingSharing}
        isInvitingMember={isInvitingMember}
        mutatingMemberUserId={mutatingMemberUserId}
        collaboratorFeedback={collaboratorFeedback}
        isCreatingShareLink={isCreatingShareLink}
        revokingLinkId={revokingLinkId}
        createdShareLink={createdShareLink}
        shareLinkFeedback={shareLinkFeedback}
        onRetry={() => void loadSharingOverview()}
        onClearCollaboratorFeedback={() => setCollaboratorFeedback(null)}
        onInviteMember={handleInviteCollaborator}
        onUpdateMemberRole={handleUpdateCollaboratorRole}
        onRemoveMember={handleRemoveCollaborator}
        onClearShareLinkFeedback={() => setShareLinkFeedback(null)}
        onDismissCreatedShareLink={() => setCreatedShareLink(null)}
        onCreateShareLink={handleCreateShareLink}
        onRevokeShareLink={handleRevokeShareLink}
        onClose={closeShareModal}
      />

      <CollaborationStatusModal
        open={isCollabStatusOpen}
        status={collaborationStatus}
        onClose={() => setIsCollabStatusOpen(false)}
      />

      <GitHubModal
        open={isGitHubModalOpen}
        projectId={activeProject?.id ?? projectIdParam}
        projectName={activeProject?.name}
        isCloudProject={sharingService.isPersistedCloudProject({
          projectId: activeProject?.id ?? projectIdParam,
          projectSource: activeProject?.source,
        })}
        canSync={permissions.canManageSharing}
        onImportedProject={(importedProjectId) => {
          setIsGitHubModalOpen(false);
          navigate(`/workspace?project=${encodeURIComponent(String(importedProjectId))}`);
        }}
        onProjectSynced={() => void retrySync()}
        onClose={() => setIsGitHubModalOpen(false)}
      />

      <CommandPalette
        open={isCommandPaletteOpen}
        commands={commandPaletteItems}
        onClose={() => setIsCommandPaletteOpen(false)}
      />
    </div>
  );
}
