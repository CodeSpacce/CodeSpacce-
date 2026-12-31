import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveBackendPython } from '../e2e/backendPython.mjs';

test('BUG-0043 resolves Windows Scripts/python.exe on win32 and bin/python on POSIX', () => {
  assert.equal(
    resolveBackendPython('C:\\repo\\backend', 'win32', {}, () => false),
    'C:\\repo\\backend\\.venv\\Scripts\\python.exe'
  );

  assert.equal(
    resolveBackendPython('/repo/backend', 'linux', {}, () => false),
    '/repo/backend/.venv/bin/python'
  );

  assert.equal(
    resolveBackendPython('/repo/backend', 'darwin', { BACKEND_PYTHON: '  /custom/python3  ' }, () => false),
    '/custom/python3'
  );
});
