import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = join(ROOT, 'dist');
const SHIP_ENTRIES = [
  'plugin.json',
  'package.json',
  'LICENSE',
  'README.md',
  'README_ZH.md',
  'install.sh',
  'uninstall.sh',
  'install.ps1',
  'uninstall.ps1',
  'assets',
  'lib',
  'sidecars',
  'styles'
];

function stripNoiseFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.name === '.DS_Store' || entry.name.endsWith('.tmp')) {
      rmSync(full, { force: true });
    } else if (entry.isDirectory()) {
      stripNoiseFiles(full);
    }
  }
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function main() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const baseName = `agy-session-spotlight-v${pkg.version}`;
  const stageDir = join(DIST_DIR, baseName);

  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });

  for (const rel of SHIP_ENTRIES) {
    const src = join(ROOT, rel);
    if (!existsSync(src)) {
      throw new Error(`Required release file missing: ${rel}`);
    }
    cpSync(src, join(stageDir, rel), { recursive: true });
  }
  stripNoiseFiles(stageDir);

  const tarPath = join(DIST_DIR, `${baseName}.tar.gz`);
  const zipPath = join(DIST_DIR, `${baseName}.zip`);

  execFileSync('tar', ['-czf', tarPath, '-C', DIST_DIR, baseName], { stdio: 'inherit' });
  if (process.platform === 'win32') {
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${stageDir}' -DestinationPath '${zipPath}' -Force`
    ], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-rq', zipPath, baseName], { cwd: DIST_DIR, stdio: 'inherit' });
  }

  const checksums = [
    `${sha256File(tarPath)}  ${baseName}.tar.gz`,
    `${sha256File(zipPath)}  ${baseName}.zip`
  ].join('\n') + '\n';
  writeFileSync(join(DIST_DIR, 'SHA256SUMS.txt'), checksums, 'utf8');

  rmSync(stageDir, { recursive: true, force: true });
  console.log(`Packaged release artifacts in ${DIST_DIR}:`);
  console.log(checksums.trim());
}

main();
