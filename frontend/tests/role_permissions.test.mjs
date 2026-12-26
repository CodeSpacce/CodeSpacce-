import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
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

function makeJsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

let viteServer;
let clientMod;
let permissionsMod;
let sharingServiceMod;
let cloudSyncMod;
let authMod;
let useWorkspaceFilesMod;
let useMonacoEditorMod;
let useProjectPermissionsMod;
let MonacoCodeEditor;
let RoleBadge;
let EditorPermissionBanner;
let WorkspaceHeader;
let WorkspaceStatusBar;
let LanguageExplorer;
let EditorTabs;
let EditorToolbar;
let ShareProjectContent;

before(async () => {
  process.env.VITE_API_BASE_URL = 'http://localhost:8000';

  const localStorage = createStorageStub();
  const sessionStorage = createStorageStub();
  globalThis.window = {
    localStorage,
    sessionStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/' },
  };
  globalThis.document = {
    documentElement: {
      classList: {
        contains: () => false,
        toggle: () => false,
      },
    },
  };
  globalThis.localStorage = localStorage;
  globalThis.sessionStorage = sessionStorage;

  viteServer = await createServer({
    root: frontendRoot,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'lucide-react'],
      noExternal: ['@monaco-editor/react'],
    },
    plugins: [
      {
        name: 'test-ssr-monaco-stub',
        enforce: 'pre',
        resolveId(source) {
          if (source.endsWith('/monacoSetup') || source.endsWith('/monacoSetup.ts')) {
            return '/__test_monaco_setup_stub__.ts';
          }
          if (source === '@monaco-editor/react') {
            return '/__test_monaco_react_stub__.tsx';
          }
          if (source.endsWith('.css')) {
            return '/__test_noop_css__.css';
          }
          return null;
        },
        load(id) {
          if (id === '/__test_monaco_setup_stub__.ts') {
            return `
              export function disposeMonacoModel() {}
              export function configureMonacoEnvironment() {}
              export function registerCodeSpacceMonaco() {}
              export function getMonacoModelUri(id) { return 'file:///' + id; }
              export function resolveMonacoTheme() { return 'vs-dark'; }
            `;
          }
          if (id === '/__test_monaco_react_stub__.tsx') {
            return `
              import React from 'react';
              export const loader = { config() {} };
              export default function MockMonacoEditor(props) {
                globalThis.__lastMonacoEditorProps = props;
                return React.createElement('div', {
                  'data-testid': 'monaco-editor-mock',
                  'data-monaco-readonly': String(Boolean(props.options?.readOnly)),
                });
              }
            `;
          }
          if (id === '/__test_noop_css__.css') {
            return '';
          }
          return null;
        },
      },
    ],
    appType: 'custom',
  });

  clientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  permissionsMod = await viteServer.ssrLoadModule('/src/utils/projectPermissions.ts');
  sharingServiceMod = await viteServer.ssrLoadModule('/src/services/sharingService.ts');
  cloudSyncMod = await viteServer.ssrLoadModule('/src/utils/cloudSync.ts');
  authMod = await viteServer.ssrLoadModule('/src/contexts/AuthContext.tsx');
  useWorkspaceFilesMod = await viteServer.ssrLoadModule('/src/hooks/useWorkspaceFiles.ts');
  useMonacoEditorMod = await viteServer.ssrLoadModule('/src/hooks/useMonacoEditor.ts');
  useProjectPermissionsMod = await viteServer.ssrLoadModule('/src/hooks/useProjectPermissions.ts');
  MonacoCodeEditor = (await viteServer.ssrLoadModule('/src/components/workspace/MonacoCodeEditor.tsx'))
    .default;

  const roleBadgeMod = await viteServer.ssrLoadModule('/src/components/workspace/RoleBadge.tsx');
  RoleBadge = roleBadgeMod.RoleBadge;
  EditorPermissionBanner = roleBadgeMod.EditorPermissionBanner;

  WorkspaceHeader = (await viteServer.ssrLoadModule('/src/components/workspace/WorkspaceHeader.tsx'))
    .default;
  WorkspaceStatusBar = (
    await viteServer.ssrLoadModule('/src/components/workspace/WorkspaceStatusBar.tsx')
  ).default;
  LanguageExplorer = (
    await viteServer.ssrLoadModule('/src/components/workspace/LanguageExplorer.tsx')
  ).default;
  EditorTabs = (await viteServer.ssrLoadModule('/src/components/workspace/EditorTabs.tsx')).default;
  EditorToolbar = (await viteServer.ssrLoadModule('/src/components/workspace/EditorToolbar.tsx'))
    .default;
  ShareProjectContent = (
    await viteServer.ssrLoadModule('/src/components/workspace/ShareProjectModal.tsx')
  ).ShareProjectContent;
});

