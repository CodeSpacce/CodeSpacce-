import {
  Bell,
  CheckCheck,
  ChevronDown,
  Code2,
  FolderPlus,
  GitBranch,
  LogIn,
  LogOut,
  Settings,
  Trash2,
  User,
} from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useDismiss } from '../../hooks/useDismiss';
import { useTheme } from '../../hooks/useTheme';
import { formatRelativeTime } from '../../services/dashboardService';
import type { DashboardNotification, ProjectViewMode } from '../../types/dashboard';
import type { RegisterLocationState } from '../../types/auth';
import { CodeSpacceLockup } from '../CodeSpacceLogo';
import ThemeToggle from '../ThemeToggle';
import { Button, Modal } from '../ui';

type OpenHeaderMenu = 'notifications' | 'profile' | null;

interface DashboardHeaderProps {
  sessionUser?: RegisterLocationState['registration'];
  isRemoteBackend?: boolean;
  activeNav?: 'dashboard' | 'activity' | 'achievements';
  notifications: ReadonlyArray<DashboardNotification>;
  viewMode: ProjectViewMode;
  onChangeViewMode: (mode: ProjectViewMode) => void;
  onNewProject: () => void;
  onOpenGitHub?: () => void;
  onOpenIde: () => void;
  onMarkNotificationRead: (id: string) => void;
  onMarkAllNotificationsRead: () => void;
  onClearNotifications: () => void;
  onExitSession: () => void;
}

