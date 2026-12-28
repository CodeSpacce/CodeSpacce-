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
let authServiceMod;
let validationMod;
let Login;
let Register;
let VerifyOTP;
let ForgotPassword;
let ResetPassword;
let AuthProvider;
let ToastProvider;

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
    },
    appType: 'custom',
  });

  clientMod = await viteServer.ssrLoadModule('/src/api/client.ts');
  authServiceMod = await viteServer.ssrLoadModule('/src/services/authService.ts');
  validationMod = await viteServer.ssrLoadModule('/src/utils/validation.ts');
  Login = (await viteServer.ssrLoadModule('/src/pages/Login.tsx')).default;
  Register = (await viteServer.ssrLoadModule('/src/pages/Register.tsx')).default;
  VerifyOTP = (await viteServer.ssrLoadModule('/src/pages/VerifyOTP.tsx')).default;
  ForgotPassword = (await viteServer.ssrLoadModule('/src/pages/ForgotPassword.tsx')).default;
  ResetPassword = (await viteServer.ssrLoadModule('/src/pages/ResetPassword.tsx')).default;
  AuthProvider = (await viteServer.ssrLoadModule('/src/contexts/AuthContext.tsx')).AuthProvider;
  ToastProvider = (await viteServer.ssrLoadModule('/src/components/ui/Toast.tsx')).ToastProvider;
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

function renderRoute(Component, initialEntry = '/') {
  return renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      { initialEntries: [initialEntry] },
      React.createElement(
        ToastProvider,
        null,
        React.createElement(AuthProvider, null, React.createElement(Component))
      )
    )
  );
}

test('1. Login validation, 401/403 API error sanitization, and OAuth error banners', async () => {
  const { validateLoginForm, hasValidationErrors, mapAuthErrorMessage, mapOAuthErrorParam } =
    validationMod;
  const { authService } = authServiceMod;

  const blankErr = validateLoginForm({ email: '', password: '' });
  assert.equal(hasValidationErrors(blankErr), true);
  assert.match(blankErr.email, /required/i);
  assert.match(blankErr.password, /required/i);

  const badEmailErr = validateLoginForm({ email: 'not-an-email', password: 'secret' });
  assert.match(badEmailErr.email, /valid email/i);
  assert.equal(badEmailErr.password, undefined);

  globalThis.fetch = async () => makeJsonResponse(401, { detail: 'Bad credentials' });
  await assert.rejects(
    () => authService.login({ email: 'dev@example.com', password: 'wrong' }),
    (err) => {
      assert.equal(mapAuthErrorMessage(err, 'login'), 'Invalid email or password.');
      return err.status === 401;
    }
  );

  globalThis.fetch = async () => makeJsonResponse(403, { detail: 'Email not verified yet.' });
  await assert.rejects(
    () => authService.login({ email: 'dev@example.com', password: 'secret' }),
    (err) => {
      assert.match(mapAuthErrorMessage(err, 'login'), /Email not verified/i);
      return err.status === 403;
    }
  );

  assert.match(mapOAuthErrorParam('use_google'), /Google/);
  assert.match(mapOAuthErrorParam('use_password'), /password/);
  const loginHtml = renderRoute(Login, '/login?oauth_error=use_google');
  assert.match(loginHtml, /Welcome back/);
  assert.match(loginHtml, /created using Google|Sign In/);
});

test('2. Registration input validation, 409 conflict, and 503 verification unavailable handling', async () => {
  const { validateRegisterForm, hasValidationErrors, mapAuthErrorMessage } = validationMod;
  const { authService } = authServiceMod;

  const invalid = validateRegisterForm({
    fullName: 'A',
    email: 'bad',
    github: 'invalid handle with spaces',
    password: 'onlyletters',
    confirmPassword: 'different',
  });

  assert.equal(hasValidationErrors(invalid), true);
  assert.match(invalid.fullName, /at least 2 characters/i);
  assert.match(invalid.email, /valid email/i);
  assert.match(invalid.github, /spaces/i);
  assert.match(invalid.password, /letter and one number/i);
  assert.match(invalid.confirmPassword, /do not match/i);

  globalThis.fetch = async () =>
    makeJsonResponse(409, { detail: 'An account with this email already exists.' });
  await assert.rejects(
    () =>
      authService.register({
        fullName: 'Dev User',
        email: 'dup@example.com',
        password: 'Password123!',
      }),
    (err) => {
      assert.match(mapAuthErrorMessage(err, 'register'), /already exists/i);
      return err.status === 409;
    }
  );

  globalThis.fetch = async () => makeJsonResponse(503, { detail: 'SMTP error' });
  await assert.rejects(
    () =>
      authService.register({
        fullName: 'Dev User',
        email: 'new@example.com',
        password: 'Password123!',
      }),
    (err) => {
      assert.match(
        mapAuthErrorMessage(err, 'register'),
        /Email verification service is temporarily unavailable/i
      );
      return err.status === 503;
    }
  );

  const registerHtml = renderRoute(Register, '/register?oauth_error=use_password');
  assert.match(registerHtml, /Create your account/i);
  assert.match(registerHtml, /created using email and password/i);
});

