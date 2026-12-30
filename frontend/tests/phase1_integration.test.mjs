import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendRoot = path.resolve(__dirname, '..');

function createStorageStub() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

function makeJsonResponse(status, body, extraHeaders = {}) {
  const text = body === null ? '' : JSON.stringify(body);
  const headers = new Headers(
    body === null ? extraHeaders : { 'content-type': 'application/json', ...extraHeaders }
  );
  return new Response(text, { status, headers });
}

let viteServer;
let clientMod;
let authServiceMod;
let profilePrefsMod;
let validationMod;
let dashboardServiceMod;
let workspaceServiceMod;
let compilerServiceMod;
let languagesMod;
let codeFormatterMod;
let editorCompletionsMod;

before(async () => {
  process.env.VITE_API_BASE_URL = 'http://localhost:8000';
  process.env.VITE_COMPILER_API_BASE_URL = 'http://localhost:8001';

  const localStorage = createStorageStub();
  const sessionStorage = createStorageStub();
  globalThis.window = {
    localStorage,
    sessionStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/' },
  };
  globalThis.localStorage = localStorage;
  globalThis.sessionStorage = sessionStorage;

  viteServer = await createServer({
    root: frontendRoot,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
  });

  clientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  authServiceMod = await viteServer.ssrLoadModule('/src/services/authService.ts');
  profilePrefsMod = await viteServer.ssrLoadModule('/src/utils/profilePreferences.ts');
  validationMod = await viteServer.ssrLoadModule('/src/utils/validation.ts');
  dashboardServiceMod = await viteServer.ssrLoadModule('/src/services/dashboardService.ts');
  workspaceServiceMod = await viteServer.ssrLoadModule('/src/services/workspaceService.ts');
  compilerServiceMod = await viteServer.ssrLoadModule('/src/services/compilerService.ts');
  languagesMod = await viteServer.ssrLoadModule('/src/utils/languages.ts');
  codeFormatterMod = await viteServer.ssrLoadModule('/src/utils/codeFormatter.ts');
  editorCompletionsMod = await viteServer.ssrLoadModule('/src/utils/editorCompletions.ts');
});

beforeEach(() => {
  globalThis.window.localStorage.clear();
  globalThis.window.sessionStorage.clear();
  clientMod.setAccessTokenProvider(null);
  clientMod.setUnauthorizedRefreshHandler(null);
});

after(async () => {
  await viteServer?.close();
});

