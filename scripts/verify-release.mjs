import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const JS_FILES = [
  'lib/format.mjs',
  'lib/settings.mjs',
  'lib/http-client.mjs',
  'lib/telemetry.mjs',
  'lib/session-tracker.mjs',
  'lib/panel-ui.mjs',
  'lib/native-sidebar-enhancer.js',
  'lib/native-bridge.mjs',
  'sidecars/spotlight/main.mjs',
  'scripts/dev-preview.mjs',
  'scripts/verify-release.mjs',
  'scripts/package-release.mjs'
];

const ALLOWED_PLUGIN_FIELDS = new Set([
  '$schema',
  'name',
  'description',
  'logo',
  'suggestedPrompts',
  'displayName',
  'version',
  'author',
  'homepage',
  'repository',
  'disabled'
]);

function readJson(relPath) {
  return JSON.parse(readFileSync(join(ROOT, relPath), 'utf8'));
}

function main() {
  const pkg = readJson('package.json');
  const plugin = readJson('plugin.json');
  const sidecar = readJson('sidecars/spotlight/sidecar.json');

  // 1. Version sync check across manifests and runtime fallbacks
  const sidecarVersion = sidecar?.env?.AGY_SESSION_SPOTLIGHT_VERSION;
  if (!pkg.version || pkg.version !== plugin.version || pkg.version !== sidecarVersion) {
    throw new Error(
      `Version mismatch: package.json=${pkg.version}, plugin.json=${plugin.version}, sidecar.json=${sidecarVersion}`
    );
  }

  const tagArgIdx = process.argv.indexOf('--tag');
  if (tagArgIdx >= 0 && process.argv[tagArgIdx + 1]) {
    const tag = process.argv[tagArgIdx + 1].replace(/^refs\/tags\//, '');
    const expectedTag = `v${pkg.version}`;
    if (tag !== expectedTag) {
      throw new Error(`Tag mismatch: tag=${tag}, expected=${expectedTag}`);
    }
  }

  // 2. Validate plugin.json top-level schema
  for (const key of Object.keys(plugin)) {
    if (!ALLOWED_PLUGIN_FIELDS.has(key)) {
      throw new Error(`Unexpected top-level field in plugin.json: ${key}`);
    }
  }
  if (plugin.logo && !existsSync(join(ROOT, plugin.logo))) {
    throw new Error(`Missing plugin logo file: ${plugin.logo}`);
  }

  // 3. Syntax check all JS/MJS sources
  for (const rel of JS_FILES) {
    execFileSync(process.execPath, ['--check', join(ROOT, rel)], { stdio: 'pipe' });
  }

  // 4. Shell syntax check on Unix scripts (if bash is available)
  if (process.platform !== 'win32') {
    for (const sh of ['install.sh', 'uninstall.sh']) {
      execFileSync('bash', ['-n', join(ROOT, sh)], { stdio: 'pipe' });
    }
  }

  console.log(`Release verification passed for ${plugin.name} v${pkg.version} (${JS_FILES.length} JS/MJS files checked).`);
}

main();
