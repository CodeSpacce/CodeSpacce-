import type {
  CollaborationStatusSnapshot,
  RealtimeCapabilitySupport,
} from '../types/sharing';
import type { EffectiveProjectPermissions } from '../utils/projectPermissions';

export const MISSING_REALTIME_BACKEND_REQUIREMENTS: ReadonlyArray<string> = [
  'Authenticated WebSocket endpoint (e.g., WS /ws/projects/{project_id}) is not implemented or mounted in backend/app/main.py.',
  'Real-time collaborator presence (join/leave/heartbeat/connected roster) is not provided by the backend.',
  'CRDT/OT live document synchronization (e.g., Yjs provider or OT broker) is absent in backend/ and frontend/ dependencies.',
  'Remote cursor and text-selection broadcast events are not supported by the backend.',
  'Optimistic concurrency (concurrency_service.py expected_version / File.version 409 Conflict) and sharing_router remain unmounted in mounted FastAPI routes.',
];

export const REALTIME_CAPABILITY_SUPPORT: RealtimeCapabilitySupport = {
  websocketEndpointAvailable: false,
  presenceSupported: false,
  codeSyncProtocolSupported: false,
  cursorSharingSupported: false,
  optimisticConcurrencyContractDocumented: true,
};

/**
 * Assess collaboration readiness strictly from project mode, H3 permissions,
 * and verified backend capabilities. Never fakes live presence or WS state.
 */
export function assessCollaborationStatus(params: {
  projectId?: string | null;
  permissions: EffectiveProjectPermissions;
  activeConflictCount?: number;
}): CollaborationStatusSnapshot {
  const activeConflictCount = params.activeConflictCount ?? 0;
  const projectId = params.projectId?.trim() || params.permissions.projectId || null;

  if (params.permissions.mode === 'local') {
    return {
      mode: 'local',
      projectId,
      state: 'local-only',
      statusLabel: 'Collab: Local Only',
      detailMessage:
        'Local browser scratchpad projects run locally and do not connect to backend collaboration sessions.',
      canParticipateInEdits: false,
      capabilities: { ...REALTIME_CAPABILITY_SUPPORT },
      missingBackendRequirements: [],
      activeConflictCount,
    };
  }

  if (params.permissions.resolutionStatus === 'loading') {
    return {
      mode: 'cloud',
      projectId,
      state: 'checking',
      statusLabel: 'Collab: Checking Access',
      detailMessage:
        'Verifying your project role with the backend before assessing collaboration status.',
      canParticipateInEdits: false,
      capabilities: { ...REALTIME_CAPABILITY_SUPPORT },
      missingBackendRequirements: MISSING_REALTIME_BACKEND_REQUIREMENTS,
      activeConflictCount,
    };
  }

  if (params.permissions.resolutionStatus === 'unauthorized') {
    return {
      mode: 'cloud',
      projectId,
      state: 'unauthorized',
      statusLabel: 'Collab: Sign In Required',
      detailMessage:
        params.permissions.statusMessage ??
        'Authentication is required before joining or inspecting cloud collaboration.',
      canParticipateInEdits: false,
      capabilities: { ...REALTIME_CAPABILITY_SUPPORT },
      missingBackendRequirements: MISSING_REALTIME_BACKEND_REQUIREMENTS,
      activeConflictCount,
    };
  }

  if (
    !params.permissions.role ||
    params.permissions.resolutionStatus === 'forbidden' ||
    params.permissions.resolutionStatus === 'unavailable' ||
    params.permissions.resolutionStatus === 'error'
  ) {
    return {
      mode: 'cloud',
      projectId,
      state: 'restricted',
      statusLabel: 'Collab: Restricted',
      detailMessage:
        params.permissions.statusMessage ??
        'Project permissions could not be confirmed, so collaboration access remains locked.',
      canParticipateInEdits: false,
      capabilities: { ...REALTIME_CAPABILITY_SUPPORT },
      missingBackendRequirements: MISSING_REALTIME_BACKEND_REQUIREMENTS,
      activeConflictCount,
    };
  }

  if (params.permissions.role === 'viewer') {
    return {
      mode: 'cloud',
      projectId,
      state: 'unsupported',
      statusLabel: 'Collab: Live Sync Blocked (Viewer)',
      detailMessage:
        'Live WebSocket presence, shared cursors, and CRDT/OT synchronization are unavailable because no backend real-time service exists yet. Viewer access remains strictly read-only.',
      canParticipateInEdits: false,
      capabilities: { ...REALTIME_CAPABILITY_SUPPORT },
      missingBackendRequirements: MISSING_REALTIME_BACKEND_REQUIREMENTS,
      activeConflictCount,
    };
  }

  return {
    mode: 'cloud',
    projectId,
    state: 'unsupported',
    statusLabel: 'Collab: Live Sync Unavailable',
    detailMessage:
      'Live WebSocket presence, real-time code synchronization, and shared cursors are unavailable because the backend has no WebSocket/CRDT/OT server yet. Saves retain optimistic version-conflict (409) support per API-CONTRACTS.md.',
    canParticipateInEdits: false,
    capabilities: { ...REALTIME_CAPABILITY_SUPPORT },
    missingBackendRequirements: MISSING_REALTIME_BACKEND_REQUIREMENTS,
    activeConflictCount,
  };
}