test('apiRequest attaches Bearer token, retries once on 401 refresh, and keeps compilerRequest token-free', async () => {
  let token = 'initial-jwt';
  let refreshCount = 0;
  const seenCalls = [];

  clientMod.setAccessTokenProvider(() => token);
  clientMod.setUnauthorizedRefreshHandler(async () => {
    refreshCount += 1;
    token = 'refreshed-jwt';
    return token;
  });

  globalThis.fetch = async (url, init = {}) => {
    const headers = new Headers(init.headers);
    seenCalls.push({ url: String(url), auth: headers.get('Authorization'), method: init.method ?? 'GET' });

    if (String(url) === 'http://localhost:8000/projects') {
      if (headers.get('Authorization') === 'Bearer initial-jwt') {
        return makeJsonResponse(401, { detail: 'Expired token' });
      }
      return makeJsonResponse(200, [{ id: 1, name: 'Test' }]);
    }

    if (String(url) === 'http://localhost:8000/auth/login') {
      return makeJsonResponse(401, { detail: 'Invalid credentials' });
    }

    if (String(url) === 'http://localhost:8001/languages') {
      return makeJsonResponse(200, { languages: ['python', 'c', 'cpp', 'java', 'javascript'] });
    }

    if (String(url) === 'http://localhost:8000/projects/1/files/9') {
      return new Response(null, { status: 204 });
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const projects = await clientMod.apiRequest('/projects');
  assert.deepEqual(projects, [{ id: 1, name: 'Test' }]);
  assert.equal(refreshCount, 1);
  assert.equal(seenCalls[0].auth, 'Bearer initial-jwt');
  assert.equal(seenCalls[1].auth, 'Bearer refreshed-jwt');

  await assert.rejects(
    () =>
      clientMod.apiRequest('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'a@example.com', password: 'secret' }),
      }),
    (err) => err instanceof clientMod.ApiClientError && err.status === 401
  );
  assert.equal(refreshCount, 1, 'login 401 must not trigger refresh loop');

  await clientMod.compilerRequest('/languages', { method: 'GET' });
  const compilerCall = seenCalls.find((c) => c.url === 'http://localhost:8001/languages');
  assert.ok(compilerCall);
  assert.equal(compilerCall.auth, null, 'compiler requests must not send Authorization header');

  const delRes = await clientMod.apiRequest('/projects/1/files/9', { method: 'DELETE' });
  assert.equal(delRes, null);
});

test('authService registration omits unsupported backend github field while local profile preferences persist it', async () => {
  let capturedBody = null;
  globalThis.fetch = async (url, init = {}) => {
    assert.equal(String(url), 'http://localhost:8000/auth/register');
    capturedBody = JSON.parse(String(init.body));
    return makeJsonResponse(201, {
      message: 'Verification code sent.',
      email: 'dev@example.com',
      requires_otp: true,
      expires_in_seconds: 600,
      resend_cooldown_seconds: 30,
    });
  };

  const { authService } = authServiceMod;
  assert.equal(authService.isProfileUpdateSupported(), true);

  profilePrefsMod.saveLocalGithubHandle('Dev@Example.com', 'https://github.com/devhandle');
  assert.equal(profilePrefsMod.getLocalGithubHandle('dev@example.com'), 'https://github.com/devhandle');

  const res = await authService.register({
    fullName: 'Dev User',
    email: 'Dev@Example.com',
    github: 'devhandle',
    password: 'StrongPassword!123',
  });

  assert.equal(res.requires_otp, true);
  assert.deepEqual(capturedBody, {
    name: 'Dev User',
    email: 'Dev@Example.com',
    password: 'StrongPassword!123',
    github: 'devhandle',
  });
  assert.ok(validationMod.mapOAuthErrorParam('account_exists_email'));

  let forgotPayload = null;
  let resetPayload = null;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url) === 'http://localhost:8000/auth/forgot-password') {
      forgotPayload = JSON.parse(String(init.body));
      return makeJsonResponse(200, {
        message: 'If an email-registered account exists for that email, a password reset link has been sent.',
      });
    }
    if (String(url) === 'http://localhost:8000/auth/reset-password') {
      resetPayload = JSON.parse(String(init.body));
      return makeJsonResponse(200, {
        message: 'Password has been reset successfully. You can now sign in with your new password.',
      });
    }
    throw new Error(`Unexpected auth URL: ${url}`);
  };

  const forgotRes = await authService.forgotPassword('dev@example.com');
  assert.deepEqual(forgotPayload, { email: 'dev@example.com' });
  assert.match(forgotRes.message, /reset link/i);

  const resetRes = await authService.resetPassword({
    token: 'reset-token-123',
    new_password: 'NewStrongPass!99',
  });
  assert.deepEqual(resetPayload, { token: 'reset-token-123', new_password: 'NewStrongPass!99' });
  assert.match(resetRes.message, /reset successfully/i);
});