export default function DashboardHeader({
  sessionUser,
  isRemoteBackend = false,
  activeNav = 'dashboard',
  notifications,
  viewMode,
  onChangeViewMode,
  onNewProject,
  onOpenGitHub,
  onOpenIde,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onClearNotifications,
  onExitSession,
}: DashboardHeaderProps) {
  const navigate = useNavigate();
  const { user: authUser } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [openMenu, setOpenMenu] = useState<OpenHeaderMenu>(null);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const menusRef = useRef<HTMLDivElement>(null);

  const closeMenu = useCallback(() => setOpenMenu(null), []);
  useDismiss(menusRef, openMenu !== null, closeMenu);

  const toggleMenu = (target: Exclude<OpenHeaderMenu, null>) => {
    setOpenMenu((prev) => (prev === target ? null : target));
  };

  const unreadCount = notifications.filter((n) => !n.read).length;
  const hasSessionUser = Boolean(sessionUser?.fullName || sessionUser?.email);
  const displayName = sessionUser?.fullName?.trim() || 'Local Guest';
  const initials = sessionUser?.fullName?.trim()
    ? sessionUser.fullName
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('')
    : 'LG';

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[var(--cs-border)] bg-[var(--cs-surface-solid)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          {/* Left: Brand + Quick Navigation */}
          <div className="flex min-w-0 items-center gap-3 sm:gap-5">
            <Link
              to="/"
              aria-label="CodeSpacce home"
              className="inline-flex shrink-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--cs-coral)]"
            >
              <CodeSpacceLockup />
            </Link>

            <nav aria-label="Dashboard navigation" className="hidden items-center gap-1 lg:flex">
              {activeNav === 'dashboard' ? (
                <span
                  aria-current="page"
                  className="whitespace-nowrap rounded-lg bg-[var(--cs-emerald)]/12 px-3 py-1.5 text-xs font-semibold text-[var(--cs-logo-emerald)]"
                >
                  Dashboard
                </span>
              ) : (
                <Link
                  to="/dashboard"
                  className="whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--cs-muted)] transition-colors hover:bg-[var(--cs-surface)] hover:text-[var(--cs-navy)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
                >
                  Dashboard
                </Link>
              )}
              <a
                href={activeNav === 'dashboard' ? '#shared-with-me' : '/dashboard#shared-with-me'}
                className="whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--cs-muted)] transition-colors hover:bg-[var(--cs-surface)] hover:text-[var(--cs-navy)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
              >
                Shared With Me
              </a>
              <Link
                to="/activity"
                aria-current={activeNav === 'activity' ? 'page' : undefined}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)] ${
                  activeNav === 'activity'
                    ? 'bg-[var(--cs-emerald)]/12 font-semibold text-[var(--cs-logo-emerald)]'
                    : 'font-medium text-[var(--cs-muted)] hover:bg-[var(--cs-surface)] hover:text-[var(--cs-navy)]'
                }`}
              >
                Activity
              </Link>
              <Link
                to="/achievements"
                aria-current={activeNav === 'achievements' ? 'page' : undefined}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)] ${
                  activeNav === 'achievements'
                    ? 'bg-[var(--cs-emerald)]/12 font-semibold text-[var(--cs-logo-emerald)]'
                    : 'font-medium text-[var(--cs-muted)] hover:bg-[var(--cs-surface)] hover:text-[var(--cs-navy)]'
                }`}
              >
                Achievements
              </Link>
              <button
                type="button"
                onClick={onOpenIde}
                className="whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--cs-muted)] transition-colors hover:bg-[var(--cs-surface)] hover:text-[var(--cs-navy)]"
              >
                IDE Workspace
              </button>
            </nav>
          </div>

          {/* Right: Actions, Notifications, Theme, Profile */}
          <div ref={menusRef} className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="hidden items-center gap-1.5 md:flex">
              {onOpenGitHub ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={onOpenGitHub}
                  leftIcon={<GitBranch className="h-3.5 w-3.5" aria-hidden="true" />}
                  className="whitespace-nowrap"
                >
                  GitHub
                </Button>
              ) : null}
              <Button
                variant="primary"
                size="sm"
                onClick={onNewProject}
                leftIcon={<FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />}
                className="whitespace-nowrap"
              >
                New Project
              </Button>
            </div>

            {/* Notifications Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => toggleMenu('notifications')}
                aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
                aria-expanded={openMenu === 'notifications'}
                title="Notifications"
                className="cs-pill-link cs-pill-icon relative focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)] sm:w-10 sm:px-0"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {unreadCount > 0 ? (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--cs-coral)] px-1 text-[10px] font-bold text-white"
                  >
                    {unreadCount}
                  </span>
                ) : null}
              </button>

              {openMenu === 'notifications' ? (
                <div
                  role="dialog"
                  aria-label="Notifications"
                  className="fixed inset-x-3 top-[68px] z-50 rounded-2xl border border-[var(--cs-border)] bg-white p-3 text-left shadow-2xl sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-80 dark:bg-[#141a23]"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--cs-border)] pb-2.5">
                    <div>
                      <h2 className="text-xs font-semibold text-[var(--cs-navy)]">Notifications</h2>
                      <p className="text-[10.5px] text-[var(--cs-muted)]">
                        {isRemoteBackend
                          ? 'Session alerts • backend /notifications API pending'
                          : 'Local preview feed • click to mark read'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {unreadCount > 0 ? (
                        <button
                          type="button"
                          onClick={onMarkAllNotificationsRead}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-[var(--cs-logo-emerald)] hover:bg-[var(--cs-emerald)]/10"
                        >
                          <CheckCheck className="h-3 w-3" aria-hidden="true" />
                          <span>Mark all</span>
                        </button>
                      ) : null}
                      {notifications.length > 0 ? (
                        <button
                          type="button"
                          onClick={onClearNotifications}
                          aria-label="Clear notifications"
                          title="Clear all notifications"
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--cs-muted)] hover:bg-[var(--cs-coral)]/15 hover:text-[var(--cs-coral-text)]"
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {notifications.length === 0 ? (
                    <div className="py-7 text-center">
                      <p className="text-xs font-medium text-[var(--cs-navy)]">
                        You&apos;re all caught up
                      </p>
                      <p className="mt-1 text-[11px] text-[var(--cs-muted)]">
                        No notifications right now.
                      </p>
                    </div>
                  ) : (
                    <ul className="mt-2 max-h-72 space-y-1.5 overflow-y-auto">
                      {notifications.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => onMarkNotificationRead(item.id)}
                            className={`w-full rounded-xl border px-3 py-2 text-left transition-colors ${
                              item.read
                                ? 'border-transparent bg-transparent opacity-80 hover:bg-slate-100/70 dark:hover:bg-white/5'
                                : 'border-[var(--cs-emerald)]/25 bg-[var(--cs-emerald)]/8 hover:bg-[var(--cs-emerald)]/14'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--cs-navy)]">
                                {!item.read ? (
                                  <span
                                    aria-label="Unread"
                                    className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--cs-logo-emerald)]"
                                  />
                                ) : null}
                                <span className="truncate">{item.title}</span>
                              </span>
                              <span className="shrink-0 text-[10px] text-[var(--cs-muted)]">
                                {formatRelativeTime(item.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] leading-snug text-[var(--cs-muted)]">
                              {item.description}
                            </p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>

            <ThemeToggle />

            {/* Profile Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => toggleMenu('profile')}
                aria-haspopup="menu"
                aria-expanded={openMenu === 'profile'}
                aria-label="User profile menu"
                className="cs-pill-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--cs-coral)]"
              >
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--cs-emerald)]/18 text-[10px] font-bold text-[var(--cs-logo-emerald)] sm:h-6 sm:w-6 sm:text-[11px]">
                  {initials}
                </span>
                <span className="hidden max-w-[110px] truncate sm:inline">{displayName}</span>
                <ChevronDown className="h-3.5 w-3.5 text-[var(--cs-muted)]" aria-hidden="true" />
              </button>

              {openMenu === 'profile' ? (
                <div
                  role="menu"
                  aria-label="Profile actions"
                  className="absolute top-full right-0 z-50 mt-2 w-60 rounded-2xl border border-[var(--cs-border)] bg-white p-1.5 text-left shadow-2xl dark:bg-[#141a23]"
                >
                  <div className="border-b border-[var(--cs-border)] px-3 py-2.5">
                    <p className="truncate text-xs font-semibold text-[var(--cs-navy)]">
                      {displayName}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-[var(--cs-muted)]">
                      {sessionUser?.email ||
                        (isRemoteBackend ? 'Signed-in session' : 'Local frontend session')}
                    </p>
                  </div>

                  <div className="space-y-0.5 pt-1.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeMenu();
                        setIsProfileModalOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--cs-navy)] transition-colors hover:bg-[var(--cs-emerald)]/10"
                    >
                      <User className="h-3.5 w-3.5 text-[var(--cs-muted)]" aria-hidden="true" />
                      <span>Profile Information</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeMenu();
                        setIsSettingsModalOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--cs-navy)] transition-colors hover:bg-[var(--cs-emerald)]/10"
                    >
                      <Settings className="h-3.5 w-3.5 text-[var(--cs-muted)]" aria-hidden="true" />
                      <span>Dashboard Settings</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeMenu();
                        navigate('/profile-setup');
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--cs-navy)] transition-colors hover:bg-[var(--cs-emerald)]/10"
                    >
                      <User className="h-3.5 w-3.5 text-[var(--cs-muted)]" aria-hidden="true" />
                      <span>Profile Setup</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeMenu();
                        onOpenIde();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--cs-navy)] transition-colors hover:bg-[var(--cs-emerald)]/10"
                    >
                      <Code2 className="h-3.5 w-3.5 text-[var(--cs-muted)]" aria-hidden="true" />
                      <span>Open IDE Workspace</span>
                    </button>

                    <div className="my-1 border-t border-[var(--cs-border)]" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeMenu();
                        onExitSession();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--cs-coral-text)] transition-colors hover:bg-[var(--cs-coral)]/12"
                    >
                      {hasSessionUser ? (
                        <>
                          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {authUser?.source === 'backend' ? 'Sign Out' : 'Exit Local Session'}
                          </span>
                        </>
                      ) : (
                        <>
                          <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Sign In</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {/* Honest Profile Info Modal */}
      <Modal
        open={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        title="Profile Information"
        description={
          authUser?.source === 'backend'
            ? 'Loaded from backend /auth/me (PATCH /auth/me updates pending).'
            : 'Current frontend session identity.'
        }
        size="sm"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setIsProfileModalOpen(false);
                navigate('/profile-setup');
              }}
            >
              Open Profile Setup
            </Button>
            <Button variant="primary" size="sm" onClick={() => setIsProfileModalOpen(false)}>
              Close
            </Button>
          </div>
        }
      >
        <div className="space-y-2.5 text-xs">
          <div className="flex justify-between gap-4 border-b border-[var(--cs-border)] pb-2">
            <span className="text-[var(--cs-muted)]">Display Name</span>
            <span className="font-medium text-[var(--cs-navy)]">{displayName}</span>
          </div>
          <div className="flex justify-between gap-4 border-b border-[var(--cs-border)] pb-2">
            <span className="text-[var(--cs-muted)]">Email</span>
            <span className="font-medium text-[var(--cs-navy)]">
              {sessionUser?.email || 'Not signed in'}
            </span>
          </div>
          <div className="flex justify-between gap-4 border-b border-[var(--cs-border)] pb-2">
            <span className="text-[var(--cs-muted)]">GitHub (local preview)</span>
            <span className="font-medium text-[var(--cs-navy)]">
              {sessionUser?.github || 'Not set'}
            </span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-[var(--cs-muted)]">Auth Method</span>
            <span className="font-medium text-[var(--cs-logo-emerald)]">
              {authUser?.source === 'backend'
                ? authUser.authProvider === 'google'
                  ? 'Google OAuth (Backend JWT)'
                  : 'Email & Password (Backend JWT)'
                : 'Local Preview Session'}
            </span>
          </div>
        </div>
      </Modal>

      {/* Dashboard Preferences Modal */}
      <Modal
        open={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        title="Dashboard Settings"
        description="Customize your local dashboard layout preferences."
        size="sm"
        footer={
          <Button variant="primary" size="sm" onClick={() => setIsSettingsModalOpen(false)}>
            Done
          </Button>
        }
      >
        <div className="space-y-4 text-xs">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3">
            <div>
              <p className="font-semibold text-[var(--cs-navy)]">Appearance Theme</p>
              <p className="mt-0.5 text-[var(--cs-muted)]">
                Currently using {theme === 'dark' ? 'Dark' : 'Light'} mode
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={toggleTheme}>
              Switch to {theme === 'dark' ? 'Light' : 'Dark'}
            </Button>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-surface)] p-3">
            <div>
              <p className="font-semibold text-[var(--cs-navy)]">Default Project View</p>
              <p className="mt-0.5 text-[var(--cs-muted)]">Switch between card grid and list layout</p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onChangeViewMode(viewMode === 'grid' ? 'list' : 'grid')}
            >
              {viewMode === 'grid' ? 'Use List' : 'Use Grid'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
