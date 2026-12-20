import { useCallback, useEffect, useMemo, useState } from 'react';
import { workspaceService } from '../services/workspaceService';
import type { LanguageId, SaveStatus, WorkspaceFile } from '../types/workspace';
import { getLanguageById, inferLanguageFromFileName } from '../utils/languages';
import { disposeMonacoModel } from '../utils/monacoSetup';
import { createInitialWorkspaceFiles, createUniqueFileName } from '../utils/workspace';

export interface PendingDiscardAction {
  type: 'close-tab' | 'delete-file';
  file: WorkspaceFile;
}

interface UseWorkspaceFilesOptions {
  onLog?: (level: 'info' | 'warn' | 'error', source: string, message: string) => void;
  onNotify?: (variant: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

export function useWorkspaceFiles({ onLog, onNotify }: UseWorkspaceFilesOptions = {}) {
  const initialSnapshot = useMemo(() => {
    const local = workspaceService.loadLocalProject();
    const files = local.files ?? createInitialWorkspaceFiles();
    const validIds = new Set(files.map((f) => f.id));
    const openTabIds =
      local.openTabIds && local.openTabIds.filter((id) => validIds.has(id)).length > 0
        ? local.openTabIds.filter((id) => validIds.has(id))
        : files.map((f) => f.id);
    const activeFileId =
      local.activeFileId && validIds.has(local.activeFileId)
        ? local.activeFileId
        : openTabIds[0] ?? files[0]?.id ?? null;

    return { files, openTabIds, activeFileId };
  }, []);

  const [files, setFiles] = useState<WorkspaceFile[]>(initialSnapshot.files);
  const [openTabIds, setOpenTabIds] = useState<string[]>(initialSnapshot.openTabIds);
  const [activeFileId, setActiveFileId] = useState<string | null>(initialSnapshot.activeFileId);
  const [recentlyClosedIds, setRecentlyClosedIds] = useState<string[]>([]);
  const [selectedLanguageId, setSelectedLanguageId] = useState<LanguageId>(() => {
    const active = initialSnapshot.files.find((f) => f.id === initialSnapshot.activeFileId);
    return active?.languageId ?? 'cpp';
  });
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [pendingDiscard, setPendingDiscard] = useState<PendingDiscardAction | null>(null);

  const openTabs = useMemo(
    () =>
      openTabIds
        .map((id) => files.find((f) => f.id === id))
        .filter((f): f is WorkspaceFile => Boolean(f)),
    [files, openTabIds]
  );

  const activeFile = useMemo(
    () => files.find((f) => f.id === activeFileId) ?? null,
    [files, activeFileId]
  );

  const hasUnsavedFiles = useMemo(
    () => files.some((f) => f.content !== f.savedContent),
    [files]
  );

  // Persist local snapshot cleanly
  useEffect(() => {
    workspaceService.saveLocalProject(files, activeFileId, openTabIds);
  }, [files, activeFileId, openTabIds]);

  // Track saveStatus for active file
  useEffect(() => {
    if (!activeFile) {
      setSaveStatus('saved');
      return;
    }
    setSaveStatus(activeFile.content === activeFile.savedContent ? 'saved' : 'unsaved');
  }, [activeFile]);

  // Warn before browser refresh/close if there are unsaved changes
  useEffect(() => {
    if (!hasUnsavedFiles) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedFiles]);

  const openFile = useCallback(
    (fileId: string) => {
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      setOpenTabIds((prev) => (prev.includes(fileId) ? prev : [...prev, fileId]));
      setRecentlyClosedIds((prev) => prev.filter((id) => id !== fileId));
      setActiveFileId(target.id);
      setSelectedLanguageId(target.languageId);
    },
    [files]
  );

  const selectLanguage = useCallback(
    (languageId: LanguageId) => {
      setSelectedLanguageId(languageId);
      const existing = files.find((f) => f.languageId === languageId);
      if (existing) {
        setOpenTabIds((prev) => (prev.includes(existing.id) ? prev : [...prev, existing.id]));
        setActiveFileId(existing.id);
        return;
      }

      const lang = getLanguageById(languageId);
      const uniqueName = createUniqueFileName(lang.defaultFileName, languageId, files);
      const now = Date.now();
      const newFile: WorkspaceFile = {
        id: `file-${languageId}-${now}`,
        name: uniqueName,
        languageId,
        content: lang.starterCode,
        savedContent: lang.starterCode,
        compilerVersion: lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
      };

      setFiles((prev) => [...prev, newFile]);
      setOpenTabIds((prev) => [...prev, newFile.id]);
      setActiveFileId(newFile.id);
      onLog?.('info', 'explorer', `Opened ${uniqueName} (${lang.name} mode).`);
    },
    [files, onLog]
  );

  const createFile = useCallback(
    (desiredName: string, languageId: LanguageId) => {
      const lang = getLanguageById(languageId);
      const uniqueName = createUniqueFileName(desiredName, languageId, files);
      const now = Date.now();
      const newFile: WorkspaceFile = {
        id: `file-${languageId}-${now}`,
        name: uniqueName,
        languageId,
        content: lang.starterCode,
        savedContent: lang.starterCode,
        compilerVersion: lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
      };

      setFiles((prev) => [...prev, newFile]);
      setOpenTabIds((prev) => [...prev, newFile.id]);
      setActiveFileId(newFile.id);
      setSelectedLanguageId(languageId);
      onLog?.('info', 'file', `Created ${uniqueName}.`);
      onNotify?.('success', `Created ${uniqueName}`);
      return newFile;
    },
    [files, onLog, onNotify]
  );

  const renameFile = useCallback(
    (fileId: string, desiredName: string) => {
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      const otherFiles = files.filter((f) => f.id !== fileId);
      const inferred = inferLanguageFromFileName(desiredName) ?? target.languageId;
      const uniqueName = createUniqueFileName(desiredName, inferred, otherFiles);
      const lang = getLanguageById(inferred);

      setFiles((prev) =>
        prev.map((f) =>
          f.id === fileId
            ? {
                ...f,
                name: uniqueName,
                languageId: inferred,
                compilerVersion:
                  inferred === f.languageId ? f.compilerVersion : lang.defaultCompiler,
                updatedAt: Date.now(),
              }
            : f
        )
      );

      if (activeFileId === fileId) {
        setSelectedLanguageId(inferred);
      }

      onLog?.('info', 'file', `Renamed ${target.name} to ${uniqueName}.`);
      onNotify?.('success', `Renamed to ${uniqueName}`);
    },
    [files, activeFileId, onLog, onNotify]
  );

  const updateFileContent = useCallback(
    (content: string) => {
      if (!activeFileId) return;
      setFiles((prev) =>
        prev.map((f) =>
          f.id === activeFileId ? { ...f, content, updatedAt: Date.now() } : f
        )
      );
    },
    [activeFileId]
  );

  const updateFileCompiler = useCallback(
    (compilerVersion: string) => {
      if (!activeFileId) return;
      setFiles((prev) =>
        prev.map((f) => (f.id === activeFileId ? { ...f, compilerVersion } : f))
      );
    },
    [activeFileId]
  );

  const saveFile = useCallback(
    async (fileToSave?: WorkspaceFile) => {
      const target = fileToSave ?? activeFile;
      if (!target) return;

      setSaveStatus('saving');

      if (workspaceService.isRemotePersistenceAvailable()) {
        try {
          await workspaceService.saveRemoteFile(target);
        } catch (error) {
          setSaveStatus('error');
          const message =
            error instanceof Error ? error.message : 'Failed to save file to remote workspace.';
          onLog?.('error', 'save', message);
          onNotify?.('error', message);
          return;
        }
      } else {
        await new Promise((resolve) => window.setTimeout(resolve, 140));
      }

      setFiles((prev) =>
        prev.map((f) =>
          f.id === target.id
            ? { ...f, savedContent: f.content, updatedAt: Date.now() }
            : f
        )
      );
      setSaveStatus('saved');
      onLog?.('info', 'file', `Saved ${target.name} locally.`);
      onNotify?.('success', `Saved ${target.name}`);
    },
    [activeFile, onLog, onNotify]
  );

  const saveAllFiles = useCallback(async () => {
    if (files.length === 0) return;
    setSaveStatus('saving');

    if (workspaceService.isRemotePersistenceAvailable()) {
      try {
        await workspaceService.saveRemoteProject({
          projectId: 'local-default',
          activeFileId,
          openTabIds,
          files: files.map((f) => ({
            id: f.id,
            name: f.name,
            languageId: f.languageId,
            content: f.content,
            compilerVersion: f.compilerVersion,
            updatedAt: f.updatedAt,
          })),
          updatedAt: Date.now(),
        });
      } catch (error) {
        setSaveStatus('error');
        const message =
          error instanceof Error ? error.message : 'Failed to save project remotely.';
        onLog?.('error', 'save', message);
        onNotify?.('error', message);
        return;
      }
    }

    setFiles((prev) =>
      prev.map((f) => ({ ...f, savedContent: f.content, updatedAt: Date.now() }))
    );
    setSaveStatus('saved');
    onLog?.('info', 'file', `Saved all ${files.length} workspace file(s) locally.`);
    onNotify?.('success', 'All files saved');
  }, [files, activeFileId, openTabIds, onLog, onNotify]);

  const saveAsFile = useCallback(
    (newName: string) => {
      if (!activeFile) return;
      const inferred = inferLanguageFromFileName(newName) ?? activeFile.languageId;
      const lang = getLanguageById(inferred);
      const uniqueName = createUniqueFileName(newName, inferred, files);
      const now = Date.now();

      const copy: WorkspaceFile = {
        id: `file-${inferred}-${now}`,
        name: uniqueName,
        languageId: inferred,
        content: activeFile.content,
        savedContent: activeFile.content,
        compilerVersion:
          inferred === activeFile.languageId ? activeFile.compilerVersion : lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
      };

      setFiles((prev) => [...prev, copy]);
      setOpenTabIds((prev) => [...prev, copy.id]);
      setActiveFileId(copy.id);
      setSelectedLanguageId(inferred);
      onLog?.('info', 'file', `Saved copy as ${uniqueName}.`);
      onNotify?.('success', `Saved as ${uniqueName}`);
    },
    [activeFile, files, onLog, onNotify]
  );

  const commitCloseTab = useCallback(
    (fileId: string) => {
      setOpenTabIds((prev) => {
        const nextTabs = prev.filter((id) => id !== fileId);
        if (activeFileId === fileId) {
          const nextId = nextTabs[nextTabs.length - 1] ?? null;
          setActiveFileId(nextId);
          if (nextId) {
            const nextFile = files.find((f) => f.id === nextId);
            if (nextFile) setSelectedLanguageId(nextFile.languageId);
          }
        }
        return nextTabs;
      });
      setRecentlyClosedIds((prev) => [fileId, ...prev.filter((id) => id !== fileId)].slice(0, 8));
    },
    [activeFileId, files]
  );

  const commitDeleteFile = useCallback(
    (fileId: string) => {
      const target = files.find((f) => f.id === fileId);
      disposeMonacoModel(fileId);
      disposeMonacoModel(`split-${fileId}`);

      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      setRecentlyClosedIds((prev) => prev.filter((id) => id !== fileId));
      setOpenTabIds((prev) => {
        const nextTabs = prev.filter((id) => id !== fileId);
        if (activeFileId === fileId) {
          const nextId = nextTabs[nextTabs.length - 1] ?? null;
          setActiveFileId(nextId);
          if (nextId) {
            const nextFile = files.find((f) => f.id === nextId);
            if (nextFile) setSelectedLanguageId(nextFile.languageId);
          }
        }
        return nextTabs;
      });

      if (target) {
        onLog?.('info', 'file', `Deleted ${target.name} from workspace.`);
        onNotify?.('info', `Deleted ${target.name}`);
      }
    },
    [files, activeFileId, onLog, onNotify]
  );

  const requestCloseTab = useCallback(
    (fileId: string) => {
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      if (target.content !== target.savedContent) {
        setPendingDiscard({ type: 'close-tab', file: target });
        return;
      }
      commitCloseTab(fileId);
    },
    [files, commitCloseTab]
  );

  const requestDeleteFile = useCallback(
    (fileId: string) => {
      const target = files.find((f) => f.id === fileId);
      if (!target) return;
      if (target.content !== target.savedContent) {
        setPendingDiscard({ type: 'delete-file', file: target });
        return;
      }
      commitDeleteFile(fileId);
    },
    [files, commitDeleteFile]
  );

  const resolvePendingDiscard = useCallback(
    async (choice: 'save' | 'discard' | 'cancel') => {
      const pending = pendingDiscard;
      setPendingDiscard(null);
      if (!pending || choice === 'cancel') return;

      if (choice === 'save') {
        await saveFile(pending.file);
      } else {
        // Revert content back to savedContent when discarding a tab close
        if (pending.type === 'close-tab') {
          setFiles((prev) =>
            prev.map((f) =>
              f.id === pending.file.id ? { ...f, content: f.savedContent } : f
            )
          );
        }
      }

      if (pending.type === 'close-tab') {
        commitCloseTab(pending.file.id);
      } else {
        commitDeleteFile(pending.file.id);
      }
    },
    [pendingDiscard, saveFile, commitCloseTab, commitDeleteFile]
  );

  const reopenClosedTab = useCallback(() => {
    const validClosed = recentlyClosedIds.find((id) => files.some((f) => f.id === id));
    if (!validClosed) return;
    openFile(validClosed);
  }, [recentlyClosedIds, files, openFile]);

  const openLocalFile = useCallback(
    (fileName: string, content: string) => {
      const inferred = inferLanguageFromFileName(fileName) ?? selectedLanguageId;
      const lang = getLanguageById(inferred);
      const uniqueName = createUniqueFileName(fileName, inferred, files);
      const now = Date.now();

      const opened: WorkspaceFile = {
        id: `file-${inferred}-${now}`,
        name: uniqueName,
        languageId: inferred,
        content,
        savedContent: content,
        compilerVersion: lang.defaultCompiler,
        createdAt: now,
        updatedAt: now,
      };

      setFiles((prev) => [...prev, opened]);
      setOpenTabIds((prev) => [...prev, opened.id]);
      setActiveFileId(opened.id);
      setSelectedLanguageId(inferred);
      onLog?.('info', 'file', `Opened local file ${uniqueName}.`);
      return opened;
    },
    [files, selectedLanguageId, onLog]
  );

  const downloadActiveFile = useCallback(() => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = activeFile.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onLog?.('info', 'file', `Downloaded ${activeFile.name}.`);
  }, [activeFile, onLog]);

  const canReopenClosedTab = useMemo(
    () => recentlyClosedIds.some((id) => files.some((f) => f.id === id) && !openTabIds.includes(id)),
    [recentlyClosedIds, files, openTabIds]
  );

  return {
    files,
    openTabs,
    activeFile,
    activeFileId,
    selectedLanguageId,
    saveStatus,
    hasUnsavedFiles,
    canReopenClosedTab,
    pendingDiscard,
    openFile,
    selectLanguage,
    createFile,
    renameFile,
    updateFileContent,
    updateFileCompiler,
    saveFile,
    saveAllFiles,
    saveAsFile,
    requestCloseTab,
    requestDeleteFile,
    resolvePendingDiscard,
    reopenClosedTab,
    openLocalFile,
    downloadActiveFile,
  };
}
