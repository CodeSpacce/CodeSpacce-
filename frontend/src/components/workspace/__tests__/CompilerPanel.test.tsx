import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CompilerPanel from '../CompilerPanel';
import { compilerService } from '../../../services/compilerService';
import type { WorkspaceFile } from '../../../types/workspace';

describe('CompilerPanel supported-language probe auth (BUG-0022)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('forwards accessToken to compilerService.fetchSupportedLanguages so backend proxy is used', async () => {
    vi.spyOn(compilerService, 'isCompilerEngineConfigured').mockReturnValue(true);
    const fetchSpy = vi
      .spyOn(compilerService, 'fetchSupportedLanguages')
      .mockResolvedValue(['python', 'c']);

    const file: WorkspaceFile = {
      id: 'f1',
      name: 'main.py',
      languageId: 'python',
      content: 'print(1)',
      savedContent: 'print(1)',
      compilerVersion: 'Python 3.13',
      createdAt: 1,
      updatedAt: 1,
    };

    render(
      <CompilerPanel
        activeFile={file}
        activeTab="output"
        stdin=""
        accessToken="token-user-7"
        isRunning={false}
        result={null}
        onSelectTab={vi.fn()}
        onChangeCompilerVersion={vi.fn()}
        onChangeStdin={vi.fn()}
        onRun={vi.fn()}
        onClearOutput={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith({ accessToken: 'token-user-7' });
    });
  });
});
