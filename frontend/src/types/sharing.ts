import type { LanguageId } from './workspace';

export type ProjectShareRole = 'owner' | 'editor' | 'viewer';

export type CollaboratorRole = Exclude<ProjectShareRole, 'owner'>;

export interface SharedProjectSummary {
  id: string;
  name: string;
  description?: string;
  languageId: LanguageId;
  fileCount?: number;
  ownerId?: number;
  ownerName: string | null;
  ownerEmail: string | null;
  role: CollaboratorRole | null;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number;
}

export type SharedProjectsStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'empty'
  | 'unconfigured'
  | 'unauthorized'
  | 'forbidden'
  | 'unavailable'
  | 'error';

export interface SharedProjectsState {
  status: SharedProjectsStatus;
  items: SharedProjectSummary[];
  error: ShareSectionError | null;
  message: string | null;
  canRetry: boolean;
}

export type CollaborationConnectionState =
  | 'local-only'
  | 'checking'
  | 'unsupported'
  | 'unauthorized'
  | 'restricted'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export interface RealtimeCapabilitySupport {
  websocketEndpointAvailable: boolean;
  presenceSupported: boolean;
  codeSyncProtocolSupported: boolean;
  cursorSharingSupported: boolean;
  optimisticConcurrencyContractDocumented: boolean;
}

export interface CollaborationStatusSnapshot {
  mode: 'local' | 'cloud';
  projectId: string | null;
  state: CollaborationConnectionState;
  statusLabel: string;
  detailMessage: string;
  canParticipateInEdits: boolean;
  capabilities: RealtimeCapabilitySupport;
  missingBackendRequirements: ReadonlyArray<string>;
  activeConflictCount: number;
}

export interface InviteCollaboratorInput {
  email: string;
  role: CollaboratorRole;
}

export interface ProjectMemberSummary {
  id: number;
  projectId: number;
  userId: number;
  role: ProjectShareRole;
  userEmail: string | null;
  userName: string | null;
  invitedBy: number | null;
  createdAt: string;
}

export interface ShareLinkSummary {
  id: number;
  projectId: number;
  permission: CollaboratorRole;
  expiresAt: string | null;
  revokedAt: string | null;
  singleUse: boolean;
  redeemedAt: string | null;
  createdBy: number;
  createdAt: string;
}

export interface CreateShareLinkInput {
  permission: CollaboratorRole;
  expiresInHours?: number | null;
  singleUse?: boolean;
}

export interface CreatedShareLinkResult {
  link: ShareLinkSummary;
  shareUrl: string | null;
  shareToken: string | null;
}

export interface ShareLinkActionFeedback {
  type: 'success' | 'error';
  message: string;
  error?: ShareSectionError | null;
}

export type ShareSectionStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'role-restricted'
  | 'unauthorized'
  | 'forbidden'
  | 'rbac-unavailable'
  | 'conflict'
  | 'validation-error'
  | 'not-found'
  | 'endpoint-unavailable'
  | 'network-error'
  | 'error';

export interface ShareSectionError {
  kind: Exclude<ShareSectionStatus, 'idle' | 'loading' | 'ready' | 'role-restricted'>;
  statusCode: number | null;
  message: string;
  canRetry: boolean;
}

export interface ShareMembersSectionState {
  status: ShareSectionStatus;
  items: ProjectMemberSummary[];
  error: ShareSectionError | null;
}

export interface ShareLinksSectionState {
  status: ShareSectionStatus;
  items: ShareLinkSummary[];
  error: ShareSectionError | null;
  note?: string;
}

export type ShareProjectAvailability =
  | 'local-only'
  | 'unconfigured'
  | 'unauthorized'
  | 'available'
  | 'restricted'
  | 'unavailable'
  | 'error';

export interface CollaboratorActionFeedback {
  type: 'success' | 'error';
  message: string;
  error?: ShareSectionError | null;
}

export interface ProjectSharingOverview {
  projectId: string | null;
  projectName: string;
  isCloudProject: boolean;
  availability: ShareProjectAvailability;
  statusTitle: string;
  statusMessage: string;
  isOwner: boolean | null;
  resolvedOwnerId: number | null;
  members: ShareMembersSectionState;
  shareLinks: ShareLinksSectionState;
  canRetry: boolean;
}
