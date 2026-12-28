export type ResizablePanelId = 'explorer' | 'compiler' | 'terminal';

export interface PanelSizeBounds {
  min: number;
  max: number;
  defaultSize: number;
  preferenceKey: 'explorerWidth' | 'compilerWidth' | 'terminalHeight';
  step: number;
  largeStep: number;
}

export const PANEL_SIZE_BOUNDS: Record<ResizablePanelId, PanelSizeBounds> = {
  explorer: {
    min: 180,
    max: 340,
    defaultSize: 210,
    preferenceKey: 'explorerWidth',
    step: 16,
    largeStep: 48,
  },
  compiler: {
    min: 270,
    max: 520,
    defaultSize: 340,
    preferenceKey: 'compilerWidth',
    step: 16,
    largeStep: 48,
  },
  terminal: {
    min: 100,
    max: 340,
    defaultSize: 155,
    preferenceKey: 'terminalHeight',
    step: 16,
    largeStep: 48,
  },
};

export function clampPanelSize(panel: ResizablePanelId, value: number): number {
  const { min, max, defaultSize } = PANEL_SIZE_BOUNDS[panel];
  if (!Number.isFinite(value)) return defaultSize;
  return Math.max(min, Math.min(max, Math.round(value)));
}

/**
 * Translates pointer coordinate deltas from the start of a drag into a clamped panel size.
 * - Explorer grows rightwards (+clientX)
 * - Compiler grows leftwards (-clientX)
 * - Terminal grows upwards (-clientY)
 */
export function computePointerResizeSize(
  panel: ResizablePanelId,
  startSize: number,
  startPos: number,
  currentPos: number
): number {
  const delta = panel === 'explorer' ? currentPos - startPos : startPos - currentPos;
  return clampPanelSize(panel, startSize + delta);
}

/**
 * Resolves accessible keyboard resizing on role="separator" handles.
 * Supports Arrow keys (Shift for large steps), Home (min), End (max), and Enter (reset to default).
 */
export function resolveSeparatorKeyResize(
  panel: ResizablePanelId,
  currentSize: number,
  key: string,
  shiftKey = false
): number | null {
  const bounds = PANEL_SIZE_BOUNDS[panel];
  const step = shiftKey ? bounds.largeStep : bounds.step;

  switch (key) {
    case 'Home':
      return bounds.min;
    case 'End':
      return bounds.max;
    case 'Enter':
      return bounds.defaultSize;
    case 'ArrowRight':
      if (panel === 'explorer') return clampPanelSize(panel, currentSize + step);
      if (panel === 'compiler') return clampPanelSize(panel, currentSize - step);
      return null;
    case 'ArrowLeft':
      if (panel === 'explorer') return clampPanelSize(panel, currentSize - step);
      if (panel === 'compiler') return clampPanelSize(panel, currentSize + step);
      return null;
    case 'ArrowUp':
      if (panel === 'terminal') return clampPanelSize(panel, currentSize + step);
      return null;
    case 'ArrowDown':
      if (panel === 'terminal') return clampPanelSize(panel, currentSize - step);
      return null;
    default:
      return null;
  }
}
