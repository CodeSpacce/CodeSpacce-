import { apiRequest, ApiClientError, isApiConfigured } from '../api/client';
import { API_ENDPOINTS } from '../api/endpoints';
import type {
  CollaboratorRole,
  CreatedShareLinkResult,
  CreateShareLinkInput,
  InviteCollaboratorInput,
  ProjectMemberSummary,
  ProjectShareRole,
  ProjectSharingOverview,
  SharedProjectSummary,
  SharedProjectsState,
  ShareLinkSummary,
  ShareLinksSectionState,
  ShareMembersSectionState,
  ShareSectionError,
} from '../types/sharing';
import type { DashboardProject } from '../types/dashboard';
import {
  deriveProjectPermissions,
  isCloudProjectTarget,
  parseExplicitProjectRole,
  type EffectiveProjectPermissions,
} from '../utils/projectPermissions';
import { validateEmail } from '../utils/validation';
import { normalizeBackendLanguage, type BackendProjectResponse } from './dashboardService';

export interface BackendProjectMemberResponse {
  id: number;
  project_id: number;
  user_id: number;
  role: string;
  user_email?: string | null;
  user_name?: string | null;
  invited_by?: number | null;
  created_at: string;
}

export interface BackendShareLinkResponse {
  id: number;
  project_id: number;
  permission: string;
  expires_at?: string | null;
  revoked_at?: string | null;
  single_use: boolean;
  redeemed_at?: string | null;
  created_by: number;
  created_at: string;
}

export interface BackendShareLinkCreatedResponse extends BackendShareLinkResponse {
  share_token?: string | null;
  url?: string | null;
  share_url?: string | null;
}

export interface ResolveWorkspaceRoleParams {
  projectId?: string;
  projectSource?: 'backend' | 'local-demo';
  currentUserId?: number;
  accessToken?: string | null;
  apiConfigured?: boolean;
}

function normalizeShareRole(rawRole: string | null | undefined): ProjectShareRole {
  const lowered = rawRole?.trim().toLowerCase();
  if (lowered === 'owner' || lowered === 'editor') return lowered;
  return 'viewer';
}

export function mapBackendProjectMember(
  raw: BackendProjectMemberResponse
): ProjectMemberSummary {
  return {
    id: raw.id,
    projectId: raw.project_id,
    userId: raw.user_id,
    role: normalizeShareRole(raw.role),
    userEmail: raw.user_email ?? null,
    userName: raw.user_name ?? null,
    invitedBy: raw.invited_by ?? null,
    createdAt: raw.created_at,
  };
}

export function mapBackendShareLink(raw: BackendShareLinkResponse): ShareLinkSummary {
  const role = normalizeShareRole(raw.permission);
  return {
    id: raw.id,
    projectId: raw.project_id,
    permission: role === 'editor' ? 'editor' : 'viewer',
    expiresAt: raw.expires_at ?? null,
    revokedAt: raw.revoked_at ?? null,
    singleUse: Boolean(raw.single_use),
    redeemedAt: raw.redeemed_at ?? null,
    createdBy: raw.created_by,
    createdAt: raw.created_at,
  };
}

export interface LoadProjectSharingParams {
  projectId?: string;
  projectName?: string;
  projectSource?: 'backend' | 'local-demo';
  projectOwnerId?: number;
  currentUserId?: number;
  accessToken?: string | null;
}

export function isPersistedCloudProject(params: {
  projectId?: string;
  projectSource?: 'backend' | 'local-demo';
}): boolean {
  return isCloudProjectTarget(params);
}

