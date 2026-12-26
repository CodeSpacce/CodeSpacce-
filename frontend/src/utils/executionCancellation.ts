export interface ExecutionCoordinatorStartResult {
  executionId: number;
  signal: AbortSignal;
}

export interface ExecutionCoordinatorCancelResult {
  cancelled: boolean;
  executionId: number;
  targetFileId: string | null;
}

export interface ExecutionCoordinatorSnapshot {
  isRunning: boolean;
  isStopping: boolean;
  activeId: number;
  targetFileId: string | null;
}

/**
 * Coordinates single-flight workspace executions, client-side AbortController cancellation,
 * duplicate stop prevention, and stale response rejection.
 */
export function createExecutionCoordinator() {
  let activeId = 0;
  let controller: AbortController | null = null;
  let running = false;
  let stopping = false;
  let targetFileId: string | null = null;

  return {
    begin(fileId: string): ExecutionCoordinatorStartResult | null {
      if (running) {
        return null;
      }
      activeId += 1;
      controller = new AbortController();
      running = true;
      stopping = false;
      targetFileId = fileId;
      return {
        executionId: activeId,
        signal: controller.signal,
      };
    },

    isCurrent(executionId: number): boolean {
      return activeId === executionId;
    },

    cancel(): ExecutionCoordinatorCancelResult {
      if (!running || stopping) {
        return {
          cancelled: false,
          executionId: activeId,
          targetFileId: null,
        };
      }

      stopping = true;
      activeId += 1;
      const activeController = controller;
      controller = null;
      const cancelledFileId = targetFileId;
      running = false;
      targetFileId = null;

      try {
        activeController?.abort();
      } finally {
        stopping = false;
      }

      return {
        cancelled: true,
        executionId: activeId,
        targetFileId: cancelledFileId,
      };
    },

    finish(executionId: number): boolean {
      if (activeId !== executionId) {
        return false;
      }
      controller = null;
      running = false;
      stopping = false;
      targetFileId = null;
      return true;
    },

    dispose(): void {
      activeId += 1;
      const activeController = controller;
      controller = null;
      running = false;
      stopping = false;
      targetFileId = null;
      activeController?.abort();
    },

    getSnapshot(): ExecutionCoordinatorSnapshot {
      return {
        isRunning: running,
        isStopping: stopping,
        activeId,
        targetFileId,
      };
    },
  };
}