after(async () => {
  await viteServer?.close();
});

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();
  clientMod.setAccessTokenProvider(null);
  clientMod.setUnauthorizedRefreshHandler(null);
});

function sampleFile(overrides = {}) {
  return {
    id: '101',
    name: 'main.cpp',
    filePath: 'main.cpp',
    folderId: null,
    languageId: 'cpp',
    content: '#include <iostream>\nint main() { return 0; }\n',
    savedContent: '#include <iostream>\nint main() { return 0; }\n',
    compilerVersion: 'GCC 13.2.0',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

function captureWorkspaceHook(permissions) {
  let captured = null;
  function Harness() {
    captured = useWorkspaceFilesMod.useWorkspaceFiles({
      projectId: permissions.projectId ?? undefined,
      projectName: 'Role Guard Test Project',
      initialLanguageId: 'cpp',
      permissions,
      onLog: () => {},
      onNotify: () => {},
    });
    return null;
  }
  renderToStaticMarkup(
    React.createElement(authMod.AuthProvider, null, React.createElement(Harness))
  );
  return captured;
}

test('1. OWNER resolution from authoritative backend ownership grants full workspace & sharing access', async () => {
  clientMod.setAccessTokenProvider(() => 'owner-token');
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/projects/42')) {
      return makeJsonResponse(200, {
        id: 42,
        name: 'Team Sandbox',
        description: 'Cloud workspace',
        owner_id: 7,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      });
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const perms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '42',
    projectSource: 'backend',
    currentUserId: 7,
    accessToken: 'owner-token',
    apiConfigured: true,
  });

  assert.equal(perms.mode, 'cloud');
  assert.equal(perms.role, 'owner');
  assert.equal(perms.resolutionStatus, 'resolved');
  assert.equal(perms.isOwner, true);
  assert.equal(perms.isReadOnly, false);
  assert.equal(perms.canEditFiles, true);
  assert.equal(perms.canCreateFiles, true);
  assert.equal(perms.canCreateFolders, true);
  assert.equal(perms.canRenameFiles, true);
  assert.equal(perms.canMoveFiles, true);
  assert.equal(perms.canDeleteFiles, true);
  assert.equal(perms.canUploadFiles, true);
  assert.equal(perms.canSaveFiles, true);
  assert.equal(perms.canFormatCode, true);
  assert.equal(perms.canManageCollaborators, true);
  assert.equal(perms.canManageShareLinks, true);
  assert.equal(perms.canManageSharing, true);
  assert.equal(perms.canDeleteProject, true);
  assert.equal(perms.indicator.badgeText, 'OWNER');
});

