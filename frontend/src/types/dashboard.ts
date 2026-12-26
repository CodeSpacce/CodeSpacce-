import type { ProjectShareRole } from './sharing';
import type { LanguageId } from './workspace';

export type ProjectViewMode = 'grid' | 'list';

export type DashboardActivityType =
  | 'project_created'
  | 'project_opened'
  | 'file_saved'
  | 'code_executed'
  | 'project_deleted';

export interface DashboardProject {
  id: string;
  name: string;
  languageId: LanguageId;
  description?: string;
  fileCount: number;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
  ownerId?: number;
  role?: ProjectShareRole;
  source?: 'backend' | 'local-demo';
  isDemo?: boolean;
}

export interface CreateProjectInput {
  name: string;
  languageId: LanguageId;
  description?: string;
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
}
