import type * as monacoType from 'monaco-editor/editor/editor.api';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProblemSeverity, WorkspaceFile, WorkspaceProblem } from '../types/workspace';
import { validateHtmlDocument } from '../utils/htmlValidator';
import { getMonacoApi, onMonacoRuntimeReady } from '../utils/monacoModelDisposal';

export const HTML_MARKER_OWNER = 'codespacce-html';
export const COMPILER_MARKER_OWNER = 'codespacce-compiler';

function mapSeverityToProblem(
  monacoApi: typeof monacoType,
  severity: monacoType.MarkerSeverity
): ProblemSeverity {
  if (severity === monacoApi.MarkerSeverity.Error) return 'error';
  if (severity === monacoApi.MarkerSeverity.Warning) return 'warning';
  if (severity === monacoApi.MarkerSeverity.Info) return 'info';
  return 'hint';
}

function mapSeverityToMonaco(
  monacoApi: typeof monacoType,
  severity: ProblemSeverity
): monacoType.MarkerSeverity {
  if (severity === 'error') return monacoApi.MarkerSeverity.Error;
  if (severity === 'warning') return monacoApi.MarkerSeverity.Warning;
  if (severity === 'info') return monacoApi.MarkerSeverity.Info;
  return monacoApi.MarkerSeverity.Hint;
}

function formatMarkerSource(owner: string, file?: WorkspaceFile): string {
  const lower = owner.toLowerCase();
  if (lower === HTML_MARKER_OWNER) return 'HTML';
  if (lower === 'css' || lower === 'scss' || lower === 'less') return 'CSS';
  if (lower === 'javascript' || lower === 'typescript') return 'JS';
  if (lower) return owner;
  return file ? file.languageId.toUpperCase() : 'Editor';
}

function extractFileIdFromUri(uri: monacoType.Uri): string | null {
  if (uri.scheme !== 'inmemory' || uri.authority !== 'codespacce') return null;
  const raw = uri.path.replace(/^\/+/, '');
  if (!raw || raw.startsWith('split-')) return null;
  return raw;
}

const SEVERITY_ORDER: Record<ProblemSeverity, number> = {
  error: 0,
  warning: 1,
  info: 2,
  hint: 3,
};

