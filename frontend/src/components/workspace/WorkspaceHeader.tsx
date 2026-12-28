import {
  AlertCircle,
  Archive,
  Bell,
  Check,
  ChevronDown,
  Cloud,
  CloudOff,
  Command,
  Download,
  FilePlus2,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Home,
  Keyboard,
  LayoutGrid,
  LogIn,
  LogOut,
  Maximize2,
  Moon,
  PanelBottom,
  PanelLeft,
  PanelRight,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Share2,
  Sparkles,
  Sun,
  Upload,
  User,
  WifiOff,
} from 'lucide-react';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useDismiss } from '../../hooks/useDismiss';
import { useTheme } from '../../hooks/useTheme';
import { useAuth } from '../../contexts/AuthContext';
import type {
  CloudSyncInfo,
  SaveStatus,
  WorkspaceNotification,
  WorkspacePreferences,
} from '../../types/workspace';
import { formatSyncTimestamp } from '../../utils/cloudSync';
import type { EffectiveProjectPermissions } from '../../utils/projectPermissions';
import { CodeSpacceMark } from '../CodeSpacceLogo';
import { RoleBadge } from './RoleBadge';

type OpenMenu = 'file' | 'options' | 'view' | 'notifications' | 'profile' | null;

interface WorkspaceHeaderProps {
  projectName?: string;
  activeFileName: string;
  saveStatus?: SaveStatus;
  cloudSync: CloudSyncInfo;
  preferences: WorkspacePreferences;
  permissions?: EffectiveProjectPermissions;
  isAiOpen: boolean;
  notifications: ReadonlyArray<WorkspaceNotification>;
  userDisplayName?: string;
  userEmail?: string;
  onOpenDashboard?: () => void;
  onRetrySync?: () => void;
  onNewFile: () => void;
  onNewFolder?: () => void;
  onUploadFiles?: () => void;
  onMoveFile?: () => void;
  canMoveFile?: boolean;
  onOpenLocalFile: () => void;
  onSaveFile: () => void;
  onSaveAllFiles: () => void;
  onSaveAsFile: () => void;
  onReopenClosedTab: () => void;
  canReopenClosedTab: boolean;
  onDownloadFile: () => void;
  onExportProjectZip?: () => void;
  isExportingZip?: boolean;
  onShareProject?: () => void;
  onOpenGitHub?: () => void;
  onToggleExplorer: () => void;
  onToggleCompiler: () => void;
  onToggleTerminal: () => void;
  onToggleAi: () => void;
  onToggleExpandEditor: () => void;
  onResetLayout: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
  onOpenCommandPalette: () => void;
  onOpenProfileModal: () => void;
  onMarkAllNotificationsRead: () => void;
}