export function classifySharingError(
  error: unknown,
  resourceLabel: string
): ShareSectionError {
  if (error instanceof ApiClientError) {
    if (error.code === 'NOT_CONFIGURED') {
      return {
        kind: 'endpoint-unavailable',
        statusCode: null,
        message: error.message,
        canRetry: false,
      };
    }

    if (error.status === 401) {
      return {
        kind: 'unauthorized',
        statusCode: 401,
        message:
          'Authentication required or session expired. Sign in again to load sharing status.',
        canRetry: false,
      };
    }

    if (error.status === 403) {
      const detail = error.message.trim();
      const isRbacDisabled = /(migration|rbac|not enabled|developer 2)/i.test(detail);
      if (isRbacDisabled) {
        return {
          kind: 'rbac-unavailable',
          statusCode: 403,
          message:
            detail ||
            'Project sharing and RBAC require backend database migration approval.',
          canRetry: false,
        };
      }
      return {
        kind: 'forbidden',
        statusCode: 403,
        message:
          detail || `You do not have permission to view ${resourceLabel} for this project.`,
        canRetry: false,
      };
    }

    if (error.status === 404) {
      const detail = error.message.trim();
      if (detail && detail.toLowerCase() !== 'not found' && /(invited user|member not found)/i.test(detail)) {
        return {
          kind: 'not-found',
          statusCode: 404,
          message: detail,
          canRetry: false,
        };
      }
      return {
        kind: 'endpoint-unavailable',
        statusCode: 404,
        message: `Backend sharing endpoint for ${resourceLabel} returned 404 (not mounted or project not found).`,
        canRetry: false,
      };
    }

    if (error.status === 409) {
      return {
        kind: 'conflict',
        statusCode: 409,
        message:
          error.message.trim() ||
          'Collaborator conflict: this user may already be invited or owns the project.',
        canRetry: false,
      };
    }

    if (error.status === 400 || error.status === 422) {
      return {
        kind: 'validation-error',
        statusCode: error.status,
        message: error.message.trim() || `Invalid request for ${resourceLabel}.`,
        canRetry: false,
      };
    }

    if (error.status === 501) {
      return {
        kind: 'endpoint-unavailable',
        statusCode: 501,
        message:
          error.message ||
          `Sharing ${resourceLabel} is not implemented on the backend server (501).`,
        canRetry: false,
      };
    }

    if (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT') {
      return {
        kind: 'network-error',
        statusCode: error.status || 0,
        message:
          error.message ||
          'Unable to reach the backend sharing service. Check your connection and try again.',
        canRetry: true,
      };
    }

    return {
      kind: 'error',
      statusCode: error.status || null,
      message: error.message || `Failed to load ${resourceLabel}.`,
      canRetry: error.status >= 500 || error.status === 0,
    };
  }

  return {
    kind: 'network-error',
    statusCode: 0,
    message:
      error instanceof Error
        ? error.message
        : `Network error while requesting ${resourceLabel}.`,
    canRetry: true,
  };
}

function buildLocalOnlyOverview(projectId?: string, projectName?: string): ProjectSharingOverview {
  return {
    projectId: projectId ?? null,
    projectName: projectName?.trim() || 'Quick Scratchpad',
    isCloudProject: false,
    availability: 'local-only',
    statusTitle: 'Local Scratchpad Project',
    statusMessage:
      'Local-only projects are stored solely in your browser and cannot be shared. Create or open a cloud-saved project while signed in to view sharing options.',
    isOwner: null,
    resolvedOwnerId: null,
    members: { status: 'idle', items: [], error: null },
    shareLinks: { status: 'idle', items: [], error: null },
    canRetry: false,
  };
}

export function validateCollaboratorInviteInput(input: {
  email: string;
  role: string;
}): {
  valid: boolean;
  email: string;
  role?: CollaboratorRole;
  error?: string;
} {
  const cleanedEmail = input.email.trim().toLowerCase();
  const emailError = validateEmail(cleanedEmail, 'Collaborator email is required.');
  if (emailError) {
    return { valid: false, email: cleanedEmail, error: emailError };
  }
  if (cleanedEmail.length > 255) {
    return {
      valid: false,
      email: cleanedEmail,
      error: 'Email address must be 255 characters or fewer.',
    };
  }
  const normalizedRole = input.role.trim().toLowerCase();
  if (normalizedRole !== 'viewer' && normalizedRole !== 'editor') {
    return {
      valid: false,
      email: cleanedEmail,
      error: 'Collaborator role must be Viewer or Editor.',
    };
  }
  return {
    valid: true,
    email: cleanedEmail,
    role: normalizedRole,
  };
}

export function canManageCollaborators(
  overview: ProjectSharingOverview | null | undefined
): boolean {
  return Boolean(
    overview &&
      overview.isCloudProject &&
      overview.isOwner === true &&
      overview.availability === 'available' &&
      overview.members.status === 'ready'
  );
}

export function upsertCollaboratorInList(
  members: ReadonlyArray<ProjectMemberSummary>,
  nextMember: ProjectMemberSummary
): ProjectMemberSummary[] {
  const existingIndex = members.findIndex((m) => m.userId === nextMember.userId);
  if (existingIndex === -1) {
    return [...members, nextMember];
  }
  return members.map((m, idx) => (idx === existingIndex ? nextMember : m));
}

export const SHARE_LINK_MIN_EXPIRY_HOURS = 1;
export const SHARE_LINK_MAX_EXPIRY_HOURS = 24 * 30;