export function useMonacoDiagnostics(
  files: ReadonlyArray<WorkspaceFile>,
  activeFileId?: string | null
) {
  const [monacoProblems, setMonacoProblems] = useState<WorkspaceProblem[]>([]);
  const [compilerProblems, setCompilerProblems] = useState<WorkspaceProblem[]>([]);

  const filesRef = useRef(files);
  filesRef.current = files;

  const collectMarkers = useCallback(() => {
    const monacoApi = getMonacoApi();
    if (!monacoApi) return;

    const fileMap = new Map<string, WorkspaceFile>();
    for (const f of filesRef.current) {
      fileMap.set(f.id, f);
    }

    const rawMarkers = monacoApi.editor.getModelMarkers({});
    const seenKeys = new Set<string>();
    const nextProblems: WorkspaceProblem[] = [];

    for (const marker of rawMarkers) {
      // Compiler markers have their own dedicated section & state
      if (marker.owner === COMPILER_MARKER_OWNER) continue;

      const fileId = extractFileIdFromUri(marker.resource);
      if (!fileId) continue;

      const file = fileMap.get(fileId);
      if (!file) continue;

      const severity = mapSeverityToProblem(monacoApi, marker.severity);
      const code =
        typeof marker.code === 'string'
          ? marker.code
          : marker.code && typeof marker.code === 'object'
            ? String(marker.code.value)
            : undefined;

      const dedupeKey = `${fileId}|${marker.owner}|${marker.startLineNumber}|${marker.startColumn}|${severity}|${marker.message}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      nextProblems.push({
        id: `monaco-${fileId}-${marker.owner}-${marker.startLineNumber}-${marker.startColumn}-${nextProblems.length}`,
        fileId: file.id,
        fileName: file.name,
        line: marker.startLineNumber,
        column: marker.startColumn,
        severity,
        message: marker.message,
        origin: 'monaco',
        sourceLabel: formatMarkerSource(marker.owner, file),
        code,
      });
    }

    nextProblems.sort((a, b) => {
      const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (sevDiff !== 0) return sevDiff;
      if (a.fileName !== b.fileName) return a.fileName.localeCompare(b.fileName);
      if (a.line !== b.line) return a.line - b.line;
      return a.column - b.column;
    });

    setMonacoProblems((prev) =>
      prev.length === 0 && nextProblems.length === 0 ? prev : nextProblems
    );
  }, []);

  // Subscribe once to Monaco marker updates after Monaco runtime initializes
  useEffect(() => {
    let markerDisposable: monacoType.IDisposable | null = null;
    const unsubscribeReady = onMonacoRuntimeReady((monacoApi) => {
      collectMarkers();
      markerDisposable?.dispose();
      markerDisposable = monacoApi.editor.onDidChangeMarkers(() => {
        collectMarkers();
      });
    });
    return () => {
      unsubscribeReady();
      markerDisposable?.dispose();
    };
  }, [collectMarkers]);

  // Re-collect & prune compiler problems whenever file list/names/deletions change
  useEffect(() => {
    const validIds = new Set(files.map((f) => f.id));
    setCompilerProblems((prev) => {
      const filtered = prev.filter((p) => validIds.has(p.fileId));
      return filtered.length === prev.length ? prev : filtered;
    });
    collectMarkers();
  }, [files, collectMarkers]);

  // Debounced frontend HTML validation (isolated under HTML_MARKER_OWNER)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const monacoApi = getMonacoApi();
      if (!monacoApi) return;

      const validIds = new Set(filesRef.current.map((f) => f.id));
      const models = monacoApi.editor.getModels();
      for (const model of models) {
        if (model.isDisposed()) continue;
        const fileId = extractFileIdFromUri(model.uri);
        if (!fileId || !validIds.has(fileId)) continue;

        if (model.getLanguageId() !== 'html') {
          if (monacoApi.editor.getModelMarkers({ resource: model.uri, owner: HTML_MARKER_OWNER }).length > 0) {
            monacoApi.editor.setModelMarkers(model, HTML_MARKER_OWNER, []);
          }
          continue;
        }

        const issues = validateHtmlDocument(model.getValue());
        const markers: monacoType.editor.IMarkerData[] = issues.map((issue) => ({
          startLineNumber: issue.startLineNumber,
          startColumn: issue.startColumn,
          endLineNumber: issue.endLineNumber,
          endColumn: issue.endColumn,
          severity: mapSeverityToMonaco(monacoApi, issue.severity),
          message: issue.message,
          code: issue.code,
          source: 'CodeSpacce HTML',
        }));

        monacoApi.editor.setModelMarkers(model, HTML_MARKER_OWNER, markers);
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [files, activeFileId]);

  const syncCompilerProblems = useCallback(
    (fileId: string, nextCompilerProblems: WorkspaceProblem[]) => {
      const normalized = nextCompilerProblems.map((problem) => ({
        ...problem,
        origin: 'compiler' as const,
        sourceLabel: problem.sourceLabel ?? 'Compiler',
      }));
      setCompilerProblems(normalized);

      const monacoApi = getMonacoApi();
      if (!monacoApi) return;

      const uri = monacoApi.Uri.parse(`inmemory://codespacce/${fileId}`);
      const model = monacoApi.editor.getModel(uri);
      if (model && !model.isDisposed()) {
        const markers: monacoType.editor.IMarkerData[] = normalized
          .filter((p) => p.fileId === fileId)
          .map((p) => ({
            startLineNumber: Math.max(1, p.line),
            startColumn: Math.max(1, p.column),
            endLineNumber: Math.max(1, p.line),
            endColumn: Math.max(1, p.column + 1),
            severity: mapSeverityToMonaco(monacoApi, p.severity),
            message: p.message,
            source: 'Compiler',
          }));
        monacoApi.editor.setModelMarkers(model, COMPILER_MARKER_OWNER, markers);
      }
    },
    []
  );

  const clearCompilerProblems = useCallback((targetFileId?: string) => {
    setCompilerProblems((prev) =>
      targetFileId ? prev.filter((p) => p.fileId !== targetFileId) : []
    );

    const monacoApi = getMonacoApi();
    if (!monacoApi) return;

    const models = monacoApi.editor.getModels();
    for (const model of models) {
      if (model.isDisposed()) continue;
      if (targetFileId) {
        const id = extractFileIdFromUri(model.uri);
        if (id !== targetFileId) continue;
      }
      if (monacoApi.editor.getModelMarkers({ resource: model.uri, owner: COMPILER_MARKER_OWNER }).length > 0) {
        monacoApi.editor.setModelMarkers(model, COMPILER_MARKER_OWNER, []);
      }
    }
  }, []);

  return {
    monacoProblems,
    compilerProblems,
    syncCompilerProblems,
    clearCompilerProblems,
  };
}
