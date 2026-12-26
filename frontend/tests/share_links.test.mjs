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
let permissionsMod;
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
  permissionsMod = await viteServer.ssrLoadModule('/src/utils/projectPermissions.ts');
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

function buildOwnerOverview(shareLinks, shareLinkStatus = 'ready', shareLinkError = null) {
  return {
    projectId: '42',
    projectName: 'Collab Workspace',
    isCloudProject: true,
    availability: 'available',
    statusTitle: 'Sharing Ready',
    statusMessage: 'Connected to backend project sharing endpoints.',
    isOwner: true,
    resolvedOwnerId: 1,
    members: { status: 'ready', items: [], error: null },
    shareLinks: { status: shareLinkStatus, items: shareLinks, error: shareLinkError },
    canRetry: Boolean(shareLinkError?.canRetry),
  };
}

const ACTIVE_LINK = {
  id: 11,
  projectId: 42,
  permission: 'viewer',
  expiresAt: '2099-01-01T00:00:00Z',
  revokedAt: null,
  singleUse: true,
  redeemedAt: null,
  createdBy: 1,
  createdAt: '2026-12-20T10:00:00Z',
};

const REVOKED_LINK = {
  id: 12,
  projectId: 42,
  permission: 'editor',
  expiresAt: null,
  revokedAt: '2026-12-21T10:00:00Z',
  singleUse: false,
  redeemedAt: null,
  createdBy: 1,
  createdAt: '2026-12-19T10:00:00Z',
};

test('1, 6 & 16. OWNER sees share links, create form, revoke action only on active links, plus H2 invite & H3 badge', () => {
  const ownerPerms = permissionsMod.deriveProjectPermissions({
    projectId: '42',
    projectSource: 'backend',
    resolutionStatus: 'resolved',
    role: 'owner',
  });
  const markup = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Collab Workspace',
      isCloudProject: true,
      overview: buildOwnerOverview([ACTIVE_LINK, REVOKED_LINK]),
      permissions: ownerPerms,
      isLoading: false,
      onRetry: () => {},
      onInviteMember: async () => true,
      onUpdateMemberRole: async () => true,
      onRemoveMember: async () => true,
      onCreateShareLink: async () => null,
      onRevokeShareLink: async () => true,
    })
  );

  assert.match(markup, /Generate share link/);
  assert.match(markup, /Generate Link/);
  assert.match(markup, /Share link #11 \(viewer\)/);
  assert.match(markup, /Single-use/);
  assert.match(markup, /aria-label="Revoke share link #11"/);
  assert.doesNotMatch(markup, /aria-label="Revoke share link #12"/);
  assert.match(markup, /Role: OWNER/);
  assert.match(markup, />Invite</);
  assert.doesNotMatch(markup, /D1-H5.*not enabled/i);
});

test('2 & 3. OWNER creates link via POST /projects/{id}/share-links, validates returned URL, and never fabricates fake URL for token-only response', async () => {
  clientMod.setAccessTokenProvider(() => 'owner-token');
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(init.body) : null });
    return makeJsonResponse(201, {
      id: 15,
      project_id: 42,
      permission: 'editor',
      expires_at: '2026-12-29T10:00:00Z',
      revoked_at: null,
      single_use: true,
      redeemed_at: null,
      created_by: 1,
      created_at: '2026-12-26T10:00:00Z',
      share_token: 'tok_secret_example_1234567890',
    });
  };

  const created = await sharingServiceMod.sharingService.createProjectShareLink('42', {
    permission: 'editor',
    expiresInHours: 72,
    singleUse: true,
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/projects\/42\/share-links$/);
  assert.equal(calls[0].method, 'POST');
  assert.deepEqual(calls[0].body, {
    permission: 'editor',
    expires_in_hours: 72,
    single_use: true,
  });
  assert.equal(created.shareUrl, null);
  assert.equal(created.shareToken, 'tok_secret_example_1234567890');

  const tokenMarkup = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Collab Workspace',
      isCloudProject: true,
      overview: buildOwnerOverview([created.link]),
      isLoading: false,
      createdShareLink: created,
      onRetry: () => {},
      onCreateShareLink: async () => null,
      onRevokeShareLink: async () => true,
    })
  );
  assert.match(tokenMarkup, /One-time share token generated/);
  assert.match(tokenMarkup, /Copy Token/);
  assert.doesNotMatch(tokenMarkup, /http:\/\/localhost:5173\/share/);

  // Validate safe URLs vs unsafe protocols
  assert.equal(
    sharingServiceMod.validateSafeShareUrl('https://codespacce.app/share/abc'),
    'https://codespacce.app/share/abc'
  );
  assert.equal(sharingServiceMod.validateSafeShareUrl('/redeem?t=abc'), '/redeem?t=abc');
  assert.equal(sharingServiceMod.validateSafeShareUrl('javascript:alert(1)'), null);
  assert.equal(sharingServiceMod.validateSafeShareUrl('data:text/html,hi'), null);
  assert.equal(sharingServiceMod.validateSafeShareUrl('//evil.example/path'), null);
});