export function validateShareLinkInput(input: CreateShareLinkInput): {
  valid: boolean;
  permission?: CollaboratorRole;
  expiresInHours?: number | null;
  singleUse: boolean;
  error?: string;
} {
  const normalizedPermission = String(input.permission ?? '').trim().toLowerCase();
  if (normalizedPermission !== 'viewer' && normalizedPermission !== 'editor') {
    return {
      valid: false,
      singleUse: Boolean(input.singleUse),
      error: 'Share link permission must be Viewer or Editor.',
    };
  }

  let expiresInHours: number | null = null;
  if (input.expiresInHours !== undefined && input.expiresInHours !== null) {
    const parsed = Number(input.expiresInHours);
    if (
      !Number.isInteger(parsed) ||
      parsed < SHARE_LINK_MIN_EXPIRY_HOURS ||
      parsed > SHARE_LINK_MAX_EXPIRY_HOURS
    ) {
      return {
        valid: false,
        singleUse: Boolean(input.singleUse),
        error: `Expiry must be a whole number between ${SHARE_LINK_MIN_EXPIRY_HOURS} and ${SHARE_LINK_MAX_EXPIRY_HOURS} hours.`,
      };
    }
    expiresInHours = parsed;
  }

  return {
    valid: true,
    permission: normalizedPermission,
    expiresInHours,
    singleUse: Boolean(input.singleUse),
  };
}

/**
 * Validate a share URL returned by the backend before rendering or copying it.
 * Rejects javascript:, data:, protocol-relative, and malformed URLs.
 */
export function validateSafeShareUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') ? null : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function canManageShareLinks(
  overview: ProjectSharingOverview | null | undefined,
  permissions?: EffectiveProjectPermissions | null
): boolean {
  if (permissions && !permissions.canManageShareLinks) {
    return false;
  }
  return Boolean(
    overview &&
      overview.isCloudProject &&
      overview.isOwner === true &&
      overview.availability === 'available' &&
      overview.shareLinks.status === 'ready'
  );
}

export function upsertShareLinkInList(
  links: ReadonlyArray<ShareLinkSummary>,
  nextLink: ShareLinkSummary
): ShareLinkSummary[] {
  const existingIndex = links.findIndex((item) => item.id === nextLink.id);
  if (existingIndex === -1) {
    return [nextLink, ...links];
  }
  return links.map((item, idx) => (idx === existingIndex ? nextLink : item));
}

export async function copyShareValue(
  value: string,
  label = 'value'
): Promise<{ ok: boolean; error?: string }> {
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: false, error: `No ${label} is available to copy.` };
  }
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.writeText !== 'function'
  ) {
    return {
      ok: false,
      error: `Clipboard access is unavailable in this browser. Please copy the ${label} manually.`,
    };
  }
  try {
    await navigator.clipboard.writeText(trimmed);
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: `Unable to copy ${label} to clipboard. Please copy it manually.`,
    };
  }
}

export function sanitizeShareLinkErrorMessage(
  message: string,
  secretToken?: string | null
): string {
  if (!secretToken || secretToken.length < 4) return message;
  return message.split(secretToken).join('[redacted]');
}

export interface BackendSharedProjectResponse {
  id: number | string;
  name: string;
  description?: string | null;
  language?: string | null;
  file_count?: number | null;
  owner_id?: number | null;
  owner_name?: string | null;
  owner_email?: string | null;
  role?: string | null;
  permission?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  last_opened_at?: string | null;
}

export interface LoadSharedProjectsParams {
  accessToken?: string | null;
  apiConfigured?: boolean;
}

function parseTimestampMs(raw: string | null | undefined): number {
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function mapBackendSharedProject(
  raw: BackendSharedProjectResponse
): SharedProjectSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const rawId = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!rawId || !rawName) return null;

  const parsedRole = parseExplicitProjectRole(raw.role ?? raw.permission);
  // Never assume OWNER for entries returned from the Shared With Me listing.
  const role: CollaboratorRole | null =
    parsedRole === 'viewer' || parsedRole === 'editor' ? parsedRole : null;

  const ownerName =
    typeof raw.owner_name === 'string' && raw.owner_name.trim() ? raw.owner_name.trim() : null;
  const ownerEmail =
    typeof raw.owner_email === 'string' && raw.owner_email.trim() ? raw.owner_email.trim() : null;

  const createdAt = parseTimestampMs(raw.created_at);
  const updatedAt = parseTimestampMs(raw.updated_at) || createdAt;
  const lastOpenedAt = parseTimestampMs(raw.last_opened_at);

  return {
    id: rawId,
    name: rawName,
    description:
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description.trim()
        : undefined,
    languageId: normalizeBackendLanguage(raw.language, rawName),
    fileCount:
      typeof raw.file_count === 'number' && Number.isFinite(raw.file_count) && raw.file_count >= 0
        ? Math.floor(raw.file_count)
        : undefined,
    ownerId: typeof raw.owner_id === 'number' && Number.isFinite(raw.owner_id) ? raw.owner_id : undefined,
    ownerName,
    ownerEmail,
    role,
    createdAt,
    updatedAt,
    lastOpenedAt: lastOpenedAt > 0 ? lastOpenedAt : undefined,
  };
}

