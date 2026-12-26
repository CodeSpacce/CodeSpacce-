import type { CompilerExecutionSource, CompilerRunResult } from '../types/workspace';

/**
 * Normalizes backend `memory` (reported in kilobytes, KB) without fabricating
 * defaults or rounding small positive sub-1 KB measurements down to 0.
 */
export function normalizeExecutionMemoryKb(rawMemory: unknown): number | null {
  if (typeof rawMemory !== 'number' || !Number.isFinite(rawMemory) || rawMemory < 0) {
    return null;
  }
  if (rawMemory === 0) {
    return 0;
  }
  if (rawMemory < 1) {
    return Number(rawMemory.toFixed(2));
  }
  return Math.round(rawMemory);
}

/**
 * Extracts documented memory telemetry from a compiler response payload without
 * inventing values or converting missing/null readings to zero.
 */
export function extractBackendMemoryMetrics(record: Record<string, unknown>): {
  memoryKb: number | null;
  peakMemoryKb: number | null;
} {
  const memoryKb = normalizeExecutionMemoryKb(record.memory);
  const rawPeak =
    record.peak_memory_kb !== undefined
      ? record.peak_memory_kb
      : record.peak_memory !== undefined
        ? record.peak_memory
        : undefined;
  const peakMemoryKb = normalizeExecutionMemoryKb(rawPeak);

  return {
    memoryKb,
    peakMemoryKb,
  };
}

/**
 * Formats an execution memory reading (stored in KB) into readable units
 * (B, KB, MB, GB) or `'N/A'` when unavailable.
 */
export function formatMemoryValue(memoryKb: number | null | undefined): string {
  if (typeof memoryKb !== 'number' || !Number.isFinite(memoryKb) || memoryKb < 0) {
    return 'N/A';
  }
  if (memoryKb === 0) {
    return '0 KB';
  }
  if (memoryKb < 1) {
    const bytes = Math.max(1, Math.round(memoryKb * 1024));
    return `${bytes} B`;
  }
  if (memoryKb < 1024) {
    return `${Math.round(memoryKb)} KB`;
  }
  if (memoryKb < 1024 * 1024) {
    return `${(memoryKb / 1024).toFixed(1)} MB`;
  }
  return `${(memoryKb / (1024 * 1024)).toFixed(2)} GB`;
}

export function getMemoryTooltip(
  memoryKb: number | null | undefined,
  executionSource: CompilerExecutionSource,
  peakMemoryKb?: number | null
): string {
  const hasMemory = typeof memoryKb === 'number' && Number.isFinite(memoryKb) && memoryKb >= 0;
  const hasDistinctPeak =
    typeof peakMemoryKb === 'number' &&
    Number.isFinite(peakMemoryKb) &&
    peakMemoryKb >= 0 &&
    (!hasMemory || peakMemoryKb !== memoryKb);

  if (hasMemory && hasDistinctPeak) {
    return `Execution memory: ${formatMemoryValue(memoryKb)} (${memoryKb} KB) · Peak memory: ${formatMemoryValue(peakMemoryKb)} (${peakMemoryKb} KB)`;
  }
  if (hasMemory) {
    return `Peak execution memory: ${formatMemoryValue(memoryKb)} (${memoryKb} KB)`;
  }
  if (hasDistinctPeak) {
    return `Peak execution memory: ${formatMemoryValue(peakMemoryKb)} (${peakMemoryKb} KB)`;
  }
  if (executionSource === 'browser-runtime') {
    return 'Memory: N/A — browser runtime cannot isolate per-snippet heap memory reliably.';
  }
  if (executionSource === 'mock-adapter') {
    return 'Memory: N/A — offline mock adapter does not execute code in a sandbox.';
  }
  if (executionSource === 'error') {
    return 'Memory: N/A — no execution memory recorded for this failure.';
  }
  return 'Memory: N/A — execution sandbox did not report memory telemetry for this run.';
}

/**
 * Pure state-transition helpers guaranteeing stale metrics/outputs from previous
 * executions are cleared immediately when a new execution starts or switches files.
 */
export function clearFileExecutionResult(
  resultsByFile: Record<string, CompilerRunResult>,
  fileId: string
): Record<string, CompilerRunResult> {
  if (!(fileId in resultsByFile)) {
    return resultsByFile;
  }
  const next = { ...resultsByFile };
  delete next[fileId];
  return next;
}

export function setFileExecutionResult(
  resultsByFile: Record<string, CompilerRunResult>,
  fileId: string,
  result: CompilerRunResult
): Record<string, CompilerRunResult> {
  return {
    ...resultsByFile,
    [fileId]: result,
  };
}

export function pruneCompilerResultsByFileIds(
  resultsByFile: Record<string, CompilerRunResult>,
  validFileIds: ReadonlySet<string>
): Record<string, CompilerRunResult> {
  let changed = false;
  const next: Record<string, CompilerRunResult> = {};
  for (const [id, result] of Object.entries(resultsByFile)) {
    if (validFileIds.has(id)) {
      next[id] = result;
    } else {
      changed = true;
    }
  }
  return changed ? next : resultsByFile;
}