interface MenuItemProps {
  icon: ReactNode;
  label: string;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

function MenuItem({ icon, label, shortcut, checked, disabled = false, onClick }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center justify-between gap-4 rounded-md px-2.5 py-1.5 text-left text-xs text-[var(--ide-text)] transition-colors hover:bg-[var(--ide-surface-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
    >
      <span className="flex items-center gap-2">
        <span className="inline-flex w-4 items-center justify-center text-[var(--ide-muted)]">
          {checked !== undefined ? (
            checked ? (
              <Check className="h-3.5 w-3.5 text-[var(--ide-accent-bright)]" />
            ) : null
          ) : (
            icon
          )}
        </span>
        <span>{label}</span>
      </span>
      {shortcut ? (
        <kbd className="font-mono text-[10px] text-[var(--ide-subtle)]">{shortcut}</kbd>
      ) : null}
    </button>
  );
}

export default function WorkspaceHeader({
  projectName,
  activeFileName,
  cloudSync,
  preferences,
  permissions,
  isAiOpen,
  notifications,
  userDisplayName,
  userEmail,
  onOpenDashboard,
  onRetrySync,
  onNewFile,
  onNewFolder,
  onUploadFiles,
  onMoveFile,
  canMoveFile = false,
  onOpenLocalFile,
  onSaveFile,
  onSaveAllFiles,
  onSaveAsFile,
  onReopenClosedTab,
  canReopenClosedTab,
  onDownloadFile,
  onExportProjectZip,
  isExportingZip = false,
  onShareProject,
  onOpenGitHub,
  onToggleExplorer,
  onToggleCompiler,
  onToggleTerminal,
  onToggleAi,
  onToggleExpandEditor,
  onResetLayout,
  onOpenSettings,
  onOpenShortcuts,
  onOpenCommandPalette,
  onOpenProfileModal,
  onMarkAllNotificationsRead,
}: WorkspaceHeaderProps) {
  const navigate = useNavigate();
  const { isDark, toggleTheme } = useTheme();
  const { user: authUser, logout } = useAuth();
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const headerRef = useRef<HTMLElement>(null);

  const closeMenu = useCallback(() => setOpenMenu(null), []);
  useDismiss(headerRef, openMenu !== null, closeMenu);

  const toggleMenu = (menu: Exclude<OpenMenu, null>) => {
    setOpenMenu((prev) => (prev === menu ? null : menu));
  };

  const resolvedDisplayName = userDisplayName?.trim() || authUser?.fullName?.trim();
  const resolvedEmail = userEmail?.trim() || authUser?.email?.trim();
  const unreadCount = notifications.filter((n) => !n.read).length;
  const displayName = resolvedDisplayName || 'Local Session';
  const initials = resolvedDisplayName
    ? resolvedDisplayName
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('')
    : 'LS';

  const syncToneClass =
    cloudSync.state === 'cloud-synced'
      ? 'text-[var(--ide-accent-bright)]'
      : cloudSync.state === 'cloud-error' || cloudSync.state === 'local-error'
        ? 'text-[var(--ide-danger)]'
        : cloudSync.state === 'local-only'
          ? 'text-[var(--ide-muted)]'
          : 'text-[var(--ide-warn)]';

  const syncIcon =
    cloudSync.state === 'cloud-syncing' || cloudSync.state === 'local-saving' ? (
      <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
    ) : cloudSync.state === 'cloud-error' || cloudSync.state === 'local-error' ? (
      <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
    ) : cloudSync.state === 'cloud-offline' ? (
      <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
    ) : cloudSync.mode === 'cloud' && cloudSync.state !== 'cloud-local-buffer' ? (
      <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
    ) : (
      <CloudOff className="h-3.5 w-3.5" aria-hidden="true" />
    );

  return (
    <header
      ref={headerRef}
      className="relative z-30 flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--ide-border)] bg-[var(--ide-surface)] px-2 select-none sm:px-3"
    >
      {/* Left: Brand + File / Options / View Menus */}
      <div className="flex min-w-0 items-center gap-1 sm:gap-2">
        <Link
          to="/"
          className="mr-1 inline-flex shrink-0 items-center gap-2 rounded-md px-1.5 py-1 text-[var(--ide-text)] transition-colors hover:bg-[var(--ide-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
          title="CodeSpacce Home"
        >
          <CodeSpacceMark className="h-5 w-5 shrink-0" />
          <span className="text-[14px] font-bold tracking-tight">
            Code<span className="text-[var(--ide-accent-bright)]">Spacce</span>
          </span>
        </Link>

        <nav aria-label="Workspace menus" className="hidden items-center gap-0.5 md:flex">
          {/* File Menu */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'file'}
              onClick={() => toggleMenu('file')}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              <span>File</span>
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            </button>
            {openMenu === 'file' ? (
              <div
                role="menu"
                className="absolute top-full left-0 z-50 mt-1 w-56 rounded-lg border border-[var(--ide-border-strong)] bg-[var(--ide-surface)] p-1 shadow-lg"
              >
                <MenuItem
                  icon={<FilePlus2 className="h-3.5 w-3.5" />}
                  label="New File"
                  shortcut="Ctrl+Alt+N"
                  disabled={permissions ? !permissions.canCreateFiles : false}
                  onClick={() => {
                    closeMenu();
                    onNewFile();
                  }}
                />
                {onNewFolder ? (
                  <MenuItem
                    icon={<FolderPlus className="h-3.5 w-3.5" />}
                    label="New Folder"
                    disabled={permissions ? !permissions.canCreateFolders : false}
                    onClick={() => {
                      closeMenu();
                      onNewFolder();
                    }}
                  />
                ) : null}
                {onMoveFile && canMoveFile ? (
                  <MenuItem
                    icon={<FolderInput className="h-3.5 w-3.5" />}
                    label="Move File..."
                    disabled={permissions ? !permissions.canMoveFiles : false}
                    onClick={() => {
                      closeMenu();
                      onMoveFile();
                    }}
                  />
                ) : null}
                <MenuItem
                  icon={<FolderOpen className="h-3.5 w-3.5" />}
                  label="Open File..."
                  disabled={permissions ? !permissions.canCreateFiles : false}
                  onClick={() => {
                    closeMenu();
                    onOpenLocalFile();
                  }}
                />
                {onUploadFiles ? (
                  <MenuItem
                    icon={<Upload className="h-3.5 w-3.5" />}
                    label="Upload Files..."
                    disabled={permissions ? !permissions.canUploadFiles : false}
                    onClick={() => {
                      closeMenu();
                      onUploadFiles();
                    }}
                  />
                ) : null}
                {canReopenClosedTab ? (
                  <MenuItem
                    icon={<RotateCcw className="h-3.5 w-3.5" />}
                    label="Reopen Closed Tab"
                    onClick={() => {
                      closeMenu();
                      onReopenClosedTab();
                    }}
                  />
                ) : null}
                <div className="my-1 border-t border-[var(--ide-border)]" />
                <MenuItem
                  icon={<Save className="h-3.5 w-3.5" />}
                  label="Save"
                  shortcut="Ctrl+S"
                  disabled={permissions ? !permissions.canSaveFiles : false}
                  onClick={() => {
                    closeMenu();
                    onSaveFile();
                  }}
                />
                <MenuItem
                  icon={<Save className="h-3.5 w-3.5" />}
                  label="Save All"
                  disabled={permissions ? !permissions.canSaveFiles : false}
                  onClick={() => {
                    closeMenu();
                    onSaveAllFiles();
                  }}
                />
                <MenuItem
                  icon={<Save className="h-3.5 w-3.5" />}
                  label="Save As..."
                  disabled={
                    permissions ? !permissions.canSaveFiles || !permissions.canCreateFiles : false
                  }
                  onClick={() => {
                    closeMenu();
                    onSaveAsFile();
                  }}
                />
                <MenuItem
                  icon={<Download className="h-3.5 w-3.5" />}
                  label="Download File"
                  disabled={permissions ? !permissions.canExportFiles : false}
                  onClick={() => {
                    closeMenu();
                    onDownloadFile();
                  }}
                />
                {onExportProjectZip ? (
                  <MenuItem
                    icon={<Archive className="h-3.5 w-3.5" />}
                    label={isExportingZip ? 'Exporting ZIP...' : 'Download Project ZIP'}
                    disabled={isExportingZip || (permissions ? !permissions.canExportFiles : false)}
                    onClick={() => {
                      closeMenu();
                      onExportProjectZip();
                    }}
                  />
                ) : null}
                {onShareProject ? (
                  <>
                    <div className="my-1 border-t border-[var(--ide-border)]" />
                    <MenuItem
                      icon={<Share2 className="h-3.5 w-3.5" />}
                      label="Share Project..."
                      onClick={() => {
                        closeMenu();
                        onShareProject();
                      }}
                    />
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Options Menu */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'options'}
              onClick={() => toggleMenu('options')}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              <span>Options</span>
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            </button>
            {openMenu === 'options' ? (
              <div
                role="menu"
                className="absolute top-full left-0 z-50 mt-1 w-56 rounded-lg border border-[var(--ide-border-strong)] bg-[var(--ide-surface)] p-1 shadow-lg"
              >
                <MenuItem
                  icon={<Command className="h-3.5 w-3.5" />}
                  label="Command Palette"
                  shortcut="Ctrl+Shift+P"
                  onClick={() => {
                    closeMenu();
                    onOpenCommandPalette();
                  }}
                />
                <MenuItem
                  icon={<Settings className="h-3.5 w-3.5" />}
                  label="Editor Settings"
                  onClick={() => {
                    closeMenu();
                    onOpenSettings();
                  }}
                />
                <MenuItem
                  icon={<Keyboard className="h-3.5 w-3.5" />}
                  label="Keyboard Shortcuts"
                  onClick={() => {
                    closeMenu();
                    onOpenShortcuts();
                  }}
                />
              </div>
            ) : null}
          </div>

          {/* View Menu */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'view'}
              onClick={() => toggleMenu('view')}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              <span>View</span>
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            </button>
            {openMenu === 'view' ? (
              <div
                role="menu"
                className="absolute top-full left-0 z-50 mt-1 w-56 rounded-lg border border-[var(--ide-border-strong)] bg-[var(--ide-surface)] p-1 shadow-lg"
              >
                <MenuItem
                  icon={<PanelLeft className="h-3.5 w-3.5" />}
                  label="Languages Explorer"
                  checked={!preferences.isExplorerCollapsed}
                  onClick={() => {
                    closeMenu();
                    onToggleExplorer();
                  }}
                />
                <MenuItem
                  icon={<PanelRight className="h-3.5 w-3.5" />}
                  label="Compiler Panel"
                  checked={!preferences.isCompilerCollapsed}
                  onClick={() => {
                    closeMenu();
                    onToggleCompiler();
                  }}
                />
                <MenuItem
                  icon={<PanelBottom className="h-3.5 w-3.5" />}
                  label="Terminal Dock"
                  checked={!preferences.isTerminalCollapsed}
                  onClick={() => {
                    closeMenu();
                    onToggleTerminal();
                  }}
                />
                <MenuItem
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  label="AI Assistant Drawer"
                  checked={isAiOpen}
                  onClick={() => {
                    closeMenu();
                    onToggleAi();
                  }}
                />
                <div className="my-1 border-t border-[var(--ide-border)]" />
                <MenuItem
                  icon={<Maximize2 className="h-3.5 w-3.5" />}
                  label={preferences.isEditorExpanded ? 'Restore Panels' : 'Expand Editor'}
                  onClick={() => {
                    closeMenu();
                    onToggleExpandEditor();
                  }}
                />
                <MenuItem
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                  label="Reset Workspace Layout"
                  onClick={() => {
                    closeMenu();
                    onResetLayout();
                  }}
                />
              </div>
            ) : null}
          </div>
        </nav>
      </div>

      {/* Center: Breadcrumb + Save Status */}
      <div className="hidden min-w-0 items-center gap-3 text-xs lg:flex">
        <div className="flex items-center gap-1.5 text-[var(--ide-muted)]">
          <Home className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {projectName && onOpenDashboard ? (
            <>
              <button
                type="button"
                onClick={onOpenDashboard}
                className="transition-colors hover:text-[var(--ide-text)] hover:underline"
              >
                Dashboard
              </button>
              <span className="text-[var(--ide-subtle)]">/</span>
              <span className="max-w-[140px] truncate">{projectName}</span>
            </>
          ) : (
            <span>Workspace</span>
          )}
          <span className="text-[var(--ide-subtle)]">/</span>
          <span
            title={activeFileName || 'Untitled'}
            className="max-w-[240px] truncate font-medium text-[var(--ide-text)]"
          >
            {activeFileName || 'Untitled'}
          </span>
        </div>

        {permissions ? (
          <>
            <span className="h-3.5 w-[1px] bg-[var(--ide-border)]" aria-hidden="true" />
            <RoleBadge permissions={permissions} />
          </>
        ) : null}

        <span className="h-3.5 w-[1px] bg-[var(--ide-border)]" aria-hidden="true" />

        <div
          className="inline-flex items-center gap-1.5"
          role="status"
          title={cloudSync.tooltip}
          data-sync-mode={cloudSync.mode}
          data-sync-state={cloudSync.state}
        >
          <span className={`inline-flex items-center gap-1.5 font-medium ${syncToneClass}`}>
            {syncIcon}
            <span>{cloudSync.headerLabel}</span>
          </span>
          {cloudSync.state === 'cloud-synced' && cloudSync.lastSyncedAt ? (
            <span className="hidden text-[11px] text-[var(--ide-subtle)] xl:inline">
              · {formatSyncTimestamp(cloudSync.lastSyncedAt)}
            </span>
          ) : null}
          {cloudSync.canRetry &&
          onRetrySync &&
          (cloudSync.state === 'cloud-error' ||
            cloudSync.state === 'cloud-offline' ||
            !permissions ||
            permissions.canSaveFiles) ? (
            <button
              type="button"
              onClick={onRetrySync}
              className="rounded border border-[var(--ide-border-strong)] bg-[var(--ide-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ide-text)] transition-colors hover:bg-[var(--ide-surface-hover)]"
            >
              {cloudSync.state === 'cloud-error' || cloudSync.state === 'cloud-offline'
                ? 'Retry'
                : 'Sync'}
            </button>
          ) : null}
        </div>
      </div>

      {/* Right: GitHub, Share, Theme Toggle, Settings, Notifications, Profile */}
      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        {onOpenGitHub ? (
          <button
            type="button"
            onClick={onOpenGitHub}
            title="GitHub Integration"
            aria-label="GitHub Integration"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] text-[var(--ide-text)] transition-colors hover:border-[var(--ide-accent-border)] hover:bg-[var(--ide-accent-soft)] hover:text-[var(--ide-accent-bright)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)] sm:h-8 sm:w-auto sm:gap-1.5 sm:px-2.5"
          >
            <GitBranch className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden text-xs font-medium sm:inline">GitHub</span>
          </button>
        ) : null}

        {onShareProject ? (
          <button
            type="button"
            onClick={onShareProject}
            title={
              permissions && permissions.mode === 'cloud' && !permissions.canManageSharing
                ? 'View sharing access status (Owner manages sharing)'
                : 'Share project'
            }
            aria-label={
              permissions && permissions.mode === 'cloud' && !permissions.canManageSharing
                ? 'View sharing access status'
                : 'Share project'
            }
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] text-[var(--ide-text)] transition-colors hover:border-[var(--ide-accent-border)] hover:bg-[var(--ide-accent-soft)] hover:text-[var(--ide-accent-bright)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)] sm:h-8 sm:w-auto sm:gap-1.5 sm:px-2.5"
          >
            <Share2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden text-xs font-medium sm:inline">Share</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => (onOpenDashboard ? onOpenDashboard() : navigate('/dashboard'))}
          title="Go to Dashboard"
          aria-label="Go to Dashboard"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] sm:h-8 sm:w-8 md:hidden"
        >
          <LayoutGrid className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onOpenCommandPalette}
          title="Command Palette (Ctrl+Shift+P)"
          aria-label="Open command palette"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] sm:h-8 sm:w-8 md:hidden"
        >
          <Command className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleAi}
          title={isAiOpen ? 'Close AI Assistant' : 'Open AI Assistant'}
          aria-label={isAiOpen ? 'Close AI Assistant' : 'Open AI Assistant'}
          aria-pressed={isAiOpen}
          className={`hidden h-8 w-8 items-center justify-center rounded-md transition-colors sm:inline-flex lg:hidden ${
            isAiOpen
              ? 'bg-[var(--ide-ai-soft)] text-[var(--ide-ai)]'
              : 'text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
          }`}
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)] sm:h-8 sm:w-8"
        >
          {isDark ? (
            <Sun className="h-4 w-4 text-[#e67e5a]" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4 text-[var(--ide-accent)]" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="Workspace & Editor Settings"
          aria-label="Workspace settings"
          className="hidden h-8 w-8 items-center justify-center rounded-md text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)] sm:inline-flex"
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
        </button>

        {/* Notifications */}
        <div className="relative">
          <button
            type="button"
            onClick={() => toggleMenu('notifications')}
            aria-label="Notifications"
            aria-expanded={openMenu === 'notifications'}
            title="Notifications"
            className="relative inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)] sm:h-8 sm:w-8"
          >
            <Bell className="h-4 w-4" aria-hidden="true" />
            {unreadCount > 0 ? (
              <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[var(--ide-accent-bright)]" />
            ) : null}
          </button>

          {openMenu === 'notifications' ? (
            <div
              role="dialog"
              aria-label="Notifications"
              className="absolute top-full right-0 z-50 mt-1.5 w-72 rounded-lg border border-[var(--ide-border-strong)] bg-[var(--ide-surface)] p-2 shadow-lg"
            >
              <div className="flex items-center justify-between border-b border-[var(--ide-border)] px-2 pb-2">
                <span className="text-xs font-semibold text-[var(--ide-text)]">Notifications</span>
                {unreadCount > 0 ? (
                  <button
                    type="button"
                    onClick={onMarkAllNotificationsRead}
                    className="text-[11px] font-medium text-[var(--ide-accent-bright)] hover:underline"
                  >
                    Mark all read
                  </button>
                ) : null}
              </div>

              {notifications.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-[var(--ide-muted)]">
                  No workspace notifications.
                </p>
              ) : (
                <ul className="mt-1 max-h-60 space-y-1 overflow-auto">
                  {notifications.map((item) => (
                    <li
                      key={item.id}
                      className={`rounded-md px-2 py-2 text-xs ${
                        item.read ? 'opacity-75' : 'bg-[var(--ide-accent-soft)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--ide-text)]">{item.title}</span>
                        <span className="text-[10px] text-[var(--ide-subtle)]">{item.time}</span>
                      </div>
                      <p className="mt-0.5 text-[11px] leading-snug text-[var(--ide-muted)]">
                        {item.description}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        <span className="mx-1 hidden h-4 w-[1px] bg-[var(--ide-border)] sm:inline-block" aria-hidden="true" />

        {/* Profile Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => toggleMenu('profile')}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'profile'}
            className="inline-flex h-8 items-center gap-2 rounded-md px-1.5 text-xs font-medium text-[var(--ide-text)] transition-colors hover:bg-[var(--ide-surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)]"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--ide-ai-soft)] text-[11px] font-semibold text-[var(--ide-ai)]">
              {initials}
            </span>
            <span className="hidden max-w-[120px] truncate sm:inline">{displayName}</span>
            <ChevronDown className="h-3 w-3 text-[var(--ide-muted)]" aria-hidden="true" />
          </button>

          {openMenu === 'profile' ? (
            <div
              role="menu"
              className="absolute top-full right-0 z-50 mt-1.5 w-56 rounded-lg border border-[var(--ide-border-strong)] bg-[var(--ide-surface)] p-1 shadow-lg"
            >
              <div className="border-b border-[var(--ide-border)] px-2.5 py-2">
                <p className="truncate text-xs font-semibold text-[var(--ide-text)]">{displayName}</p>
                <p className="truncate text-[11px] text-[var(--ide-muted)]">
                  {resolvedEmail || 'Unauthenticated local session'}
                </p>
              </div>
              <div className="pt-1">
                <MenuItem
                  icon={<User className="h-3.5 w-3.5" />}
                  label="Profile"
                  onClick={() => {
                    closeMenu();
                    onOpenProfileModal();
                  }}
                />
                <MenuItem
                  icon={<Settings className="h-3.5 w-3.5" />}
                  label="Settings"
                  onClick={() => {
                    closeMenu();
                    onOpenSettings();
                  }}
                />
                <div className="my-1 border-t border-[var(--ide-border)]" />
                {resolvedDisplayName ? (
                  <MenuItem
                    icon={<LogOut className="h-3.5 w-3.5" />}
                    label="Exit to Login"
                    onClick={() => {
                      closeMenu();
                      void logout().finally(() => navigate('/login', { replace: true }));
                    }}
                  />
                ) : (
                  <MenuItem
                    icon={<LogIn className="h-3.5 w-3.5" />}
                    label="Sign In"
                    onClick={() => {
                      closeMenu();
                      navigate('/login');
                    }}
                  />
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