test('2 & 9. EDITOR resolves via backend role, can edit/save/manage files, and cannot access owner sharing controls', async () => {
  clientMod.setAccessTokenProvider(() => 'editor-token');
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/projects/42')) {
      return makeJsonResponse(200, {
        id: 42,
        name: 'Team Sandbox',
        description: null,
        owner_id: 7,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      });
    }
    if (u.endsWith('/projects/42/members')) {
      return makeJsonResponse(200, [
        {
          id: 1,
          project_id: 42,
          user_id: 19,
          role: 'editor',
          user_email: 'editor@example.com',
          user_name: 'Editor User',
          invited_by: 7,
          created_at: '2026-01-01T00:00:00Z',
        },
      ]);
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const perms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '42',
    projectSource: 'backend',
    currentUserId: 19,
    accessToken: 'editor-token',
    apiConfigured: true,
  });

  assert.equal(perms.role, 'editor');
  assert.equal(perms.isOwner, false);
  assert.equal(perms.isReadOnly, false);
  assert.equal(perms.canEditFiles, true);
  assert.equal(perms.canCreateFiles, true);
  assert.equal(perms.canCreateFolders, true);
  assert.equal(perms.canRenameFiles, true);
  assert.equal(perms.canMoveFiles, true);
  assert.equal(perms.canDeleteFiles, true);
  assert.equal(perms.canUploadFiles, true);
  assert.equal(perms.canSaveFiles, true);
  assert.equal(perms.canFormatCode, true);
  assert.equal(perms.canManageCollaborators, false);
  assert.equal(perms.canManageShareLinks, false);
  assert.equal(perms.canManageSharing, false);
  assert.equal(perms.canDeleteProject, false);
  assert.equal(perms.indicator.badgeText, 'EDITOR');

  // Verify ShareProjectContent hides Invite/Role/Remove controls for non-owner Editor
  const shareMarkup = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Team Sandbox',
      isCloudProject: true,
      isLoading: false,
      permissions: perms,
      overview: {
        projectId: '42',
        projectName: 'Team Sandbox',
        isCloudProject: true,
        availability: 'restricted',
        statusTitle: 'Shared Project Access',
        statusMessage: 'Collaborator roster loaded.',
        isOwner: false,
        resolvedOwnerId: 7,
        members: { status: 'ready', items: [], error: null },
        shareLinks: { status: 'role-restricted', items: [], error: null, note: 'Owner only.' },
        canRetry: false,
      },
      onRetry: () => {},
      onInviteMember: async () => true,
      onUpdateMemberRole: async () => true,
      onRemoveMember: async () => true,
    })
  );
  assert.match(shareMarkup, /Role: EDITOR/);
  assert.doesNotMatch(shareMarkup, /Invite Collaborator/);
  assert.doesNotMatch(shareMarkup, /Remove Access/);
});

test('3. VIEWER resolves cleanly as read-only and blocks editing, mutations, saving, and owner sharing', async () => {
  clientMod.setAccessTokenProvider(() => 'viewer-token');
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/projects/42')) {
      return makeJsonResponse(403, { detail: 'Owner access required' });
    }
    if (u.endsWith('/projects/42/members')) {
      return makeJsonResponse(200, [
        {
          id: 2,
          project_id: 42,
          user_id: 25,
          role: 'viewer',
          user_email: 'viewer@example.com',
          user_name: 'Viewer User',
          invited_by: 7,
          created_at: '2026-01-01T00:00:00Z',
        },
      ]);
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const perms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '42',
    projectSource: 'backend',
    currentUserId: 25,
    accessToken: 'viewer-token',
    apiConfigured: true,
  });

  assert.equal(perms.role, 'viewer');
  assert.equal(perms.resolutionStatus, 'resolved');
  assert.equal(perms.isOwner, false);
  assert.equal(perms.isReadOnly, true);
  assert.equal(perms.canViewFiles, true);
  assert.equal(perms.canEditFiles, false);
  assert.equal(perms.canCreateFiles, false);
  assert.equal(perms.canCreateFolders, false);
  assert.equal(perms.canRenameFiles, false);
  assert.equal(perms.canMoveFiles, false);
  assert.equal(perms.canDeleteFiles, false);
  assert.equal(perms.canUploadFiles, false);
  assert.equal(perms.canSaveFiles, false);
  assert.equal(perms.canFormatCode, false);
  assert.equal(perms.canChangeCompilerVersion, false);
  assert.equal(perms.canManageCollaborators, false);
  assert.equal(perms.canManageShareLinks, false);
  assert.equal(perms.canManageSharing, false);
  assert.equal(perms.canDeleteProject, false);
  assert.equal(perms.indicator.badgeText, 'VIEWER · Read-only');
});