export function sharedProjectToDashboardProject(shared: SharedProjectSummary): DashboardProject {
  return {
    id: shared.id,
    name: shared.name,
    languageId: shared.languageId,
    description: shared.description,
    fileCount: shared.fileCount ?? 0,
    createdAt: shared.createdAt,
    updatedAt: shared.updatedAt,
    lastOpenedAt: shared.lastOpenedAt ?? shared.updatedAt,
    ownerId: shared.ownerId,
    role: shared.role ?? undefined,
    source: 'backend',
    isDemo: false,
  };
}

export const sharingService = {
  isPersistedCloudProject,
  validateCollaboratorInviteInput,
  canManageCollaborators,
  upsertCollaboratorInList,
  validateShareLinkInput,
  validateSafeShareUrl,
  canManageShareLinks,
  upsertShareLinkInList,
  copyShareValue,
  mapBackendSharedProject,
  sharedProjectToDashboardProject,

  async loadSharedProjects(params: LoadSharedProjectsParams = {}): Promise<SharedProjectsState> {
    if (!(params.apiConfigured ?? isApiConfigured())) {
      return {
        status: 'unconfigured',
        items: [],
        error: null,
        message:
          'Backend API URL is not configured (VITE_API_BASE_URL), so shared projects cannot be loaded.',
        canRetry: false,
      };
    }

    if (!params.accessToken) {
      const authError: ShareSectionError = {
        kind: 'unauthorized',
        statusCode: 401,
        message: 'Sign in with a valid account session to view projects shared with you.',
        canRetry: false,
      };
      return {
        status: 'unauthorized',
        items: [],
        error: authError,
        message: authError.message,
        canRetry: false,
      };
    }

    try {
      const response = await apiRequest<BackendSharedProjectResponse[]>(
        API_ENDPOINTS.projects.shared,
        { method: 'GET' }
      );

      if (!Array.isArray(response)) {
        const formatError: ShareSectionError = {
          kind: 'error',
          statusCode: 200,
          message: 'Received an unexpected shared projects payload from the server.',
          canRetry: true,
        };
        return {
          status: 'error',
          items: [],
          error: formatError,
          message: formatError.message,
          canRetry: true,
        };
      }

      if (response.length === 0) {
        return {
          status: 'empty',
          items: [],
          error: null,
          message: null,
          canRetry: false,
        };
      }

      const mapped: SharedProjectSummary[] = [];
      for (const entry of response) {
        const item = mapBackendSharedProject(entry);
        if (!item) {
          const invalidItemError: ShareSectionError = {
            kind: 'error',
            statusCode: 200,
            message: 'Shared projects response contained an invalid project entry.',
            canRetry: true,
          };
          return {
            status: 'error',
            items: [],
            error: invalidItemError,
            message: invalidItemError.message,
            canRetry: true,
          };
        }
        mapped.push(item);
      }

      return {
        status: 'ready',
        items: mapped,
        error: null,
        message: null,
        canRetry: false,
      };
    } catch (error) {
      const classified = classifySharingError(error, 'shared projects');

      if (classified.kind === 'unauthorized') {
        return {
          status: 'unauthorized',
          items: [],
          error: classified,
          message: classified.message,
          canRetry: false,
        };
      }

      if (classified.kind === 'forbidden') {
        return {
          status: 'forbidden',
          items: [],
          error: classified,
          message: classified.message,
          canRetry: false,
        };
      }

      if (classified.kind === 'rbac-unavailable' || classified.kind === 'endpoint-unavailable') {
        return {
          status: 'unavailable',
          items: [],
          error: classified,
          message:
            classified.statusCode === 404
              ? 'The shared projects API (GET /projects/shared) is not available on the backend server yet.'
              : classified.message,
          canRetry: true,
        };
      }

      return {
        status: 'error',
        items: [],
        error: classified,
        message: classified.message,
        canRetry: true,
      };
    }
  },

  async resolveWorkspacePermissions(
    params: ResolveWorkspaceRoleParams
  ): Promise<EffectiveProjectPermissions> {
    const cleanProjectId = params.projectId?.trim();
    if (
      !isPersistedCloudProject({
        projectId: cleanProjectId,
        projectSource: params.projectSource,
      }) ||
      !cleanProjectId
    ) {
      return deriveProjectPermissions({
        projectId: cleanProjectId,
        projectSource: params.projectSource,
        resolutionStatus: 'local',
        role: null,
      });
    }

    if (!(params.apiConfigured ?? isApiConfigured())) {
      return deriveProjectPermissions({
        projectId: cleanProjectId,
        projectSource: params.projectSource,
        resolutionStatus: 'unavailable',
        role: null,
        statusMessage:
          'Backend API URL is not configured, so your project role could not be verified.',
      });
    }

    if (!params.accessToken || typeof params.currentUserId !== 'number') {
      return deriveProjectPermissions({
        projectId: cleanProjectId,
        projectSource: params.projectSource,
        resolutionStatus: 'unauthorized',
        role: null,
        statusMessage:
          'Sign in with a valid account session to verify your permissions for this project.',
      });
    }

    let resolvedOwnerId: number | null = null;
    let projectErrorKind: ShareSectionError['kind'] | null = null;
    let projectErrorMessage: string | null = null;

    try {
      const project = await apiRequest<
        BackendProjectResponse & { role?: unknown; permission?: unknown }
      >(API_ENDPOINTS.projects.byId(cleanProjectId), { method: 'GET' });

      resolvedOwnerId = typeof project?.owner_id === 'number' ? project.owner_id : null;
      const explicitRole = parseExplicitProjectRole(project?.role ?? project?.permission);
      if (explicitRole) {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'resolved',
          role: explicitRole,
          resolvedOwnerId,
        });
      }

      if (resolvedOwnerId !== null && resolvedOwnerId === params.currentUserId) {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'resolved',
          role: 'owner',
          resolvedOwnerId,
        });
      }
    } catch (projectError) {
      const classified = classifySharingError(projectError, 'project metadata');
      projectErrorKind = classified.kind;
      projectErrorMessage = classified.message;
      if (classified.kind === 'unauthorized') {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'unauthorized',
          role: null,
          statusMessage: classified.message,
        });
      }
      if (classified.kind === 'network-error') {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'error',
          role: null,
          statusMessage: classified.message,
          canRetry: true,
        });
      }
    }

    try {
      const rawMembers = await apiRequest<BackendProjectMemberResponse[]>(
        API_ENDPOINTS.projects.members(cleanProjectId),
        { method: 'GET' }
      );
      if (!Array.isArray(rawMembers)) {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'error',
          role: null,
          resolvedOwnerId,
          statusMessage: 'Invalid collaborator role response from server.',
          canRetry: true,
        });
      }

      const matchingMember = rawMembers.find(
        (member) => member.user_id === params.currentUserId
      );
      if (!matchingMember) {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'forbidden',
          role: null,
          resolvedOwnerId,
          statusMessage:
            'Your account does not have an assigned collaborator role on this project.',
        });
      }

      const memberRole = parseExplicitProjectRole(matchingMember.role);
      if (!memberRole) {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'unavailable',
          role: null,
          resolvedOwnerId,
          statusMessage:
            'Server returned an unrecognized collaborator role; editing remains locked.',
        });
      }

      return deriveProjectPermissions({
        projectId: cleanProjectId,
        projectSource: params.projectSource,
        resolutionStatus: 'resolved',
        role: memberRole,
        resolvedOwnerId,
      });
    } catch (membersError) {
      const classified = classifySharingError(membersError, 'collaborator role');
      if (classified.kind === 'unauthorized') {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'unauthorized',
          role: null,
          resolvedOwnerId,
          statusMessage: classified.message,
        });
      }
      if (classified.kind === 'forbidden' || projectErrorKind === 'forbidden') {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'forbidden',
          role: null,
          resolvedOwnerId,
          statusMessage:
            classified.kind === 'forbidden'
              ? classified.message
              : projectErrorMessage || classified.message,
        });
      }
      if (classified.kind === 'rbac-unavailable' || classified.kind === 'endpoint-unavailable') {
        return deriveProjectPermissions({
          projectId: cleanProjectId,
          projectSource: params.projectSource,
          resolutionStatus: 'unavailable',
          role: null,
          resolvedOwnerId,
          statusMessage: classified.message,
        });
      }
      return deriveProjectPermissions({
        projectId: cleanProjectId,
        projectSource: params.projectSource,
        resolutionStatus: 'error',
        role: null,
        resolvedOwnerId,
        statusMessage: classified.message,
        canRetry: classified.canRetry,
      });
    }
  },

  async listProjectMembers(projectId: string): Promise<ProjectMemberSummary[]> {
    const response = await apiRequest<BackendProjectMemberResponse[]>(
      API_ENDPOINTS.projects.members(projectId),
      { method: 'GET' }
    );
    return Array.isArray(response) ? response.map(mapBackendProjectMember) : [];
  },

  async inviteProjectMember(
    projectId: string,
    input: InviteCollaboratorInput
  ): Promise<ProjectMemberSummary> {
    const checked = validateCollaboratorInviteInput(input);
    if (!checked.valid || !checked.role) {
      throw new ApiClientError({
        status: 422,
        code: 'VALIDATION_ERROR',
        message: checked.error || 'Valid collaborator email and role are required.',
      });
    }
    const created = await apiRequest<BackendProjectMemberResponse>(
      API_ENDPOINTS.projects.members(projectId),
      {
        method: 'POST',
        body: JSON.stringify({
          email: checked.email,
          role: checked.role,
        }),
      }
    );
    return mapBackendProjectMember(created);
  },

  async updateProjectMemberRole(
    projectId: string,
    userId: number,
    role: CollaboratorRole
  ): Promise<ProjectMemberSummary> {
    if (role !== 'viewer' && role !== 'editor') {
      throw new ApiClientError({
        status: 422,
        code: 'VALIDATION_ERROR',
        message: 'Collaborator role must be Viewer or Editor.',
      });
    }
    const updated = await apiRequest<BackendProjectMemberResponse>(
      API_ENDPOINTS.projects.memberById(projectId, userId),
      {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }
    );
    return mapBackendProjectMember(updated);
  },

  async removeProjectMember(projectId: string, userId: number): Promise<void> {
    await apiRequest<void>(API_ENDPOINTS.projects.memberById(projectId, userId), {
      method: 'DELETE',
    });
  },

  async listProjectShareLinks(projectId: string): Promise<ShareLinkSummary[]> {
    const response = await apiRequest<BackendShareLinkResponse[]>(
      API_ENDPOINTS.projects.shareLinks(projectId),
      { method: 'GET' }
    );
    return Array.isArray(response) ? response.map(mapBackendShareLink) : [];
  },

  async createProjectShareLink(
    projectId: string,
    input: CreateShareLinkInput
  ): Promise<CreatedShareLinkResult> {
    const checked = validateShareLinkInput(input);
    if (!checked.valid || !checked.permission) {
      throw new ApiClientError({
        status: 422,
        code: 'VALIDATION_ERROR',
        message: checked.error || 'Invalid share link settings.',
      });
    }

    const created = await apiRequest<BackendShareLinkCreatedResponse>(
      API_ENDPOINTS.projects.shareLinks(projectId),
      {
        method: 'POST',
        body: JSON.stringify({
          permission: checked.permission,
          expires_in_hours: checked.expiresInHours ?? null,
          single_use: checked.singleUse,
        }),
      }
    );

    const shareUrl = validateSafeShareUrl(created?.share_url ?? created?.url ?? null);
    const rawToken =
      typeof created?.share_token === 'string' && created.share_token.trim()
        ? created.share_token.trim()
        : null;

    return {
      link: mapBackendShareLink(created),
      shareUrl,
      shareToken: rawToken,
    };
  },

  async revokeProjectShareLink(projectId: string, linkId: number): Promise<ShareLinkSummary> {
    if (!Number.isInteger(linkId) || linkId <= 0) {
      throw new ApiClientError({
        status: 422,
        code: 'VALIDATION_ERROR',
        message: 'A valid share link ID is required to revoke a link.',
      });
    }
    const revoked = await apiRequest<BackendShareLinkResponse>(
      API_ENDPOINTS.projects.shareLinkById(projectId, linkId),
      { method: 'DELETE' }
    );
    return mapBackendShareLink(revoked);
  },

  async loadProjectSharingOverview(
    params: LoadProjectSharingParams
  ): Promise<ProjectSharingOverview> {
    const cleanProjectId = params.projectId?.trim();
    const fallbackName =
      params.projectName?.trim() ||
      (cleanProjectId && /^\d+$/.test(cleanProjectId) ? `Project #${cleanProjectId}` : 'Quick Scratchpad');

    if (
      !isPersistedCloudProject({
        projectId: cleanProjectId,
        projectSource: params.projectSource,
      }) ||
      !cleanProjectId
    ) {
      return buildLocalOnlyOverview(cleanProjectId, params.projectName);
    }

    if (!isApiConfigured()) {
      return {
        projectId: cleanProjectId,
        projectName: fallbackName,
        isCloudProject: true,
        availability: 'unconfigured',
        statusTitle: 'Backend API Not Configured',
        statusMessage:
          'VITE_API_BASE_URL is not configured, so cloud sharing information cannot be retrieved from the server.',
        isOwner: null,
        resolvedOwnerId: null,
        members: { status: 'idle', items: [], error: null },
        shareLinks: { status: 'idle', items: [], error: null },
        canRetry: false,
      };
    }

    if (!params.accessToken) {
      const authError: ShareSectionError = {
        kind: 'unauthorized',
        statusCode: 401,
        message: 'Sign in with a valid account session to inspect project sharing status.',
        canRetry: false,
      };
      return {
        projectId: cleanProjectId,
        projectName: fallbackName,
        isCloudProject: true,
        availability: 'unauthorized',
        statusTitle: 'Sign In Required',
        statusMessage: authError.message,
        isOwner: null,
        resolvedOwnerId: null,
        members: { status: 'unauthorized', items: [], error: authError },
        shareLinks: { status: 'unauthorized', items: [], error: authError },
        canRetry: false,
      };
    }

    let resolvedOwnerId: number | null =
      typeof params.projectOwnerId === 'number' ? params.projectOwnerId : null;
    let resolvedProjectName = fallbackName;

    // Resolve authoritative owner_id from backend before attempting owner-only requests.
    if (resolvedOwnerId === null) {
      try {
        const project = await apiRequest<BackendProjectResponse>(
          API_ENDPOINTS.projects.byId(cleanProjectId),
          { method: 'GET' }
        );
        if (typeof project?.owner_id === 'number') {
          resolvedOwnerId = project.owner_id;
        }
        if (project?.name?.trim()) {
          resolvedProjectName = project.name.trim();
        }
      } catch (projectError) {
        const classified = classifySharingError(projectError, 'project metadata');
        if (classified.kind === 'unauthorized' || classified.kind === 'network-error') {
          return {
            projectId: cleanProjectId,
            projectName: resolvedProjectName,
            isCloudProject: true,
            availability: classified.kind === 'unauthorized' ? 'unauthorized' : 'error',
            statusTitle:
              classified.kind === 'unauthorized'
                ? 'Authentication Required'
                : 'Connection Error',
            statusMessage: classified.message,
            isOwner: null,
            resolvedOwnerId: null,
            members: { status: classified.kind, items: [], error: classified },
            shareLinks: { status: classified.kind, items: [], error: classified },
            canRetry: classified.canRetry,
          };
        }
      }
    }

    // Never assume the signed-in user is the project owner unless IDs match positively.
    const isOwner: boolean | null =
      resolvedOwnerId !== null && typeof params.currentUserId === 'number'
        ? resolvedOwnerId === params.currentUserId
        : null;

    let membersSection: ShareMembersSectionState;
    try {
      const items = await this.listProjectMembers(cleanProjectId);
      membersSection = { status: 'ready', items, error: null };
    } catch (error) {
      const err = classifySharingError(error, 'collaborators');
      membersSection = { status: err.kind, items: [], error: err };
    }

    let shareLinksSection: ShareLinksSectionState;
    if (membersSection.status === 'unauthorized') {
      shareLinksSection = {
        status: 'unauthorized',
        items: [],
        error: membersSection.error,
      };
    } else if (membersSection.status === 'network-error') {
      shareLinksSection = {
        status: 'network-error',
        items: [],
        error: membersSection.error,
      };
    } else if (membersSection.status === 'rbac-unavailable') {
      shareLinksSection = {
        status: 'rbac-unavailable',
        items: [],
        error: membersSection.error,
      };
    } else if (membersSection.status === 'endpoint-unavailable') {
      shareLinksSection = {
        status: 'endpoint-unavailable',
        items: [],
        error: membersSection.error,
      };
    } else if (isOwner === false) {
      shareLinksSection = {
        status: 'role-restricted',
        items: [],
        error: null,
        note: 'Share links can only be viewed or managed by the project owner.',
      };
    } else if (isOwner === null) {
      shareLinksSection = {
        status: 'role-restricted',
        items: [],
        error: null,
        note: 'Project ownership could not be verified for this session, so owner-only share links were not requested.',
      };
    } else {
      try {
        const items = await this.listProjectShareLinks(cleanProjectId);
        shareLinksSection = { status: 'ready', items, error: null };
      } catch (error) {
        const err = classifySharingError(error, 'share links');
        shareLinksSection = { status: err.kind, items: [], error: err };
      }
    }

    const canRetry = Boolean(
      membersSection.error?.canRetry || shareLinksSection.error?.canRetry
    );

    if (
      membersSection.status === 'unauthorized' ||
      shareLinksSection.status === 'unauthorized'
    ) {
      return {
        projectId: cleanProjectId,
        projectName: resolvedProjectName,
        isCloudProject: true,
        availability: 'unauthorized',
        statusTitle: 'Authentication Required',
        statusMessage:
          membersSection.error?.message ??
          shareLinksSection.error?.message ??
          'Sign in again to view sharing information.',
        isOwner,
        resolvedOwnerId,
        members: membersSection,
        shareLinks: shareLinksSection,
        canRetry,
      };
    }

    if (
      membersSection.status === 'network-error' ||
      shareLinksSection.status === 'network-error'
    ) {
      return {
        projectId: cleanProjectId,
        projectName: resolvedProjectName,
        isCloudProject: true,
        availability: 'error',
        statusTitle: 'Sharing Service Unreachable',
        statusMessage:
          membersSection.error?.message ??
          shareLinksSection.error?.message ??
          'Unable to reach the backend server.',
        isOwner,
        resolvedOwnerId,
        members: membersSection,
        shareLinks: shareLinksSection,
        canRetry: true,
      };
    }

    if (
      membersSection.status === 'rbac-unavailable' ||
      shareLinksSection.status === 'rbac-unavailable'
    ) {
      return {
        projectId: cleanProjectId,
        projectName: resolvedProjectName,
        isCloudProject: true,
        availability: 'unavailable',
        statusTitle: 'Backend Sharing Disabled',
        statusMessage:
          membersSection.error?.message ??
          shareLinksSection.error?.message ??
          'Project sharing awaits backend RBAC database migration approval.',
        isOwner,
        resolvedOwnerId,
        members: membersSection,
        shareLinks: shareLinksSection,
        canRetry,
      };
    }

    if (
      membersSection.status === 'endpoint-unavailable' ||
      shareLinksSection.status === 'endpoint-unavailable'
    ) {
      return {
        projectId: cleanProjectId,
        projectName: resolvedProjectName,
        isCloudProject: true,
        availability: 'unavailable',
        statusTitle: 'Sharing Endpoints Unavailable',
        statusMessage:
          membersSection.error?.message ??
          shareLinksSection.error?.message ??
          'Backend sharing routes are unavailable on this server.',
        isOwner,
        resolvedOwnerId,
        members: membersSection,
        shareLinks: shareLinksSection,
        canRetry,
      };
    }

    if (membersSection.status === 'forbidden' || shareLinksSection.status === 'forbidden') {
      return {
        projectId: cleanProjectId,
        projectName: resolvedProjectName,
        isCloudProject: true,
        availability: 'restricted',
        statusTitle: 'Permission Restricted',
        statusMessage:
          membersSection.error?.message ??
          shareLinksSection.error?.message ??
          'Your current project permissions restrict access to sharing details.',
        isOwner,
        resolvedOwnerId,
        members: membersSection,
        shareLinks: shareLinksSection,
        canRetry,
      };
    }

    if (membersSection.status === 'error' || shareLinksSection.status === 'error') {
      return {
        projectId: cleanProjectId,
        projectName: resolvedProjectName,
        isCloudProject: true,
        availability: 'error',
        statusTitle: 'Unable to Load Sharing Status',
        statusMessage:
          membersSection.error?.message ??
          shareLinksSection.error?.message ??
          'An unexpected backend error occurred while loading sharing details.',
        isOwner,
        resolvedOwnerId,
        members: membersSection,
        shareLinks: shareLinksSection,
        canRetry,
      };
    }

    if (isOwner === false) {
      return {
        projectId: cleanProjectId,
        projectName: resolvedProjectName,
        isCloudProject: true,
        availability: 'restricted',
        statusTitle: 'Shared Project Access',
        statusMessage:
          'Collaborator roster loaded. Only the project owner can view or manage share links.',
        isOwner: false,
        resolvedOwnerId,
        members: membersSection,
        shareLinks: shareLinksSection,
        canRetry: false,
      };
    }

    if (isOwner === null) {
      return {
        projectId: cleanProjectId,
        projectName: resolvedProjectName,
        isCloudProject: true,
        availability: 'restricted',
        statusTitle: 'Owner Confirmation Pending',
        statusMessage:
          'Collaborator roster loaded, while owner-only share links remain hidden until ownership is verified.',
        isOwner: null,
        resolvedOwnerId,
        members: membersSection,
        shareLinks: shareLinksSection,
        canRetry: false,
      };
    }

    return {
      projectId: cleanProjectId,
      projectName: resolvedProjectName,
      isCloudProject: true,
      availability: 'available',
      statusTitle: 'Sharing Ready',
      statusMessage:
        'Connected to backend project sharing endpoints. Invite collaborators or manage member access below.',
      isOwner: true,
      resolvedOwnerId,
      members: membersSection,
      shareLinks: shareLinksSection,
      canRetry: false,
    };
  },
};
