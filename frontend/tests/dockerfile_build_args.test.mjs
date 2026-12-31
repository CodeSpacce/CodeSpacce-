import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..');

test('frontend/Dockerfile declares and exposes VITE_API_BASE_URL before npm run build', () => {
  const dockerfile = fs.readFileSync(path.join(FRONTEND_DIR, 'Dockerfile'), 'utf8');
  const buildIdx = dockerfile.indexOf('RUN npm run build');
  assert.notEqual(buildIdx, -1, 'frontend/Dockerfile must contain RUN npm run build');

  const beforeBuild = dockerfile.slice(0, buildIdx);
  assert.match(
    beforeBuild,
    /^\s*ARG\s+VITE_API_BASE_URL\b/m,
    'frontend/Dockerfile must declare ARG VITE_API_BASE_URL before npm run build'
  );
  assert.match(
    beforeBuild,
    /^\s*ENV\s+VITE_API_BASE_URL\b/m,
    'frontend/Dockerfile must expose ENV VITE_API_BASE_URL before npm run build'
  );

  for (const composeFile of [
    'deploy/docker-compose.prod.yml',
    'deploy/docker-compose.control-plane.yml',
  ]) {
    const composeContent = fs.readFileSync(path.join(REPO_ROOT, composeFile), 'utf8');
    assert.match(
      composeContent,
      /VITE_API_BASE_URL:/,
      `${composeFile} passes VITE_API_BASE_URL build arg`
    );
  }
});
