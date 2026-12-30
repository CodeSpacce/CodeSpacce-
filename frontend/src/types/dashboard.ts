import type { ProjectShareRole } from './sharing';
import type { LanguageId } from './workspace';

export type ProjectViewMode = 'grid' | 'list';

export type DashboardActivityType =
  | 'project_created'
  | 'project_opened'
  | 'file_saved'
  | 'code_executed'
  | 'project_deleted';

export interface BackendProjectResponse {
  id: number;
  name: string;
  description: string | null;
  owner_id: number;
  created_at: string;
  updated_at: string;
}

export interface DashboardProject {
  id: string;
  name: string;
  languageId: LanguageId;
  description?: string;
  fileCount: number;
  ownerId?: number;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
  role?: ProjectShareRole;
  source?: 'backend' | 'local-demo';
  isDemo?: boolean;
}

export interface CreateProjectInput {
  name: string;
  languageId: LanguageId;
  description?: string;
}

export interface RenameProjectInput {
  name: string;
  description?: string | null;
}

export interface CreateProjectErrors {
  name?: string;
  description?: string;
}

export interface DashboardActivityItem {
  id: string;
  type: DashboardActivityType;
  projectId?: string;
  projectName: string;
  languageId?: LanguageId;
  summary: string;
  timestamp: number;
  isDemo: boolean;
}

export interface DashboardNotification {
  id: string;
  title: string;
  description: string;
  createdAt: number;
  read: boolean;
  isDemo: boolean;
}

export interface DashboardSnapshot {
  projects: DashboardProject[];
  activities: DashboardActivityItem[];
  notifications: DashboardNotification[];
  source: 'backend' | 'local-demo';
  totalProjectsCount?: number | null;
  hasMoreProjects?: boolean;
}
