import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isApiConfigured } from '../api/client';
import { sharingService } from '../services/sharingService';
import {
  deriveProjectPermissions,
  isCloudProjectTarget,
  type EffectiveProjectPermissions,
} from '../utils/projectPermissions';

export interface UseProjectPermissionsOptions {
  projectId?: string;
  projectSource?: 'backend' | 'local-demo';
  currentUserId?: number;
  accessToken?: string | null;
}

interface ResolvedPermissionState {
  contextKey: string;
  permissions: EffectiveProjectPermissions;
}

function buildImmediatePermissions(params: {
  projectId?: string;
  projectSource?: 'backend' | 'local-demo';
  currentUserId?: number;
  accessToken?: string | null;
  apiConfigured: boolean;
}): EffectiveProjectPermissions {
  const cleanProjectId = params.projectId?.trim();
  const isCloud = isCloudProjectTarget({
    projectId: cleanProjectId,
    projectSource: params.projectSource,
  });

  if (!isCloud) {
    return deriveProjectPermissions({
      projectId: cleanProjectId,
      projectSource: params.projectSource,
      resolutionStatus: 'local',
      role: null,
    });
  }

  if (!params.apiConfigured) {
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

  return deriveProjectPermissions({
    projectId: cleanProjectId,
    projectSource: params.projectSource,
    resolutionStatus: 'loading',
    role: null,
  });
}

/**
 * Authoritatively resolve the signed-in user's workspace permissions from the backend.
 * Resets immediately on project or session changes so stale role privileges never leak.
 */
export function useProjectPermissions({
  projectId,
  projectSource,
  currentUserId,
  accessToken,
}: UseProjectPermissionsOptions) {
  const cleanProjectId = projectId?.trim();
  const isCloud = isCloudProjectTarget({
    projectId: cleanProjectId,
    projectSource,
  });
  const apiConfigured = isApiConfigured();
  const contextKey = JSON.stringify([
    cleanProjectId ?? null,
    isCloud ? 'cloud' : 'local',
    currentUserId ?? null,
    Boolean(accessToken),
    apiConfigured,
  ]);

  const [retryNonce, setRetryNonce] = useState(0);
  const requestSeqRef = useRef(0);

  const fallbackPermissions = useMemo(
    () =>
      buildImmediatePermissions({
        projectId: cleanProjectId,
        projectSource,
        currentUserId,
        accessToken,
        apiConfigured,
      }),
    [cleanProjectId, projectSource, currentUserId, accessToken, apiConfigured]
  );

  const [resolvedState, setResolvedState] = useState<ResolvedPermissionState>({
    contextKey,
    permissions: fallbackPermissions,
  });

  useEffect(() => {
    const seq = ++requestSeqRef.current;

    if (
      !isCloudProjectTarget({
        projectId: cleanProjectId,
        projectSource,
      }) ||
      !apiConfigured ||
      !accessToken ||
      typeof currentUserId !== 'number'
    ) {
      setResolvedState({
        contextKey,
        permissions: fallbackPermissions,
      });
      return;
    }

    setResolvedState({
      contextKey,
      permissions: fallbackPermissions,
    });

    void sharingService
      .resolveWorkspacePermissions({
        projectId: cleanProjectId,
        projectSource,
        currentUserId,
        accessToken,
        apiConfigured,
      })
      .then((nextPermissions) => {
        if (requestSeqRef.current !== seq) return;
        setResolvedState({
          contextKey,
          permissions: nextPermissions,
        });
      });
  }, [
    contextKey,
    retryNonce,
    cleanProjectId,
    projectSource,
    currentUserId,
    accessToken,
    apiConfigured,
    fallbackPermissions,
  ]);

  const refreshPermissions = useCallback(() => {
    setRetryNonce((prev) => prev + 1);
  }, []);

  // Fail closed immediately on any context change before the effect runs.
  const permissions =
    resolvedState.contextKey === contextKey ? resolvedState.permissions : fallbackPermissions;

  return {
    permissions,
    refreshPermissions,
  };
}
