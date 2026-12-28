import {
  Activity,
  Award,
  Code2,
  FolderKanban,
  Files,
  HelpCircle,
  LayoutGrid,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
} from 'lucide-react';
import type { ActivitySectionId } from '../../types/workspace';

interface ActivityRailProps {
  activeSection: ActivitySectionId;
  isCollapsed: boolean;
  onSelectSection: (section: ActivitySectionId) => void;
  onToggleCollapse: () => void;
}

const RAIL_ITEMS: ReadonlyArray<{
  id: ActivitySectionId;
  label: string;
  icon: typeof Code2;
  isImplemented?: boolean;
}> = [
  { id: 'workspace', label: 'Workspace', icon: Code2, isImplemented: true },
  { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid, isImplemented: true },
  { id: 'projects', label: 'My Projects', icon: FolderKanban, isImplemented: true },
  { id: 'files', label: 'My Files', icon: Files, isImplemented: true },
  { id: 'activity', label: 'Activity', icon: Activity, isImplemented: true },
  { id: 'achievements', label: 'Achievements', icon: Award, isImplemented: true },
  { id: 'settings', label: 'Settings', icon: Settings, isImplemented: true },
  { id: 'help', label: 'Help & Shortcuts', icon: HelpCircle, isImplemented: true },
];

export default function ActivityRail({
  activeSection,
  isCollapsed,
  onSelectSection,
  onToggleCollapse,
}: ActivityRailProps) {
  return (
    <aside
      aria-label="Application Navigation"
      className={`hidden shrink-0 flex-col justify-between border-r border-[var(--ide-border)] bg-[var(--ide-surface)] py-2.5 md:flex ${
        isCollapsed ? 'w-12 items-center' : 'w-44 px-2'
      }`}
    >
      <nav className={`flex flex-col gap-1 ${isCollapsed ? 'items-center' : 'w-full'}`}>
        {RAIL_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              title={
                item.isImplemented ? item.label : `${item.label} (Backend API pending)`
              }
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              className={`group flex items-center gap-2.5 rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)] ${
                isCollapsed ? 'h-9 w-9 justify-center' : 'h-9 w-full px-2.5 text-left text-xs font-medium'
              } ${
                isActive
                  ? 'border border-[var(--ide-accent-border)] bg-[var(--ide-accent-soft)] text-[var(--ide-accent-bright)]'
                  : 'border border-transparent text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]'
              }`}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              {!isCollapsed ? <span className="truncate">{item.label}</span> : null}
            </button>
          );
        })}
      </nav>

      <button
        type="button"
        onClick={onToggleCollapse}
        title={isCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
        aria-label={isCollapsed ? 'Expand navigation rail' : 'Collapse navigation rail'}
        className={`flex items-center gap-2 rounded-lg text-xs text-[var(--ide-muted)] transition-colors hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)] focus-visible:outline-2 focus-visible:outline-[var(--ide-accent-bright)] ${
          isCollapsed ? 'h-8 w-8 justify-center' : 'h-8 w-full px-2.5'
        }`}
      >
        {isCollapsed ? (
          <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
        ) : (
          <>
            <PanelLeftClose className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Collapse</span>
          </>
        )}
      </button>
    </aside>
  );
}
