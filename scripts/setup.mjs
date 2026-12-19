import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

function run(cmd) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { cwd: repoRoot, stdio: 'inherit' });
}

function checkNodeVersion() {
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (major < 22) {
    console.error(`[nexus-setup] Node.js 22+ is required (detected v${process.versions.node}).`);
    process.exit(1);
  }
  console.log(`[nexus-setup] Node.js v${process.versions.node} (${process.platform}/${process.arch}) OK`);
}

function ensureEsbuildNativeBinaries() {
  const esbuildInstall = path.join(repoRoot, 'node_modules', 'esbuild', 'install.js');
  if (fs.existsSync(esbuildInstall)) {
    try {
      execSync(`node "${esbuildInstall}"`, { cwd: repoRoot, stdio: 'ignore' });
    } catch {
      // Optional when esbuild postinstall already succeeded
    }
  }
}

function detectLocalSources() {
  const home = os.homedir();
  const agBrain = path.join(home, '.gemini', 'antigravity', 'brain');
  const codexDir = path.join(home, '.codex', 'sessions');
  console.log('\n[nexus-setup] Local telemetry sources detected:');
  console.log(`  - Antigravity transcripts : ${fs.existsSync(agBrain) ? `FOUND (${agBrain})` : 'Not detected (optional)'}`);
  console.log(`  - OpenAI Codex sessions   : ${fs.existsSync(codexDir) ? `FOUND (${codexDir})` : 'Not detected (optional)'}`);
  console.log(`  - Optional local config   : ${fs.existsSync(path.join(repoRoot, 'nexus.local.json')) ? 'FOUND (nexus.local.json)' : 'Not configured (use First-Run Wizard in UI)'}`);
}

function main() {
  console.log('====================================================');
  console.log('  NEXUS AI — Personal AI Command Center Setup');
  console.log('====================================================');

  checkNodeVersion();

  if (!fs.existsSync(path.join(repoRoot, 'node_modules'))) {
    run('npm install --no-audit --no-fund');
  } else {
    console.log('[nexus-setup] node_modules already present (skipping npm install).');
  }

  ensureEsbuildNativeBinaries();
  run('npm run build');

  if (process.platform !== 'win32') {
    for (const rel of ['start.sh', 'stop.sh', 'restart.sh', 'scripts/unix/nexus-ctl.sh']) {
      const full = path.join(repoRoot, rel);
      if (fs.existsSync(full)) {
        try {
          fs.chmodSync(full, 0o755);
        } catch {
          // Ignore chmod restrictions
        }
      }
    }
  }

  detectLocalSources();

  console.log('\n====================================================');
  console.log('  Setup complete! Launch NEXUS AI:');
  if (process.platform === 'win32') {
    console.log('    start.bat          (background windowless + browser)');
    console.log('    stop.bat           (graceful WAL checkpoint stop)');
  } else {
    console.log('    ./start.sh         (background daemon + browser)');
    console.log('    ./stop.sh          (graceful WAL checkpoint stop)');
  }
  console.log('    npm start          (foreground server on http://127.0.0.1:4700)');
  console.log('====================================================\n');
}

main();