test('4. MonacoCodeEditor configures readOnly option and useMonacoEditor blocks mutating actions in readOnly mode', async () => {
  const editorMarkup = renderToStaticMarkup(
    React.createElement(MonacoCodeEditor, {
      fileId: '101',
      value: 'int main() { return 0; }',
      languageId: 'cpp',
      readOnly: true,
      settings: {
        fontSize: 14,
        tabSize: 2,
        wordWrap: 'on',
        minimap: false,
        lineNumbers: 'on',
        eol: 'LF',
        theme: 'auto',
      },
      onCursorChange: () => {},
    })
  );
  assert.match(editorMarkup, /data-monaco-readonly="true"/);
  assert.equal(globalThis.__lastMonacoEditorProps?.options?.readOnly, true);

  let hookHandle = null;
  function EditorHookHarness({ readOnly }) {
    hookHandle = useMonacoEditorMod.useMonacoEditor({
      readOnly,
      onCursorChange: () => {},
    });
    return null;
  }

  renderToStaticMarkup(React.createElement(EditorHookHarness, { readOnly: true }));
  assert.ok(hookHandle);

  const triggered = [];
  let editExecuted = false;
  let formatRan = false;
  const fakeEditor = {
    getPosition: () => ({ lineNumber: 1, column: 1 }),
    onDidChangeCursorPosition: () => ({ dispose: () => {} }),
    onKeyDown: () => ({ dispose: () => {} }),
    trigger: (_src, id) => {
      triggered.push(id);
    },
    focus: () => {},
    getAction: (id) => ({
      isSupported: () => true,
      run: async () => {
        if (id === 'editor.action.formatDocument') formatRan = true;
        triggered.push(id);
      },
    }),
    getModel: () => ({
      getValue: () => 'int main() {}',
      getFullModelRange: () => ({}),
      getLineCount: () => 1,
      getLineMaxColumn: () => 14,
    }),
    pushUndoStop: () => {},
    executeEdits: () => {
      editExecuted = true;
      return true;
    },
    setPosition: () => {},
  };
  const fakeMonaco = { KeyCode: { KeyF: 1, KeyS: 2, Enter: 3, NumpadEnter: 4, Equal: 5, NumpadAdd: 6, Minus: 7, NumpadSubtract: 8, Digit0: 9, Numpad0: 10, KeyP: 11 } };

  hookHandle.handleMount(fakeEditor, fakeMonaco);
  hookHandle.undo();
  hookHandle.redo();
  hookHandle.triggerReplace();
  const formatted = await hookHandle.formatDocument();
  const applied = hookHandle.applyFormattedContent('changed');
  hookHandle.triggerFind();

  assert.equal(formatted, false);
  assert.equal(applied, false);
  assert.equal(editExecuted, false);
  assert.equal(formatRan, false);
  assert.equal(triggered.includes('undo'), false);
  assert.equal(triggered.includes('redo'), false);
  assert.equal(triggered.includes('editor.action.startFindReplaceAction'), false);
  // triggerReplace falls back to read-only Find and triggerFind runs actions.find
  assert.deepEqual(triggered, ['actions.find', 'actions.find']);
});

test('5, 6 & 7. VIEWER cannot create files/folders, rename, move, delete, upload, or save via workspace hook actions', async () => {
  clientMod.setAccessTokenProvider(() => 'viewer-token');
  const fetchCalls = [];
  globalThis.fetch = async (url) => {
    fetchCalls.push(String(url));
    return makeJsonResponse(200, []);
  };

  const viewerPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'viewer',
  });

  const actions = captureWorkspaceHook(viewerPerms);
  assert.ok(actions);
  fetchCalls.length = 0;

  const createdFile = await actions.createFile('hacked.cpp', 'cpp');
  const createdFolder = await actions.createFolder('hacked-dir', null);
  await actions.selectLanguage('python');
  await actions.renameFile('101', 'renamed.cpp');
  const moved = await actions.moveFile('101', 'folder-2');
  actions.requestDeleteFile('101');
  const localOpened = actions.openLocalFile('local.cpp', 'int main() {}');
  const uploaded = await actions.uploadFiles([
    { name: 'evil.py', size: 12, text: async () => 'print(1)\n' },
  ]);
  await actions.saveFile(sampleFile());
  await actions.saveAllFiles();
  await actions.saveAsFile('copy.cpp');
  await actions.retrySync();

  assert.equal(createdFile, null);
  assert.equal(createdFolder.ok, false);
  assert.match(createdFolder.error ?? '', /Viewer/i);
  assert.equal(moved.ok, false);
  assert.match(moved.error ?? '', /Viewer/i);
  assert.equal(localOpened, null);
  assert.equal(uploaded.uploaded.length, 0);
  assert.match(uploaded.error ?? '', /Viewer/i);
  assert.equal(fetchCalls.length, 0, 'Viewer must never fire mutating API calls');
});

