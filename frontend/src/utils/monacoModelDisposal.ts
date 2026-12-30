import type * as monacoType from 'monaco-editor/editor/editor.api';

type MonacoModelDisposer = (fileId: string) => void;
type MonacoRuntimeListener = (monacoInstance: typeof monacoType) => void;

let registeredDisposer: MonacoModelDisposer | null = null;
let registeredMonacoApi: typeof monacoType | null = null;
const runtimeListeners = new Set<MonacoRuntimeListener>();

export function registerMonacoModelDisposer(disposer: MonacoModelDisposer): void {
  registeredDisposer = disposer;
}

export function disposeMonacoModel(fileId: string): void {
  registeredDisposer?.(fileId);
}

export function registerMonacoRuntime(monacoInstance: typeof monacoType): void {
  registeredMonacoApi = monacoInstance;
  for (const listener of runtimeListeners) {
    listener(monacoInstance);
  }
}

export function getMonacoApi(): typeof monacoType | null {
  return registeredMonacoApi;
}

export function onMonacoRuntimeReady(listener: MonacoRuntimeListener): () => void {
  if (registeredMonacoApi) {
    listener(registeredMonacoApi);
    return () => {};
  }
  runtimeListeners.add(listener);
  return () => {
    runtimeListeners.delete(listener);
  };
}
