import type { ProjectShareRole } from '../types/sharing';

export type ProjectPermissionResolutionStatus =
  | 'local'
  | 'loading'
  | 'resolved'
  | 'unauthorized'
  | 'forbidden'
  | 'unavailable'
  | 'error';

export type ProjectRoleBadgeTone =
  | 'owner'
  | 'editor'
  | 'viewer'
  | 'local'
  | 'loading'
  | 'restricted';

export interface ProjectRoleIndicator {
  shortLabel: 'OWNER' | 'EDITOR' | 'VIEWER' | 'LOCAL' | 'CHECKING' | 'RESTRICTED' | 'LOCKED';
  badgeText: string;
  tone: ProjectRoleBadgeTone;
  tooltip: string;
  bannerTitle: string | null;
  bannerDescription: string | null;
}

export interface ResolveProjectPermissionsInput {
  projectId?: string | null;
  projectSource?: 'backend' | 'local-demo';
  resolutionStatus: ProjectPermissionResolutionStatus;
  role: ProjectShareRole | null;
  statusMessage?: string | null;
  resolvedOwnerId?: number | null;
  canRetry?: boolean;
}

export interface EffectiveProjectPermissions {
  mode: 'local' | 'cloud';
  projectId: string | null;
  role: ProjectShareRole | null;
  resolutionStatus: ProjectPermissionResolutionStatus;
  statusMessage: string | null;
  resolvedOwnerId: number | null;
  isOwner: boolean;
  isReadOnly: boolean;
  canViewFiles: boolean;
  canEditFiles: boolean;
  canCreateFiles: boolean;
  canCreateFolders: boolean;
  canRenameFiles: boolean;
  canMoveFiles: boolean;
  canDeleteFiles: boolean;
  canUploadFiles: boolean;
  canSaveFiles: boolean;
  canFormatCode: boolean;
  canChangeCompilerVersion: boolean;
  canExportFiles: boolean;
  canManageCollaborators: boolean;
  canManageShareLinks: boolean;
  canManageSharing: boolean;
  canDeleteProject: boolean;
  canRetryRoleResolution: boolean;
  indicator: ProjectRoleIndicator;
}

/**
 * Determine whether a workspace target refers to a persisted backend project ID.
 */
export function isCloudProjectTarget(params: {
  projectId?: string | null;
  projectSource?: 'backend' | 'local-demo';
}): boolean {
  if (!params.projectId || !/^\d+$/.test(params.projectId.trim())) {
    return false;
  }
  return params.projectSource !== 'local-demo';
}

/**
 * Strictly parse an authoritative role string from backend metadata.
 * Unknown or empty values return null so callers fail closed instead of escalating privileges.
 */
export function parseExplicitProjectRole(rawRole: unknown): ProjectShareRole | null {
  if (typeof rawRole !== 'string') return null;
  const normalized = rawRole.trim().toLowerCase();
  if (normalized === 'owner' || normalized === 'editor' || normalized === 'viewer') {
    return normalized;
  }
  return null;
}

/**
 * Derive centralized UI capabilities and role indicators from project mode and resolved backend role.
 */