test('4. Clipboard copy succeeds with actual value and handles unavailable or rejected clipboard gracefully', async () => {
  const originalNavigator = globalThis.navigator;
  try {
    let copied = '';
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: async (text) => {
            copied = text;
          },
        },
      },
    });
    const ok = await sharingServiceMod.copyShareValue('https://codespacce.app/share/ok', 'share link');
    assert.deepEqual(ok, { ok: true });
    assert.equal(copied, 'https://codespacce.app/share/ok');

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: async () => {
            throw new Error('Permission denied');
          },
        },
      },
    });
    const denied = await sharingServiceMod.copyShareValue('https://codespacce.app/share/ok', 'share link');
    assert.equal(denied.ok, false);
    assert.match(denied.error ?? '', /Unable to copy share link/i);

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {},
    });
    const missing = await sharingServiceMod.copyShareValue('secret_token', 'share token');
    assert.equal(missing.ok, false);
    assert.match(missing.error ?? '', /unavailable/i);
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNavigator,
    });
  }
});

test('5. OWNER revokes an active link via DELETE /projects/{id}/share-links/{link_id} and updates list', async () => {
  clientMod.setAccessTokenProvider(() => 'owner-token');
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /\/projects\/42\/share-links\/11$/);
    assert.equal(init?.method, 'DELETE');
    return makeJsonResponse(200, {
      id: 11,
      project_id: 42,
      permission: 'viewer',
      expires_at: '2099-01-01T00:00:00Z',
      revoked_at: '2026-12-26T10:05:00Z',
      single_use: true,
      redeemed_at: null,
      created_by: 1,
      created_at: '2026-12-20T10:00:00Z',
    });
  };

  const revoked = await sharingServiceMod.sharingService.revokeProjectShareLink('42', 11);
  assert.equal(revoked.id, 11);
  assert.ok(revoked.revokedAt);

  const updatedList = sharingServiceMod.upsertShareLinkInList([ACTIVE_LINK, REVOKED_LINK], revoked);
  assert.equal(updatedList.length, 2);
  assert.ok(updatedList.find((l) => l.id === 11)?.revokedAt);
});

test('7, 8 & 9. EDITOR, VIEWER, and unknown roles cannot create or revoke share links', () => {
  for (const role of ['editor', 'viewer', null]) {
    const perms = permissionsMod.deriveProjectPermissions({
      projectId: '42',
      projectSource: 'backend',
      resolutionStatus: role ? 'resolved' : 'unavailable',
      role,
    });
    const overview = {
      ...buildOwnerOverview([ACTIVE_LINK]),
      isOwner: false,
      availability: 'restricted',
      shareLinks: {
        status: 'role-restricted',
        items: [],
        error: null,
        note: 'Share links can only be viewed or managed by the project owner.',
      },
    };
    assert.equal(sharingServiceMod.canManageShareLinks(overview, perms), false);
    assert.equal(sharingServiceMod.canManageShareLinks(buildOwnerOverview([ACTIVE_LINK]), perms), false);

    const markup = renderToStaticMarkup(
      React.createElement(ShareProjectContent, {
        projectName: 'Collab Workspace',
        isCloudProject: true,
        overview,
        permissions: perms,
        isLoading: false,
        onRetry: () => {},
        onCreateShareLink: async () => null,
        onRevokeShareLink: async () => true,
      })
    );
    assert.doesNotMatch(markup, /Generate Link/);
    assert.doesNotMatch(markup, /aria-label="Revoke share link/);
  }
});

test('10. Local scratchpad makes zero cloud API calls and shows local-only message', async () => {
  let called = 0;
  globalThis.fetch = async () => {
    called += 1;
    return makeJsonResponse(200, []);
  };
  const overview = await sharingServiceMod.sharingService.loadProjectSharingOverview({
    projectId: undefined,
    projectName: 'Scratchpad',
  });
  assert.equal(called, 0);
  assert.equal(overview.availability, 'local-only');
  assert.equal(sharingServiceMod.canManageShareLinks(overview), false);

  const markup = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Scratchpad',
      isCloudProject: false,
      overview,
      isLoading: false,
      onRetry: () => {},
      onCreateShareLink: async () => null,
      onRevokeShareLink: async () => true,
    })
  );
  assert.match(markup, /unavailable for local scratchpad projects/i);
  assert.doesNotMatch(markup, /Generate Link/);
});

