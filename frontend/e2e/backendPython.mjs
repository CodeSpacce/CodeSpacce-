import fs from 'node:fs';
import path from 'node:path';

/**
 * Resolve the backend virtual-environment Python executable across platforms.
 *
 * Honors `BACKEND_PYTHON` env override first, otherwise chooses `.venv/Scripts/python.exe`
 * on Windows and `.venv/bin/python` on POSIX hosts (falling back if the alternate path exists).
 *
 * @param {string} backendDir
 * @param {NodeJS.Platform} [platform]
 * @param {Record<string, string | undefined>} [env]
 * @param {(p: string) => boolean} [existsSync]
 * @returns {string}
 */
export function resolveBackendPython(
  backendDir,
  platform = process.platform,
  env = process.env,
  existsSync = fs.existsSync
) {
  const explicit = env?.BACKEND_PYTHON?.trim();
  if (explicit) {
    return explicit;
  }

  const isWin = platform === 'win32';
  const pathImpl = isWin ? path.win32 : path.posix;
  const primary = isWin
    ? pathImpl.join(backendDir, '.venv', 'Scripts', 'python.exe')
    : pathImpl.join(backendDir, '.venv', 'bin', 'python');
  const fallback = isWin
    ? pathImpl.join(backendDir, '.venv', 'bin', 'python')
    : pathImpl.join(backendDir, '.venv', 'Scripts', 'python.exe');

  if (existsSync(primary)) {
    return primary;
  }
  if (existsSync(fallback)) {
    return fallback;
  }
  return primary;
}