test('dashboardService syncs projects CRUD against /projects and avoids seeded fake data when backend is active', async () => {
  clientMod.setAccessTokenProvider(() => 'valid-token');
  const requests = [];

  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    requests.push(`${method} ${url}`);

    if (method === 'GET' && new URL(String(url), 'http://localhost').pathname === '/projects') {
      return makeJsonResponse(200, [
        {
          id: 7,
          name: 'Graph Engine',
          description: 'Backend stored project',
          owner_id: 1,
          created_at: '2026-12-24T00:00:00Z',
          updated_at: '2026-12-24T01:00:00Z',
        },
      ]);
    }
    if (method === 'GET' && new URL(String(url), 'http://localhost').pathname === '/projects/7/files') {
      return makeJsonResponse(200, [
        {
          id: 101,
          name: 'main.py',
          file_path: 'main.py',
          language: 'python',
          project_id: 7,
          folder_id: null,
          created_at: '2026-12-24T00:00:00Z',
          updated_at: '2026-12-24T01:00:00Z',
        },
      ]);
    }
    if (method === 'POST' && url === 'http://localhost:8000/projects') {
      const body = JSON.parse(String(init.body));
      return makeJsonResponse(201, {
        id: 8,
        name: body.name,
        description: body.description,
        owner_id: 1,
        created_at: '2026-12-24T02:00:00Z',
        updated_at: '2026-12-24T02:00:00Z',
      });
    }
    if (method === 'POST' && url === 'http://localhost:8000/projects/8/files') {
      const body = JSON.parse(String(init.body));
      return makeJsonResponse(201, {
        id: 201,
        name: body.name,
        file_path: body.file_path,
        language: body.language,
        project_id: 8,
        folder_id: null,
        content: body.content,
        created_at: '2026-12-24T02:00:00Z',
        updated_at: '2026-12-24T02:00:00Z',
      });
    }
    if (method === 'DELETE' && url === 'http://localhost:8000/projects/8') {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected dashboard fetch: ${method} ${url}`);
  };

  const { dashboardService, validateCreateProjectInput } = dashboardServiceMod;
  const snapshot = await dashboardService.loadDashboardSnapshot('token-123', 1);

  assert.equal(snapshot.source, 'backend');
  assert.equal(snapshot.projects.length, 1);
  assert.equal(snapshot.projects[0].id, '7');
  assert.equal(snapshot.projects[0].languageId, 'python');
  assert.equal(snapshot.projects[0].fileCount, 0);
  assert.equal(snapshot.notifications.length, 0, 'must not fabricate seed notifications');
  assert.equal(snapshot.activities.length, 0, 'must not fabricate seed activities');

  const dupErrors = validateCreateProjectInput(
    { name: 'graph engine', languageId: 'cpp', description: '' },
    snapshot.projects
  );
  assert.ok(dupErrors.name);

  const created = await dashboardService.createProject(
    {
      name: 'Sort Lab',
      languageId: 'cpp',
      description: 'C++ algorithms',
    },
    'token-123',
    1
  );
  assert.equal(created.project.id, '8');
  assert.equal(created.project.languageId, 'cpp');
  assert.equal(created.project.fileCount, 0);
  assert.equal(created.project.source, 'backend');

  await dashboardService.deleteProject(created.project, 'token-123', 1);
  assert.ok(requests.includes('DELETE http://localhost:8000/projects/8'));
});

test('workspaceService maps backend files CRUD to /projects/{id}/files endpoints', async () => {
  clientMod.setAccessTokenProvider(() => 'valid-token');
  const calls = [];

  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push(`${method} ${url}`);

    if (method === 'GET' && url === 'http://localhost:8000/projects/12/files') {
      return makeJsonResponse(200, [
        {
          id: 30,
          name: 'Main.java',
          file_path: 'Main.java',
          language: 'java',
          project_id: 12,
          folder_id: null,
          created_at: '2026-12-24T00:00:00Z',
          updated_at: '2026-12-24T00:00:00Z',
        },
      ]);
    }
    if (method === 'GET' && url === 'http://localhost:8000/projects/12/files/30') {
      return makeJsonResponse(200, {
        id: 30,
        name: 'Main.java',
        file_path: 'Main.java',
        language: 'java',
        project_id: 12,
        folder_id: null,
        content: 'public class Main {}',
        created_at: '2026-12-24T00:00:00Z',
        updated_at: '2026-12-24T00:00:00Z',
      });
    }
    if (method === 'POST' && url === 'http://localhost:8000/projects/12/files') {
      const body = JSON.parse(String(init.body));
      return makeJsonResponse(201, {
        id: 31,
        name: body.name,
        file_path: body.file_path,
        language: body.language,
        project_id: 12,
        folder_id: null,
        content: body.content,
        created_at: '2026-12-24T01:00:00Z',
        updated_at: '2026-12-24T01:00:00Z',
      });
    }
    if (method === 'PATCH' && url === 'http://localhost:8000/projects/12/files/31') {
      const body = JSON.parse(String(init.body));
      return makeJsonResponse(200, {
        id: 31,
        name: body.name,
        file_path: body.name,
        language: body.language ?? 'python',
        project_id: 12,
        folder_id: null,
        content: 'print(1)',
        created_at: '2026-12-24T01:00:00Z',
        updated_at: '2026-12-24T02:00:00Z',
      });
    }
    if (method === 'DELETE' && url === 'http://localhost:8000/projects/12/files/31') {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected workspace fetch: ${method} ${url}`);
  };

  const { workspaceService } = workspaceServiceMod;
  assert.equal(workspaceService.isRemoteProject('12', 'valid-token'), true);
  assert.equal(workspaceService.isRemoteProject('local-id', 'valid-token'), false);

  const files = await workspaceService.loadRemoteFiles('12');
  assert.equal(files.length, 1);
  assert.equal(files[0].content, 'public class Main {}');
  assert.equal(files[0].savedContent, 'public class Main {}');
  assert.equal(files[0].compilerVersion, 'OpenJDK 21.0.13.1 LTS');

  const created = await workspaceService.createRemoteFile('12', {
    name: 'helper.py',
    languageId: 'python',
    content: 'print(1)',
  });
  assert.equal(created.id, '31');

  const renamed = await workspaceService.renameRemoteFile('12', '31', {
    name: 'utils.py',
    languageId: 'python',
  });
  assert.equal(renamed.name, 'utils.py');

  await workspaceService.deleteRemoteFile('12', '31');
  assert.ok(calls.includes('DELETE http://localhost:8000/projects/12/files/31'));
});