test('8. Command Palette filtering blocks Viewer mutations/sharing and Editor sharing while preserving read-only commands', () => {
  const allCommands = [
    { id: 'cmd-run' },
    { id: 'cmd-save' },
    { id: 'cmd-save-all' },
    { id: 'cmd-new' },
    { id: 'cmd-new-folder' },
    { id: 'cmd-rename' },
    { id: 'cmd-move-file' },
    { id: 'cmd-open' },
    { id: 'cmd-upload-files' },
    { id: 'cmd-export-zip' },
    { id: 'cmd-share-project' },
    { id: 'cmd-find' },
    { id: 'cmd-replace' },
    { id: 'cmd-format' },
    { id: 'cmd-zoom-in' },
    { id: 'cmd-settings' },
  ];

  const viewerPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'viewer',
  });
  const viewerIds = permissionsMod
    .filterPaletteCommandsByPermissions(allCommands, viewerPerms)
    .map((c) => c.id);

  assert.deepEqual(viewerIds, ['cmd-run', 'cmd-export-zip', 'cmd-find', 'cmd-zoom-in', 'cmd-settings']);

  const editorPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'editor',
  });
  const editorIds = permissionsMod
    .filterPaletteCommandsByPermissions(allCommands, editorPerms)
    .map((c) => c.id);

  assert.equal(editorIds.includes('cmd-save'), true);
  assert.equal(editorIds.includes('cmd-format'), true);
  assert.equal(editorIds.includes('cmd-share-project'), false);
});

test('10. Local scratchpad preserves full local editing access without pretending cloud ownership', async () => {
  const localPerms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: undefined,
    projectSource: undefined,
    currentUserId: undefined,
    accessToken: null,
  });

  assert.equal(localPerms.mode, 'local');
  assert.equal(localPerms.role, null);
  assert.equal(localPerms.isOwner, false);
  assert.equal(localPerms.isReadOnly, false);
  assert.equal(localPerms.canEditFiles, true);
  assert.equal(localPerms.canCreateFiles, true);
  assert.equal(localPerms.canSaveFiles, true);
  assert.equal(localPerms.canManageCollaborators, false);
  assert.equal(localPerms.indicator.badgeText, 'Local Scratchpad');

  const demoPerms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '101',
    projectSource: 'local-demo',
  });
  assert.equal(demoPerms.mode, 'local');
  assert.equal(demoPerms.canEditFiles, true);
});

test('11. Unknown, unauthenticated, forbidden, unavailable, or invalid roles fail closed', async () => {
  // No token
  const unauthPerms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '42',
    projectSource: 'backend',
    currentUserId: 9,
    accessToken: null,
    apiConfigured: true,
  });
  assert.equal(unauthPerms.resolutionStatus, 'unauthorized');
  assert.equal(unauthPerms.isReadOnly, true);
  assert.equal(unauthPerms.canEditFiles, false);

  // Missing owner_id + 404 /members (endpoints unavailable)
  clientMod.setAccessTokenProvider(() => 'user-token');
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/projects/42')) {
      return makeJsonResponse(200, { id: 42, name: 'Partial Project', created_at: '', updated_at: '' });
    }
    return makeJsonResponse(404, { detail: 'Not found' });
  };
  const unavailablePerms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '42',
    projectSource: 'backend',
    currentUserId: 7,
    accessToken: 'user-token',
    apiConfigured: true,
  });
  assert.equal(unavailablePerms.resolutionStatus, 'unavailable');
  assert.equal(unavailablePerms.role, null);
  assert.equal(unavailablePerms.isReadOnly, true);
  assert.equal(unavailablePerms.canEditFiles, false);
  assert.equal(unavailablePerms.canSaveFiles, false);

  // Malformed / unknown role string must never escalate or coerce silently
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/projects/42')) {
      return makeJsonResponse(200, { id: 42, name: 'X', owner_id: 7, created_at: '', updated_at: '' });
    }
    return makeJsonResponse(200, [
      { id: 1, project_id: 42, user_id: 99, role: 'superadmin', created_at: '' },
    ]);
  };
  const unknownRolePerms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '42',
    projectSource: 'backend',
    currentUserId: 99,
    accessToken: 'user-token',
    apiConfigured: true,
  });
  assert.equal(unknownRolePerms.resolutionStatus, 'unavailable');
  assert.equal(unknownRolePerms.isReadOnly, true);
  assert.equal(unknownRolePerms.canEditFiles, false);

  // HTTP 401 and network failures fail closed
  globalThis.fetch = async () => makeJsonResponse(401, { detail: 'Expired token' });
  const expiredPerms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '42',
    projectSource: 'backend',
    currentUserId: 7,
    accessToken: 'user-token',
    apiConfigured: true,
  });
  assert.equal(expiredPerms.resolutionStatus, 'unauthorized');
  assert.equal(expiredPerms.isReadOnly, true);
  assert.equal(expiredPerms.canEditFiles, false);

  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  const networkErrPerms = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '42',
    projectSource: 'backend',
    currentUserId: 7,
    accessToken: 'user-token',
    apiConfigured: true,
  });
  assert.equal(networkErrPerms.resolutionStatus, 'error');
  assert.equal(networkErrPerms.isReadOnly, true);
  assert.equal(networkErrPerms.canEditFiles, false);
  assert.equal(networkErrPerms.canRetryRoleResolution, true);
});

