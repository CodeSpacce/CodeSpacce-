import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceFile } from '../../types/workspace';

const mockSetModelMarkers = vi.fn();
const mockGetModels = vi.fn();
const mockGetModelMarkers = vi.fn();
const mockOnDidChangeMarkers = vi.fn(() => ({ dispose: vi.fn() }));

const mockMonacoApi = {
  MarkerSeverity: {
    Error: 8,
    Warning: 4,
    Info: 2,
    Hint: 1,
  },
  editor: {
    getModels: mockGetModels,
    getModelMarkers: mockGetModelMarkers,
    setModelMarkers: mockSetModelMarkers,
    onDidChangeMarkers: mockOnDidChangeMarkers,
  },
};

vi.mock('../../utils/monacoModelDisposal', () => ({
  getMonacoApi: () => mockMonacoApi,
  onMonacoRuntimeReady: (listener: (api: unknown) => void) => {
    listener(mockMonacoApi);
    return () => {};
  },
}));

import { HTML_MARKER_OWNER, useMonacoDiagnostics } from '../useMonacoDiagnostics';

function makeFakeModel(fileId: string, languageId: string, value: string) {
  return {
    uri: {
      scheme: 'inmemory',
      authority: 'codespacce',
      path: `/${fileId}`,
    },
    isDisposed: () => false,
    getLanguageId: () => languageId,
    getValue: () => value,
  };
}

describe('useMonacoDiagnostics BUG-0038', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('validates active HTML models while skipping stale Monaco models absent from active workspace files', () => {
    vi.useFakeTimers();

    const activeModel = makeFakeModel('active-1', 'html', '<div><span>unclosed');
    const staleOtherProjectModel = makeFakeModel(
      'stale-other-project',
      'html',
      '<div><span>unclosed'
    );

    mockGetModelMarkers.mockReturnValue([]);
    mockGetModels.mockReturnValue([activeModel, staleOtherProjectModel]);

    const files: WorkspaceFile[] = [
      {
        id: 'active-1',
        name: 'index.html',
        languageId: 'html',
        content: '<div><span>unclosed',
        savedContent: '<div><span>unclosed',
        compilerVersion: 'Browser HTML5',
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    renderHook(() => useMonacoDiagnostics(files, 'active-1'));

    vi.advanceTimersByTime(250);

    const validatedModels = mockSetModelMarkers.mock.calls.map(([model, owner]) => ({
      path: model.uri.path,
      owner,
    }));

    expect(validatedModels).toContainEqual({
      path: '/active-1',
      owner: HTML_MARKER_OWNER,
    });
    expect(validatedModels).not.toContainEqual({
      path: '/stale-other-project',
      owner: HTML_MARKER_OWNER,
    });
  });
});