test('11, 12, 13, 14 & 15. Empty state only on 200 [], 404/501 unavailable, 401/403/network errors, validation & token redaction', async () => {
  // Empty state on successful ready + []
  const emptyMarkup = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Collab Workspace',
      isCloudProject: true,
      overview: buildOwnerOverview([], 'ready', null),
      isLoading: false,
      onRetry: () => {},
    })
  );
  assert.match(emptyMarkup, /No share links have been created for this project yet\./);

  // 404 unavailable (not empty!)
  const unavailErr = {
    kind: 'endpoint-unavailable',
    statusCode: 404,
    message: 'Backend sharing endpoint for share links returned 404.',
    canRetry: false,
  };
  const unavailMarkup = renderToStaticMarkup(
    React.createElement(ShareProjectContent, {
      projectName: 'Collab Workspace',
      isCloudProject: true,
      overview: buildOwnerOverview([], 'endpoint-unavailable', unavailErr),
      isLoading: false,
      onRetry: () => {},
    })
  );
  assert.match(unavailMarkup, /returned 404/);
  assert.doesNotMatch(unavailMarkup, /No share links have been created/);

  // 401 / 403 / 500 / network error classification
  clientMod.setAccessTokenProvider(() => 'owner-token');
  for (const [status, expectedKind] of [
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [501, 'endpoint-unavailable'],
    [500, 'error'],
  ]) {
    globalThis.fetch = async () => makeJsonResponse(status, { detail: `HTTP ${status}` });
    await assert.rejects(
      () =>
        sharingServiceMod.sharingService.createProjectShareLink('42', {
          permission: 'viewer',
          expiresInHours: 24,
        }),
      (err) => sharingServiceMod.classifySharingError(err, 'share link').kind === expectedKind
    );
  }

  // Network error is retryable
  globalThis.fetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(
    () =>
      sharingServiceMod.sharingService.revokeProjectShareLink('42', 11),
    (err) => {
      const classified = sharingServiceMod.classifySharingError(err, 'share link revocation');
      return classified.kind === 'network-error' && classified.canRetry === true;
    }
  );

  // Client validation blocks invalid expiry / permission / linkId without calling fetch
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return makeJsonResponse(200, {});
  };
  assert.equal(sharingServiceMod.validateShareLinkInput({ permission: 'owner' }).valid, false);
  assert.equal(
    sharingServiceMod.validateShareLinkInput({ permission: 'viewer', expiresInHours: 0 }).valid,
    false
  );
  assert.equal(
    sharingServiceMod.validateShareLinkInput({ permission: 'viewer', expiresInHours: 721 }).valid,
    false
  );
  assert.equal(
    sharingServiceMod.validateShareLinkInput({ permission: 'viewer', expiresInHours: 12.5 }).valid,
    false
  );
  await assert.rejects(() => sharingServiceMod.sharingService.revokeProjectShareLink('42', 0));
  assert.equal(fetchCount, 0);

  // Secret token redaction in error messages
  assert.equal(
    sharingServiceMod.sanitizeShareLinkErrorMessage(
      'Failed for token tok_super_secret_999',
      'tok_super_secret_999'
    ),
    'Failed for token [redacted]'
  );
});