test('12. Switching projects immediately drops prior role permissions without stale role leakage', async () => {
  let activePermissions = null;
  function RoleHookHarness({ projectId }) {
    const res = useProjectPermissionsMod.useProjectPermissions({
      projectId,
      projectSource: 'backend',
      currentUserId: 7,
      accessToken: 'valid-token',
    });
    activePermissions = res.permissions;
    return null;
  }

  // Initial synchronous render on cloud project #42 must fail closed ("loading") before async verification
  renderToStaticMarkup(React.createElement(RoleHookHarness, { projectId: '42' }));
  assert.equal(activePermissions.projectId, '42');
  assert.equal(activePermissions.resolutionStatus, 'loading');
  assert.equal(activePermissions.isReadOnly, true);
  assert.equal(activePermissions.canEditFiles, false);

  // Resolve #42 as owner, then resolve #99 as viewer
  clientMod.setAccessTokenProvider(() => 'valid-token');
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/projects/42')) {
      return makeJsonResponse(200, { id: 42, name: 'Owned', owner_id: 7, created_at: '', updated_at: '' });
    }
    if (u.endsWith('/projects/99')) {
      return makeJsonResponse(200, { id: 99, name: 'Shared', owner_id: 3, created_at: '', updated_at: '' });
    }
    if (u.endsWith('/projects/99/members')) {
      return makeJsonResponse(200, [{ id: 1, project_id: 99, user_id: 7, role: 'viewer', created_at: '' }]);
    }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const p42 = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '42',
    currentUserId: 7,
    accessToken: 'valid-token',
    apiConfigured: true,
  });
  const p99 = await sharingServiceMod.sharingService.resolveWorkspacePermissions({
    projectId: '99',
    currentUserId: 7,
    accessToken: 'valid-token',
    apiConfigured: true,
  });

  assert.equal(p42.role, 'owner');
  assert.equal(p42.isReadOnly, false);
  assert.equal(p99.projectId, '99');
  assert.equal(p99.role, 'viewer');
  assert.equal(p99.isReadOnly, true);
  assert.equal(p99.canEditFiles, false);
  assert.equal(p99.canManageCollaborators, false);
});

