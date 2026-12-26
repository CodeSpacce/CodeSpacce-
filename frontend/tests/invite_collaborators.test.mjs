import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
let sharingServiceMod;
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
    location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/' },
  };
  globalThis.localStorage = localStorage;
  globalThis.sessionStorage = sessionStorage;

  viteServer = await createServer({
    root: frontendRoot,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    ssr: {
      external: ['react', 'react-dom', 'react-dom/server', 'react-router-dom', 'lucide-react'],
    },
    appType: 'custom',
  });

  clientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  sharingServiceMod = await viteServer.ssrLoadModule('/src/services/sharingService.ts');
  ({ ShareProjectContent } = await viteServer.ssrLoadModule(
    '/src/components/workspace/ShareProjectModal.tsx'
  ));
});

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.sessionStorage.clear();
  clientMod.setAccessTokenProvider(null);
  clientMod.setUnauthorizedRefreshHandler(null);
});

after(async () => {
  await viteServer?.close();
});

function buildAvailableOwnerOverview(items = []) {
  return {
    projectId: '30',
    projectName: 'Collab Workspace',
    isCloudProject: true,
    availability: 'available',
    statusTitle: 'Sharing Ready',
    statusMessage: 'Connected to backend project sharing endpoints.',
    isOwner: true,
    resolvedOwnerId: 1,
    members: { status: 'ready', items, error: null },
    shareLinks: { status: 'ready', items: [], error: null },
    canRetry: false,
  };
}

test('1 & 3. Confirmed owner sees invite form with strictly VIEWER and EDITOR options and collaborator controls', () => {
  const overview = buildAvailableOwnerOverview([
    {
      id: 10,
      projectId: 30,
      userId: 2,
      role: 'viewer',
      userEmail: 'viewer@example.com',
      userName: 'Alice Viewer',
      invitedBy: 1,
      createdAt: '2026-12-25T04:00:00Z',
    },
  ]);

  const html = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Collab Workspace',
      isCloudProject: true,
      overview,
      isLoading: false,
      onRetry: () => {},
      onInviteMember: async () => true,
      onUpdateMemberRole: async () => true,
      onRemoveMember: async () => true,
    })
  );

  assert.match(html, /aria-label="Invite collaborator"/);
  assert.match(html, /type="email"/);
  assert.match(html, /aria-label="Collaborator role"/);
  assert.match(html, /<option[^>]*value="viewer"[^>]*>Viewer<\/option>/);
  assert.match(html, /<option[^>]*value="editor"[^>]*>Editor<\/option>/);
  assert.doesNotMatch(html, /<option[^>]*value="owner"/);
  assert.match(html, />Invite</);
  assert.match(html, /Alice Viewer/);
  assert.match(html, /aria-label="Role for Alice Viewer"/);
  assert.match(html, /aria-label="Remove Alice Viewer"/);
  assert.doesNotMatch(html, /Create Share Link|Copy Link|Revoke Link/);
});

test('2 & 3. Validates collaborator email and restricts role to VIEWER or EDITOR before calling backend', async () => {
  const { sharingService, validateCollaboratorInviteInput } = sharingServiceMod;

  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    return makeJsonResponse(201, {});
  };

  assert.equal(validateCollaboratorInviteInput({ email: '', role: 'viewer' }).valid, false);
  assert.equal(validateCollaboratorInviteInput({ email: 'bad-email', role: 'viewer' }).valid, false);
  assert.equal(validateCollaboratorInviteInput({ email: 'a@b', role: 'editor' }).valid, false);
  assert.equal(
    validateCollaboratorInviteInput({ email: `${'a'.repeat(250)}@example.com`, role: 'viewer' }).valid,
    false
  );
  assert.equal(
    validateCollaboratorInviteInput({ email: 'valid@example.com', role: 'owner' }).valid,
    false
  );

  await assert.rejects(
    sharingService.inviteProjectMember('30', { email: 'invalid-email', role: 'viewer' }),
    (err) => err.status === 422 && err.code === 'VALIDATION_ERROR'
  );
  await assert.rejects(
    sharingService.inviteProjectMember('30', { email: 'valid@example.com', role: 'owner' }),
    (err) => err.status === 422 && err.code === 'VALIDATION_ERROR'
  );
  assert.equal(fetchCalls, 0);

  const normalized = validateCollaboratorInviteInput({
    email: '  Dev.User@Example.COM  ',
    role: 'editor',
  });
  assert.deepEqual(normalized, {
    valid: true,
    email: 'dev.user@example.com',
    role: 'editor',
  });
});