export function deriveProjectPermissions(
  input: ResolveProjectPermissionsInput
): EffectiveProjectPermissions {
  const cleanProjectId = input.projectId?.trim() || null;
  const isCloud = isCloudProjectTarget({
    projectId: cleanProjectId,
    projectSource: input.projectSource,
  });

  if (!isCloud || input.resolutionStatus === 'local') {
    return {
      mode: 'local',
      projectId: cleanProjectId,
      role: null,
      resolutionStatus: 'local',
      statusMessage: null,
      resolvedOwnerId: null,
      isOwner: false,
      isReadOnly: false,
      canViewFiles: true,
      canEditFiles: true,
      canCreateFiles: true,
      canCreateFolders: true,
      canRenameFiles: true,
      canMoveFiles: true,
      canDeleteFiles: true,
      canUploadFiles: true,
      canSaveFiles: true,
      canFormatCode: true,
      canChangeCompilerVersion: true,
      canExportFiles: true,
      canManageCollaborators: false,
      canManageShareLinks: false,
      canManageSharing: false,
      canDeleteProject: false,
      canRetryRoleResolution: false,
      indicator: {
        shortLabel: 'LOCAL',
        badgeText: 'Local Scratchpad',
        tone: 'local',
        tooltip:
          'Local browser scratchpad project — full local editing access without cloud ownership.',
        bannerTitle: null,
        bannerDescription: null,
      },
    };
  }

  const parsedRole = parseExplicitProjectRole(input.role);

  if (input.resolutionStatus === 'resolved' && parsedRole === 'owner') {
    return {
      mode: 'cloud',
      projectId: cleanProjectId,
      role: 'owner',
      resolutionStatus: 'resolved',
      statusMessage: input.statusMessage ?? null,
      resolvedOwnerId: input.resolvedOwnerId ?? null,
      isOwner: true,
      isReadOnly: false,
      canViewFiles: true,
      canEditFiles: true,
      canCreateFiles: true,
      canCreateFolders: true,
      canRenameFiles: true,
      canMoveFiles: true,
      canDeleteFiles: true,
      canUploadFiles: true,
      canSaveFiles: true,
      canFormatCode: true,
      canChangeCompilerVersion: true,
      canExportFiles: true,
      canManageCollaborators: true,
      canManageShareLinks: true,
      canManageSharing: true,
      canDeleteProject: true,
      canRetryRoleResolution: false,
      indicator: {
        shortLabel: 'OWNER',
        badgeText: 'OWNER',
        tone: 'owner',
        tooltip:
          'Project Owner — full editing, file/folder management, collaborator sharing, and project controls.',
        bannerTitle: null,
        bannerDescription: null,
      },
    };
  }

  if (input.resolutionStatus === 'resolved' && parsedRole === 'editor') {
    return {
      mode: 'cloud',
      projectId: cleanProjectId,
      role: 'editor',
      resolutionStatus: 'resolved',
      statusMessage: input.statusMessage ?? null,
      resolvedOwnerId: input.resolvedOwnerId ?? null,
      isOwner: false,
      isReadOnly: false,
      canViewFiles: true,
      canEditFiles: true,
      canCreateFiles: true,
      canCreateFolders: true,
      canRenameFiles: true,
      canMoveFiles: true,
      canDeleteFiles: true,
      canUploadFiles: true,
      canSaveFiles: true,
      canFormatCode: true,
      canChangeCompilerVersion: true,
      canExportFiles: true,
      canManageCollaborators: false,
      canManageShareLinks: false,
      canManageSharing: false,
      canDeleteProject: false,
      canRetryRoleResolution: false,
      indicator: {
        shortLabel: 'EDITOR',
        badgeText: 'EDITOR',
        tone: 'editor',
        tooltip:
          'Editor — you can edit, create, rename, move, upload, and save files. Owner-only sharing and project deletion remain restricted.',
        bannerTitle: null,
        bannerDescription: null,
      },
    };
  }

  if (input.resolutionStatus === 'resolved' && parsedRole === 'viewer') {
    return {
      mode: 'cloud',
      projectId: cleanProjectId,
      role: 'viewer',
      resolutionStatus: 'resolved',
      statusMessage: input.statusMessage ?? null,
      resolvedOwnerId: input.resolvedOwnerId ?? null,
      isOwner: false,
      isReadOnly: true,
      canViewFiles: true,
      canEditFiles: false,
      canCreateFiles: false,
      canCreateFolders: false,
      canRenameFiles: false,
      canMoveFiles: false,
      canDeleteFiles: false,
      canUploadFiles: false,
      canSaveFiles: false,
      canFormatCode: false,
      canChangeCompilerVersion: false,
      canExportFiles: true,
      canManageCollaborators: false,
      canManageShareLinks: false,
      canManageSharing: false,
      canDeleteProject: false,
      canRetryRoleResolution: false,
      indicator: {
        shortLabel: 'VIEWER',
        badgeText: 'VIEWER · Read-only',
        tone: 'viewer',
        tooltip:
          'Viewer (Read-only) — you can read files, search code, and run programs. Editing, creating, renaming, moving, uploading, deleting, saving, and owner sharing are disabled.',
        bannerTitle: 'Read-only access (VIEWER)',
        bannerDescription:
          'You can browse project files, search in the editor, and run code. Code edits, file/folder mutations, formatting, saving, and owner sharing actions are locked.',
      },
    };
  }

  // Fail closed when role resolution is pending, unauthenticated, forbidden, unavailable, or failed.
  const effectiveStatus: ProjectPermissionResolutionStatus =
    input.resolutionStatus === 'resolved' ? 'unavailable' : input.resolutionStatus;

  if (effectiveStatus === 'loading') {
    return {
      mode: 'cloud',
      projectId: cleanProjectId,
      role: null,
      resolutionStatus: 'loading',
      statusMessage:
        input.statusMessage ?? 'Verifying your project role with the backend...',
      resolvedOwnerId: input.resolvedOwnerId ?? null,
      isOwner: false,
      isReadOnly: true,
      canViewFiles: true,
      canEditFiles: false,
      canCreateFiles: false,
      canCreateFolders: false,
      canRenameFiles: false,
      canMoveFiles: false,
      canDeleteFiles: false,
      canUploadFiles: false,
      canSaveFiles: false,
      canFormatCode: false,
      canChangeCompilerVersion: false,
      canExportFiles: false,
      canManageCollaborators: false,
      canManageShareLinks: false,
      canManageSharing: false,
      canDeleteProject: false,
      canRetryRoleResolution: false,
      indicator: {
        shortLabel: 'CHECKING',
        badgeText: 'Checking access…',
        tone: 'loading',
        tooltip:
          'Checking your project role with the server. Editing remains locked until access is confirmed.',
        bannerTitle: 'Verifying project permissions…',
        bannerDescription:
          'Editor and file mutation controls remain read-only until your role is confirmed by the backend.',
      },
    };
  }

  if (effectiveStatus === 'unauthorized') {
    const message =
      input.statusMessage ??
      'Authentication is required to verify your project role. Editing is locked.';
    return {
      mode: 'cloud',
      projectId: cleanProjectId,
      role: null,
      resolutionStatus: 'unauthorized',
      statusMessage: message,
      resolvedOwnerId: input.resolvedOwnerId ?? null,
      isOwner: false,
      isReadOnly: true,
      canViewFiles: false,
      canEditFiles: false,
      canCreateFiles: false,
      canCreateFolders: false,
      canRenameFiles: false,
      canMoveFiles: false,
      canDeleteFiles: false,
      canUploadFiles: false,
      canSaveFiles: false,
      canFormatCode: false,
      canChangeCompilerVersion: false,
      canExportFiles: false,
      canManageCollaborators: false,
      canManageShareLinks: false,
      canManageSharing: false,
      canDeleteProject: false,
      canRetryRoleResolution: Boolean(input.canRetry),
      indicator: {
        shortLabel: 'RESTRICTED',
        badgeText: 'Sign In Required · Read-only',
        tone: 'restricted',
        tooltip: message,
        bannerTitle: 'Session required (Read-only lock)',
        bannerDescription: message,
      },
    };
  }

  if (effectiveStatus === 'forbidden') {
    const message =
      input.statusMessage ??
      'Access restricted — your account does not have permission to edit this project.';
    return {
      mode: 'cloud',
      projectId: cleanProjectId,
      role: null,
      resolutionStatus: 'forbidden',
      statusMessage: message,
      resolvedOwnerId: input.resolvedOwnerId ?? null,
      isOwner: false,
      isReadOnly: true,
      canViewFiles: false,
      canEditFiles: false,
      canCreateFiles: false,
      canCreateFolders: false,
      canRenameFiles: false,
      canMoveFiles: false,
      canDeleteFiles: false,
      canUploadFiles: false,
      canSaveFiles: false,
      canFormatCode: false,
      canChangeCompilerVersion: false,
      canExportFiles: false,
      canManageCollaborators: false,
      canManageShareLinks: false,
      canManageSharing: false,
      canDeleteProject: false,
      canRetryRoleResolution: Boolean(input.canRetry),
      indicator: {
        shortLabel: 'RESTRICTED',
        badgeText: 'Access Restricted · Read-only',
        tone: 'restricted',
        tooltip: message,
        bannerTitle: 'Access restricted (Read-only lock)',
        bannerDescription: message,
      },
    };
  }

  const isErrorState = effectiveStatus === 'error';
  const fallbackMessage = isErrorState
    ? 'Unable to verify project role due to a server or network error. Editing remains locked.'
    : 'Your role on this project is unavailable from the server. Editing remains locked in read-only mode.';
  const message = input.statusMessage ?? fallbackMessage;

  return {
    mode: 'cloud',
    projectId: cleanProjectId,
    role: null,
    resolutionStatus: effectiveStatus,
    statusMessage: message,
    resolvedOwnerId: input.resolvedOwnerId ?? null,
    isOwner: false,
    isReadOnly: true,
    canViewFiles: true,
    canEditFiles: false,
    canCreateFiles: false,
    canCreateFolders: false,
    canRenameFiles: false,
    canMoveFiles: false,
    canDeleteFiles: false,
    canUploadFiles: false,
    canSaveFiles: false,
    canFormatCode: false,
    canChangeCompilerVersion: false,
    canExportFiles: false,
    canManageCollaborators: false,
    canManageShareLinks: false,
    canManageSharing: false,
    canDeleteProject: false,
    canRetryRoleResolution: isErrorState || Boolean(input.canRetry),
    indicator: {
      shortLabel: 'LOCKED',
      badgeText: isErrorState ? 'Role Unverified · Read-only' : 'Role Unavailable · Read-only',
      tone: 'restricted',
      tooltip: message,
      bannerTitle: isErrorState
        ? 'Could not verify permissions (Read-only lock)'
        : 'Role information unavailable (Read-only lock)',
      bannerDescription: message,
    },
  };
}