test('13. Workspace header, status bar, explorer, tabs, toolbar, and editor banner render role indicators and lock controls', () => {
  const file = sampleFile();
  const viewerPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'viewer',
  });
  const ownerPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'owner',
  });
  const syncInfo = cloudSyncMod.deriveCloudSyncInfo({
    projectId: '42',
    isRemoteProject: true,
    isApiConfigured: true,
    isAuthenticated: true,
    isOnline: true,
    files: [file],
    activeFile: file,
    saveStatus: 'saved',
    isRemoteLoading: false,
    isRemoteMutating: false,
    remoteLoadError: null,
    syncError: null,
    lastCloudSyncedAt: 1700000000000,
    lastLocalSavedAt: null,
  });

  const viewerUi = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(
        authMod.AuthProvider,
        null,
        React.createElement(
          React.Fragment,
          null,
          React.createElement(WorkspaceHeader, {
            projectName: 'Shared Demo',
            activeFileName: 'main.cpp',
            cloudSync: syncInfo,
            permissions: viewerPerms,
            preferences: {
              explorerWidth: 220,
              compilerWidth: 340,
              terminalHeight: 200,
              isExplorerCollapsed: false,
              isCompilerCollapsed: false,
              isTerminalCollapsed: false,
              isEditorExpanded: false,
              isSplitView: false,
              editorSettings: {
                fontSize: 14,
                tabSize: 2,
                wordWrap: 'on',
                minimap: false,
                lineNumbers: 'on',
                eol: 'LF',
                theme: 'auto',
              },
            },
            isAiOpen: false,
            notifications: [],
            onNewFile: () => {},
            onOpenLocalFile: () => {},
            onSaveFile: () => {},
            onSaveAllFiles: () => {},
            onSaveAsFile: () => {},
            onReopenClosedTab: () => {},
            canReopenClosedTab: false,
            onDownloadFile: () => {},
            onToggleExplorer: () => {},
            onToggleCompiler: () => {},
            onToggleTerminal: () => {},
            onToggleAi: () => {},
            onToggleExpandEditor: () => {},
            onResetLayout: () => {},
            onOpenSettings: () => {},
            onOpenShortcuts: () => {},
            onOpenCommandPalette: () => {},
            onOpenProfileModal: () => {},
            onMarkAllNotificationsRead: () => {},
          }),
          React.createElement(EditorPermissionBanner, { permissions: viewerPerms }),
          React.createElement(EditorTabs, {
            files: [file],
            activeFileId: file.id,
            canCreateFiles: viewerPerms.canCreateFiles,
            canRenameFiles: viewerPerms.canRenameFiles,
            onSelectTab: () => {},
            onCloseTab: () => {},
            onNewFile: () => {},
          }),
          React.createElement(EditorToolbar, {
            activeFile: file,
            fontSize: 14,
            isRunning: false,
            isEditorExpanded: false,
            isExplorerCollapsed: false,
            isCompilerCollapsed: false,
            isMinimapEnabled: false,
            isSplitView: false,
            canEditFiles: viewerPerms.canEditFiles,
            canFormatCode: viewerPerms.canFormatCode,
            canChangeCompilerVersion: viewerPerms.canChangeCompilerVersion,
            onChangeCompilerVersion: () => {},
            onRun: () => {},
            onUndo: () => {},
            onRedo: () => {},
            onFind: () => {},
            onFormat: () => {},
            onZoomIn: () => {},
            onZoomOut: () => {},
            onResetZoom: () => {},
            onToggleMinimap: () => {},
            onToggleSplitView: () => {},
            onOpenEditorSettings: () => {},
            onToggleExpandEditor: () => {},
            onToggleExplorer: () => {},
            onToggleCompiler: () => {},
          }),
          React.createElement(LanguageExplorer, {
            selectedLanguageId: 'cpp',
            files: [file],
            folders: [],
            activeFileId: file.id,
            permissions: viewerPerms,
            onSelectLanguage: () => {},
            onSelectFile: () => {},
            onRenameFile: () => {},
            onMoveFile: () => {},
            onDeleteFile: () => {},
            onNewFile: () => {},
            onNewFolder: () => {},
            onUploadFiles: () => {},
            onExportProjectZip: () => {},
          }),
          React.createElement(WorkspaceStatusBar, {
            activeFile: file,
            cursorLine: 1,
            cursorColumn: 1,
            isRunning: false,
            cloudSync: syncInfo,
            permissions: viewerPerms,
            editorSettings: {
              fontSize: 14,
              tabSize: 2,
              wordWrap: 'on',
              minimap: false,
              lineNumbers: 'on',
              eol: 'LF',
              theme: 'auto',
            },
          })
        )
      )
    )
  );

  const getButtonTag = (markup, label) => {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = markup.match(new RegExp(`<button[^>]*aria-label="${escaped}"[^>]*>`));
    assert.ok(match, `Expected button with aria-label="${label}"`);
    return match[0];
  };

  assert.match(viewerUi, /VIEWER · Read-only/);
  assert.match(viewerUi, /Read-only access \(VIEWER\)/);
  assert.match(getButtonTag(viewerUi, 'New file'), /\sdisabled=""/);
  assert.match(getButtonTag(viewerUi, 'Upload files'), /\sdisabled=""/);
  assert.match(getButtonTag(viewerUi, 'Undo'), /\sdisabled=""/);
  assert.match(getButtonTag(viewerUi, 'Format document'), /\sdisabled=""/);
  // Find and ZIP download remain enabled for confirmed Viewer
  assert.doesNotMatch(getButtonTag(viewerUi, 'Find in editor'), /\sdisabled=""/);
  assert.doesNotMatch(getButtonTag(viewerUi, 'Download project as ZIP'), /\sdisabled=""/);

  const ownerBadge = renderToStaticMarkup(React.createElement(RoleBadge, { permissions: ownerPerms }));
  assert.match(ownerBadge, /data-project-role="owner"/);
  assert.match(ownerBadge, />OWNER</);
});