test('4, 8 & 9. Successful invite (201), role update (PATCH 200), and remove (DELETE 204) work against API contract', async () => {
  const { sharingService, upsertCollaboratorInList } = sharingServiceMod;
  clientMod.setAccessTokenProvider(() => 'owner-jwt');

  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : null;
    requests.push({ method, url: String(url), body, auth: new Headers(init.headers).get('Authorization') });

    if (method === 'POST' && url === 'http://localhost:8000/projects/30/members') {
      return makeJsonResponse(201, {
        id: 14,
        project_id: 30,
        user_id: 55,
        role: body.role,
        user_email: body.email,
        user_name: 'Grace Hopper',
        invited_by: 1,
        created_at: '2026-12-25T04:10:00Z',
      });
    }
    if (method === 'PATCH' && url === 'http://localhost:8000/projects/30/members/55') {
      return makeJsonResponse(200, {
        id: 14,
        project_id: 30,
        user_id: 55,
        role: body.role,
        user_email: 'grace@example.com',
        user_name: 'Grace Hopper',
        invited_by: 1,
        created_at: '2026-12-25T04:10:00Z',
      });
    }
    if (method === 'DELETE' && url === 'http://localhost:8000/projects/30/members/55') {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${method} ${url}`);
  };

  // Invite VIEWER
  const created = await sharingService.inviteProjectMember('30', {
    email: '  Grace@Example.com ',
    role: 'viewer',
  });
  assert.equal(created.userEmail, 'grace@example.com');
  assert.equal(created.role, 'viewer');

  let list = upsertCollaboratorInList([], created);
  assert.equal(list.length, 1);
  assert.equal(list[0].role, 'viewer');

  // Change VIEWER -> EDITOR
  const promoted = await sharingService.updateProjectMemberRole('30', 55, 'editor');
  list = upsertCollaboratorInList(list, promoted);
  assert.equal(list.length, 1);
  assert.equal(list[0].role, 'editor');

  // Change EDITOR -> VIEWER
  const demoted = await sharingService.updateProjectMemberRole('30', 55, 'viewer');
  list = upsertCollaboratorInList(list, demoted);
  assert.equal(list[0].role, 'viewer');

  // Remove collaborator (204 No Content)
  await sharingService.removeProjectMember('30', 55);
  assert.equal(requests.length, 4);
  assert.deepEqual(requests[0].body, { email: 'grace@example.com', role: 'viewer' });
  assert.deepEqual(requests[1].body, { role: 'editor' });
  assert.deepEqual(requests[2].body, { role: 'viewer' });
  assert.equal(requests[3].method, 'DELETE');
  assert.equal(requests[0].auth, 'Bearer owner-jwt');
});

test('5, 6, 7 & 11. Handles 409 conflict, 401/403 auth/RBAC, 404 unmounted/not-found, 422, and network failures honestly', async () => {
  const { sharingService, classifySharingError } = sharingServiceMod;
  clientMod.setAccessTokenProvider(() => 'owner-jwt');

  // 409 Duplicate / Conflict
  globalThis.fetch = async () =>
    makeJsonResponse(409, { detail: 'Project owner already has full access.' });
  await assert.rejects(
    async () => {
      try {
        await sharingService.inviteProjectMember('30', { email: 'owner@example.com', role: 'viewer' });
      } catch (err) {
        const classified = classifySharingError(err, 'collaborator invitation');
        assert.equal(classified.kind, 'conflict');
        assert.equal(classified.statusCode, 409);
        assert.match(classified.message, /already has full access/);
        throw err;
      }
    },
    (err) => err.status === 409
  );

  // 404 Missing backend sharing router vs 404 Invited user not found
  globalThis.fetch = async () => makeJsonResponse(404, { detail: 'Not Found' });
  try {
    await sharingService.inviteProjectMember('30', { email: 'x@example.com', role: 'viewer' });
    assert.fail('Expected 404');
  } catch (err) {
    const classified = classifySharingError(err, 'collaborators');
    assert.equal(classified.kind, 'endpoint-unavailable');
    assert.equal(classified.statusCode, 404);
  }

  globalThis.fetch = async () => makeJsonResponse(404, { detail: 'Invited user not found.' });
  try {
    await sharingService.inviteProjectMember('30', { email: 'missing@example.com', role: 'viewer' });
    assert.fail('Expected 404');
  } catch (err) {
    const classified = classifySharingError(err, 'collaborators');
    assert.equal(classified.kind, 'not-found');
    assert.equal(classified.statusCode, 404);
    assert.equal(classified.message, 'Invited user not found.');
  }

  // 401 & 403 RBAC / Permission denied & 422
  globalThis.fetch = async () => makeJsonResponse(401, { detail: 'Session expired.' });
  try {
    await sharingService.updateProjectMemberRole('30', 55, 'editor');
    assert.fail('Expected 401');
  } catch (err) {
    const classified = classifySharingError(err, 'collaborator role update');
    assert.equal(classified.kind, 'unauthorized');
    assert.equal(classified.statusCode, 401);
  }

  globalThis.fetch = async () =>
    makeJsonResponse(403, {
      detail: 'Project sharing and RBAC require Developer 2 database migration approval.',
    });
  try {
    await sharingService.removeProjectMember('30', 55);
    assert.fail('Expected 403');
  } catch (err) {
    const classified = classifySharingError(err, 'collaborator removal');
    assert.equal(classified.kind, 'rbac-unavailable');
    assert.equal(classified.statusCode, 403);
  }

  globalThis.fetch = async () =>
    makeJsonResponse(422, { detail: [{ msg: 'Valid email address is required.' }] });
  try {
    await sharingService.inviteProjectMember('30', { email: 'user@example.com', role: 'viewer' });
    assert.fail('Expected 422');
  } catch (err) {
    const classified = classifySharingError(err, 'collaborator invitation');
    assert.equal(classified.kind, 'validation-error');
    assert.equal(classified.statusCode, 422);
    assert.match(classified.message, /Valid email address is required/);
  }

  // Network error -> no fake UI success
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  let networkClassified = null;
  try {
    await sharingService.inviteProjectMember('30', { email: 'user@example.com', role: 'editor' });
    assert.fail('Expected network error');
  } catch (err) {
    networkClassified = classifySharingError(err, 'collaborator invitation');
    assert.equal(networkClassified.kind, 'network-error');
    assert.equal(networkClassified.canRetry, true);
  }

  // Render failed collaborator feedback in UI: error shown, success absent, existing list preserved
  const existingOverview = buildAvailableOwnerOverview([
    {
      id: 1,
      projectId: 30,
      userId: 55,
      role: 'viewer',
      userEmail: 'grace@example.com',
      userName: 'Grace Hopper',
      invitedBy: 1,
      createdAt: '2026-12-25T04:00:00Z',
    },
  ]);

  const failureHtml = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Collab Workspace',
      isCloudProject: true,
      overview: existingOverview,
      isLoading: false,
      collaboratorFeedback: {
        type: 'error',
        message: networkClassified.message,
        error: networkClassified,
      },
      onRetry: () => {},
      onInviteMember: async () => false,
      onUpdateMemberRole: async () => false,
      onRemoveMember: async () => false,
    })
  );
  assert.match(failureHtml, /Unable to reach the server/);
  assert.match(failureHtml, /Grace Hopper/);
  assert.doesNotMatch(failureHtml, /Invited .* as /);
});

test('10. Non-owner and unavailable states hide and disable all owner-only collaborator actions', () => {
  const { canManageCollaborators } = sharingServiceMod;

  const nonOwnerOverview = {
    projectId: '30',
    projectName: 'Shared Repo',
    isCloudProject: true,
    availability: 'restricted',
    statusTitle: 'Shared Project Access',
    statusMessage: 'Collaborator roster loaded.',
    isOwner: false,
    resolvedOwnerId: 1,
    members: {
      status: 'ready',
      items: [
        {
          id: 2,
          projectId: 30,
          userId: 99,
          role: 'editor',
          userEmail: 'bob@example.com',
          userName: 'Bob Editor',
          invitedBy: 1,
          createdAt: '2026-12-25T04:00:00Z',
        },
      ],
      error: null,
    },
    shareLinks: {
      status: 'role-restricted',
      items: [],
      error: null,
      note: 'Share links can only be viewed or managed by the project owner.',
    },
    canRetry: false,
  };

  assert.equal(canManageCollaborators(nonOwnerOverview), false);
  assert.equal(
    canManageCollaborators({ ...nonOwnerOverview, isOwner: null, availability: 'restricted' }),
    false
  );
  assert.equal(
    canManageCollaborators({ ...buildAvailableOwnerOverview([]), availability: 'unavailable' }),
    false
  );

  // Even when owner callbacks are wired to ShareProjectContent, non-owner never renders invite/role/remove controls
  const nonOwnerHtml = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Shared Repo',
      isCloudProject: true,
      overview: nonOwnerOverview,
      isLoading: false,
      onRetry: () => {},
      onInviteMember: async () => true,
      onUpdateMemberRole: async () => true,
      onRemoveMember: async () => true,
    })
  );
  assert.match(nonOwnerHtml, /Bob Editor/);
  assert.match(nonOwnerHtml, /Access: editor/);
  assert.match(nonOwnerHtml, /Only the confirmed project owner can invite or modify collaborators/);
  assert.doesNotMatch(nonOwnerHtml, /aria-label="Invite collaborator"/);
  assert.doesNotMatch(nonOwnerHtml, /aria-label="Role for Bob Editor"/);
  assert.doesNotMatch(nonOwnerHtml, /aria-label="Remove Bob Editor"/);
});