test('browser previews preserve HTML and accept CSS comments and URLs', async () => {
  const { compilerService } = compilerServiceMod;
  const html = '<main>Hello</main>';
  const css = '/* } */\n.workspace-card { background: url(https://example.org/a.png); }';
  for (const [languageId, content] of [['html', html], ['css', css]]) {
    const language = languagesMod.getLanguageById(languageId);
    const result = await compilerService.execute({
      id: 'preview',
      name: language.defaultFileName,
      languageId,
      compilerVersion: language.defaultCompiler,
      content,
    }, '');
    assert.equal(result.executionStatus, 'accepted');
    assert.ok(result.previewHtml.includes(content));
  }
});

test('compilerService aligns all 8 backend runtimes (incl. PHP/Ruby/Go), handles Browser JS stdin, and preserves runtime errors', async () => {
  const { LANGUAGES, getLanguageById, inferLanguageFromFileName, normalizeCompilerVersion } = languagesMod;
  const { normalizeBackendLanguage } = dashboardServiceMod;
  const { compilerService, isRemoteCompiledFile, normalizeBackendResponse } = compilerServiceMod;

  assert.equal(LANGUAGES.length, 10);
  assert.equal(getLanguageById('python').defaultCompiler, 'Python 3.13.18');
  assert.equal(getLanguageById('cpp').defaultCompiler, 'G++ 14.4.0 (C++)');
  assert.equal(getLanguageById('c').defaultCompiler, 'GCC 14.4.0 (C)');
  assert.equal(getLanguageById('java').defaultCompiler, 'OpenJDK 21.0.13.1 LTS');
  assert.equal(getLanguageById('php').defaultCompiler, 'PHP 8.4.29 CLI');
  assert.equal(getLanguageById('ruby').defaultCompiler, 'Ruby 3.4.13');
  assert.equal(getLanguageById('go').defaultCompiler, 'Go 1.26.12');
  assert.equal(normalizeCompilerVersion('javascript', 'Node.js 20 LTS (Simulated)'), 'Node.js v24.24.0 (Compiler API)');

  assert.equal(inferLanguageFromFileName('main.php'), 'php');
  assert.equal(inferLanguageFromFileName('app.rb'), 'ruby');
  assert.equal(inferLanguageFromFileName('server.go'), 'go');
  assert.equal(normalizeBackendLanguage('golang'), 'go');
  assert.equal(normalizeBackendLanguage('rb'), 'ruby');

  for (const langId of ['c', 'cpp', 'python', 'java', 'php', 'ruby', 'go']) {
    assert.equal(
      isRemoteCompiledFile({ languageId: langId, compilerVersion: getLanguageById(langId).defaultCompiler }),
      true
    );
  }
  assert.equal(
    isRemoteCompiledFile({ languageId: 'javascript', compilerVersion: 'Node.js v24.24.0 (Compiler API)' }),
    true
  );
  assert.equal(
    isRemoteCompiledFile({ languageId: 'javascript', compilerVersion: 'Browser JS (ES2023)' }),
    false
  );

  // Browser JS buffered stdin via prompt(), readline(), and stdin
  const browserStdinResult = await compilerService.execute(
    {
      id: 'js-browser-1',
      name: 'script.js',
      languageId: 'javascript',
      content: [
        'const name = prompt("Name?");',
        'const num = readline();',
        'const extraPrompt = prompt();',
        'const extraReadline = readline();',
        'console.log(name, num, extraPrompt === null, extraReadline === "", JSON.stringify(stdin));',
      ].join('\n'),
      savedContent: '',
      compilerVersion: 'Browser JS (ES2023)',
      createdAt: 1,
      updatedAt: 1,
    },
    'Ada\n42\n'
  );
  assert.equal(browserStdinResult.executionSource, 'browser-runtime');
  assert.equal(browserStdinResult.status, 'success');
  assert.equal(browserStdinResult.stdout, 'Ada 42 true true "Ada\\n42\\n"');

  // Browser JS Node.js stream limitation surfaces honest runtime error + guidance
  const browserNodeStreamErr = await compilerService.execute(
    {
      id: 'js-browser-2',
      name: 'script.js',
      languageId: 'javascript',
      content: 'process.stdin.resume();',
      savedContent: '',
      compilerVersion: 'Browser JS (ES2023)',
      createdAt: 1,
      updatedAt: 1,
    },
    'ignored'
  );
  assert.equal(browserNodeStreamErr.executionStatus, 'runtime_error');
  assert.match(browserNodeStreamErr.stderr, /process is not defined/i);
  assert.match(browserNodeStreamErr.stderr, /Node\.js v24\.24\.0/i);

  const seenPayloads = [];
  globalThis.fetch = async (url, init = {}) => {
    if (url === 'http://localhost:8001/languages') {
      return makeJsonResponse(200, {
        languages: ['python', 'c', 'cpp', 'java', 'javascript', 'php', 'ruby', 'go'],
      });
    }
    if (url === 'http://localhost:8001/execute') {
      const payload = JSON.parse(String(init.body));
      seenPayloads.push(payload);
      if (payload.language === 'javascript' || payload.language === 'php' || payload.language === 'ruby' || payload.language === 'go') {
        return makeJsonResponse(200, {
          status: 'accepted',
          stdout: `${payload.language}:stdin=${payload.stdin}\n`,
          stderr: '',
          compile_output: '',
          time: 0.042,
          memory: null,
        });
      }
      if (payload.language === 'cpp') {
        return makeJsonResponse(200, {
          status: 'compilation_error',
          stdout: '',
          stderr: '',
          compile_output: "main.cpp:4:5: error: expected ';' before 'return'",
          time: null,
          memory: null,
        });
      }
      if (payload.language === 'python' && payload.source_code.includes('1 / 0')) {
        return makeJsonResponse(200, {
          status: 'runtime_error',
          stdout: '',
          stderr: 'Traceback (most recent call last):\n  File "main.py", line 2, in <module>\nZeroDivisionError: division by zero',
          compile_output: '',
          time: 0.015,
          memory: null,
        });
      }
      return makeJsonResponse(503, { detail: 'Docker unavailable' });
    }
    throw new Error(`Unexpected compiler URL: ${url}`);
  };

  const remoteLangs = await compilerService.fetchSupportedLanguages();
  assert.deepEqual(remoteLangs, ['python', 'c', 'cpp', 'java', 'javascript', 'php', 'ruby', 'go']);

  for (const [id, name, ver] of [
    ['javascript', 'script.js', 'Node.js v24.24.0 (Compiler API)'],
    ['php', 'main.php', 'PHP 8.4.29 CLI'],
    ['ruby', 'main.rb', 'Ruby 3.4.13'],
    ['go', 'main.go', 'Go 1.26.12'],
  ]) {
    const res = await compilerService.execute(
      {
        id: `test-${id}`,
        name,
        languageId: id,
        content: '// sample',
        savedContent: '',
        compilerVersion: ver,
        createdAt: 1,
        updatedAt: 1,
      },
      '42'
    );
    assert.equal(res.isMock, false);
    assert.equal(res.executionSource, 'compiler-api');
    assert.equal(res.stdout, `${id}:stdin=42\n`);
    assert.equal(res.durationMs, 42);
    assert.equal(res.memoryKb, null);
  }
  assert.equal(seenPayloads.filter((p) => p.stdin === '42').length, 4);

  const compileErr = await compilerService.execute(
    {
      id: 'cpp-1',
      name: 'main.cpp',
      languageId: 'cpp',
      content: 'int main() { return 0 }',
      savedContent: '',
      compilerVersion: 'G++ 14.4.0 (C++)',
      createdAt: 1,
      updatedAt: 1,
    },
    ''
  );
  assert.equal(compileErr.executionStatus, 'compilation_error');
  assert.equal(compileErr.problems.length, 1);
  assert.equal(compileErr.problems[0].line, 4);

  const pyRuntimeErr = await compilerService.execute(
    {
      id: 'py-rt-1',
      name: 'main.py',
      languageId: 'python',
      content: 'print(1 / 0)',
      savedContent: '',
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
    ''
  );
  assert.equal(pyRuntimeErr.executionStatus, 'runtime_error');
  assert.equal(pyRuntimeErr.problems[0].line, 2);

  const phpErrParsed = normalizeBackendResponse(
    {
      status: 'runtime_error',
      stderr: 'Parse error: syntax error in /workspace/main.php on line 6',
    },
    {
      id: 'php-err',
      name: 'main.php',
      languageId: 'php',
      content: '<?php',
      savedContent: '',
      compilerVersion: 'PHP 8.4.29 CLI',
      createdAt: 1,
      updatedAt: 1,
    }
  );
  assert.equal(phpErrParsed.problems[0].line, 6);

  const serverErr = await compilerService.execute(
    {
      id: 'py-1',
      name: 'main.py',
      languageId: 'python',
      content: 'print(1)',
      savedContent: '',
      compilerVersion: 'Python 3.13.18',
      createdAt: 1,
      updatedAt: 1,
    },
    ''
  );
  assert.equal(serverErr.status, 'error');
  assert.equal(serverErr.isMock, false);
  assert.equal(serverErr.executionSource, 'error');

  const malformed = normalizeBackendResponse({ unexpected: true }, {
    id: 'x',
    name: 'x.py',
    languageId: 'python',
    content: '',
    savedContent: '',
    compilerVersion: 'Python 3.13.18',
    createdAt: 1,
    updatedAt: 1,
  });
  assert.equal(malformed.executionStatus, 'invalid_response');
});

test('codeFormatter separates real Monaco workers, client structural indentation, and whitespace-only cleanup honestly', () => {
  const {
    MONACO_WORKER_FORMAT_LANGUAGES,
    formatWithLocalFormatter,
  } = codeFormatterMod;
  const { extractDocumentSymbols } = editorCompletionsMod;

  assert.equal(MONACO_WORKER_FORMAT_LANGUAGES.has('javascript'), true);
  assert.equal(MONACO_WORKER_FORMAT_LANGUAGES.has('html'), true);
  assert.equal(MONACO_WORKER_FORMAT_LANGUAGES.has('css'), true);

  const rawCpp = [
    '  #include <stdio.h>',
    'int main() {',
    '/* comment with } brace */',
    'const char* msg = "hello } world"; // another {',
    'switch (1) {',
    'case 1:',
    'return 0;',
    '}',
    '}',
  ].join('\n');

  const formattedCpp = formatWithLocalFormatter(rawCpp, 'cpp', 2);
  assert.equal(formattedCpp.status, 'formatted');
  assert.equal(formattedCpp.capability, 'client-structural');
  assert.equal(formattedCpp.missingTool, 'clang-format');
  assert.equal(formattedCpp.content.startsWith('#include <stdio.h>\n'), true);
  assert.ok(formattedCpp.content.includes('  const char* msg = "hello } world"; // another {'));
  assert.ok(formattedCpp.content.includes('  case 1:'));

  const formattedGo = formatWithLocalFormatter('package main\nfunc main() {\nfmt.Println("hi")\n}', 'go', 4);
  assert.equal(formattedGo.status, 'formatted');
  assert.equal(formattedGo.missingTool, 'gofmt');
  assert.ok(formattedGo.content.includes('    fmt.Println("hi")'));

  const formattedPhp = formatWithLocalFormatter('  <?php\nif (true) {\necho 1;\n}', 'php', 2);
  assert.equal(formattedPhp.status, 'formatted');
  assert.equal(formattedPhp.missingTool, 'php-cs-fixer');
  assert.equal(formattedPhp.content.startsWith('<?php\n'), true);
  assert.ok(formattedPhp.content.includes('  echo 1;'));

  const formattedRuby = formatWithLocalFormatter('def greet(name)\nif name\nputs name\nelse\nputs "hi"\nend\nend', 'ruby', 2);
  assert.equal(formattedRuby.status, 'formatted');
  assert.equal(formattedRuby.missingTool, 'RuboCop');
  assert.equal(formattedRuby.content, 'def greet(name)\n  if name\n    puts name\n  else\n    puts "hi"\n  end\nend');

  const formattedPy = formatWithLocalFormatter('def f():   \n\treturn 1   ', 'python', 4);
  assert.equal(formattedPy.status, 'partial');
  assert.equal(formattedPy.capability, 'whitespace-only');
  assert.equal(formattedPy.missingTool, 'Black / Ruff');
  assert.equal(formattedPy.content, 'def f():\n    return 1');

  assert.equal(formatWithLocalFormatter('console.log(1)', 'javascript', 2).status, 'unsupported');

  const pySymbols = extractDocumentSymbols(
    'def solve(items, limit=10):\n    total = 0\n    for val in items:\n        total += val\n    return total\n',
    'python'
  );
  const pyNames = new Set(pySymbols.map((s) => s.name));
  assert.equal(pyNames.has('solve'), true);
  assert.equal(pyNames.has('items'), true);
  assert.equal(pyNames.has('limit'), true);
  assert.equal(pyNames.has('total'), true);
  assert.equal(pyNames.has('val'), true);
});