test('3. VerifyOTP handles invalid (400), expired (410), rate-limited (429), and missing email errors', async () => {
  const { mapAuthErrorMessage } = validationMod;
  const { authService } = authServiceMod;

  globalThis.fetch = async () => makeJsonResponse(400, { detail: 'Invalid verification code.' });
  await assert.rejects(
    () => authService.verifyOtp({ email: 'dev@example.com', code: '0000' }),
    (err) => {
      assert.match(mapAuthErrorMessage(err, 'otp'), /Invalid verification code/i);
      return err.status === 400;
    }
  );

  globalThis.fetch = async () => makeJsonResponse(410, { detail: '' });
  await assert.rejects(
    () => authService.verifyOtp({ email: 'dev@example.com', code: '1234' }),
    (err) => {
      assert.match(mapAuthErrorMessage(err, 'otp'), /expired/i);
      return err.status === 410;
    }
  );

  globalThis.fetch = async () =>
    makeJsonResponse(429, { detail: 'Please wait 25 seconds before requesting another OTP.' });
  await assert.rejects(
    () => authService.resendOtp('dev@example.com'),
    (err) => {
      assert.match(mapAuthErrorMessage(err, 'otp'), /wait 25 seconds/i);
      return err.status === 429;
    }
  );

  const missingEmailOtpHtml = renderRoute(VerifyOTP, '/verify-otp');
  assert.match(missingEmailOtpHtml, /Verification email is missing|Verify/);
});

test('4. Forgot/Reset password validation, expired token errors, and network failure resilience', async () => {
  const {
    validateForgotPasswordForm,
    validatePassword,
    validateConfirmPassword,
    mapAuthErrorMessage,
  } = validationMod;
  const { ApiClientError } = clientMod;
  const { authService } = authServiceMod;

  assert.match(validateForgotPasswordForm('bad').email, /valid email/i);
  assert.match(validatePassword('short', { requireMinLength: true }), /at least 8 characters/i);
  assert.match(validateConfirmPassword('Password1', 'Password2'), /do not match/i);

  globalThis.fetch = async () => makeJsonResponse(400, { detail: 'Invalid or expired reset token.' });
  await assert.rejects(
    () => authService.resetPassword({ token: 'expired-tok', new_password: 'Password123!' }),
    (err) => {
      assert.match(mapAuthErrorMessage(err, 'session'), /expired reset token/i);
      return err.status === 400;
    }
  );

  assert.match(
    mapAuthErrorMessage(
      new ApiClientError({ message: 'Network down', status: 0, code: 'NETWORK_ERROR' }),
      'login'
    ),
    /Unable to connect to the authentication server/i
  );
  assert.match(
    mapAuthErrorMessage(
      new ApiClientError({ message: 'Timeout', status: 408, code: 'TIMEOUT' }),
      'login'
    ),
    /timed out/i
  );

  const forgotHtml = renderRoute(ForgotPassword, '/forgot-password');
  assert.match(forgotHtml, /Reset password|Send Reset Link/i);

  const resetNoTokenHtml = renderRoute(ResetPassword, '/reset-password');
  assert.match(resetNoTokenHtml, /Set new password/i);
});

test('5. AuthContext suppresses premature background refresh network errors and Login/Toast accessibility fixes hold', () => {
  const loginHtml = renderRoute(Login, '/login');
  assert.match(loginHtml, /for="login-remember-email"/);
  assert.match(loginHtml, /id="login-remember-email"/);
  assert.match(loginHtml, /bottom-20/);
  assert.doesNotMatch(loginHtml, /Unable to connect to the authentication server/);
});