/**
 * Produce a clear user-facing reason when a mutating or owner-only action is blocked.
 */
export function getPermissionBlockedMessage(
  permissions: EffectiveProjectPermissions,
  actionDescription: string
): string {
  if (permissions.resolutionStatus === 'resolved' && permissions.role === 'viewer') {
    return `Read-only mode (Viewer): Cannot ${actionDescription}.`;
  }
  if (permissions.resolutionStatus === 'resolved' && permissions.role === 'editor') {
    return `Owner access required: Editors cannot ${actionDescription}.`;
  }
  if (permissions.resolutionStatus === 'loading') {
    return `Verifying project permissions: Please wait before trying to ${actionDescription}.`;
  }
  return `Access restricted: Cannot ${actionDescription} while project role cannot be verified.`;
}

const MUTATION_COMMAND_REQUIREMENTS: Record<
  string,
  keyof Pick<
    EffectiveProjectPermissions,
    | 'canEditFiles'
    | 'canSaveFiles'
    | 'canCreateFiles'
    | 'canCreateFolders'
    | 'canRenameFiles'
    | 'canMoveFiles'
    | 'canUploadFiles'
    | 'canFormatCode'
    | 'canExportFiles'
  >
> = {
  'cmd-save': 'canSaveFiles',
  'cmd-save-all': 'canSaveFiles',
  'cmd-new': 'canCreateFiles',
  'cmd-new-folder': 'canCreateFolders',
  'cmd-rename': 'canRenameFiles',
  'cmd-move-file': 'canMoveFiles',
  'cmd-open': 'canCreateFiles',
  'cmd-upload-files': 'canUploadFiles',
  'cmd-replace': 'canEditFiles',
  'cmd-format': 'canFormatCode',
  'cmd-export-zip': 'canExportFiles',
};

/**
 * Filter Command Palette commands against effective project permissions so disabled actions cannot be invoked.
 */
export function filterPaletteCommandsByPermissions<T extends { id: string }>(
  commands: ReadonlyArray<T>,
  permissions: EffectiveProjectPermissions
): T[] {
  return commands.filter((command) => {
    if (command.id === 'cmd-share-project') {
      return permissions.mode === 'local' || permissions.canManageSharing;
    }
    const requirement = MUTATION_COMMAND_REQUIREMENTS[command.id];
    if (!requirement) return true;
    return permissions[requirement];
  });
}
