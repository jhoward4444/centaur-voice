import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const mainEntry = path.join(rootDir, 'dist', 'main', 'index.mjs');
const screenshotsDir = path.join(rootDir, 'artifacts', 'screenshots');

const REQUIRED_SCREENSHOTS = [
  'pill-hairline.png',
  'pill-hover.png',
  'pill-recording.png',
  'pill-no-sound.png',
  'pill-mic-lost.png',
  'pill-no-words.png',
  'pill-held.png',
  'settings-general.png',
  'settings-general-bottom.png',
  'settings-models.png',
  'settings-vocabulary.png',
  'settings-shortcuts.png',
  'settings-history.png',
];

function resolveElectronInvocation() {
  const winExe = path.join(rootDir, 'node_modules', 'electron', 'dist', 'electron.exe');
  if (process.platform === 'win32' && fs.existsSync(winExe)) {
    return { cmd: winExe, shell: false };
  }

  const binDir = path.join(rootDir, 'node_modules', '.bin');
  if (process.platform === 'win32') {
    const cmdPath = path.join(binDir, 'electron.cmd');
    if (fs.existsSync(cmdPath)) {
      return { cmd: cmdPath, shell: true };
    }
    return { cmd: 'npx.cmd', prefixArgs: ['electron'], shell: true };
  }

  const posixBin = path.join(binDir, 'electron');
  if (fs.existsSync(posixBin)) {
    return { cmd: posixBin, shell: false };
  }
  return { cmd: 'npx', prefixArgs: ['electron'], shell: false };
}

function runElectronCapture(outDir) {
  const invocation = resolveElectronInvocation();
  const args = [
    ...(invocation.prefixArgs ?? []),
    // The folder, not the entry file, so Electron reads the app's own version from package.json.
    rootDir,
    `--capture-screenshots=${outDir}`,
  ];

  return new Promise((resolve, reject) => {
    const child = spawn(invocation.cmd, args, {
      cwd: rootDir,
      stdio: 'inherit',
      shell: invocation.shell,
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Electron exited with code=${code ?? 'null'} signal=${signal ?? 'null'}`));
    });
  });
}

async function main() {
  if (!fs.existsSync(mainEntry)) {
    console.error(`[verify-visuals] Missing ${path.relative(rootDir, mainEntry)}. Run "npm run build" first.`);
    process.exit(1);
  }

  fs.mkdirSync(screenshotsDir, { recursive: true });
  for (const name of REQUIRED_SCREENSHOTS) {
    const target = path.join(screenshotsDir, name);
    if (fs.existsSync(target)) {
      fs.rmSync(target, { force: true });
    }
  }

  console.log(`[verify-visuals] Capturing screenshots into ${path.relative(rootDir, screenshotsDir)}...`);
  await runElectronCapture(screenshotsDir);

  const missingOrEmpty = [];
  for (const name of REQUIRED_SCREENSHOTS) {
    const target = path.join(screenshotsDir, name);
    if (!fs.existsSync(target)) {
      missingOrEmpty.push(`${name} (missing)`);
      continue;
    }
    const stat = fs.statSync(target);
    if (!stat.isFile() || stat.size === 0) {
      missingOrEmpty.push(`${name} (empty)`);
      continue;
    }
    console.log(`[verify-visuals] OK ${name} (${stat.size} bytes)`);
  }

  if (missingOrEmpty.length > 0) {
    console.error(`[verify-visuals] Verification failed: ${missingOrEmpty.join(', ')}`);
    process.exit(1);
  }

  console.log(`[verify-visuals] All ${REQUIRED_SCREENSHOTS.length} screenshots verified successfully.`);
}

main().catch((err) => {
  console.error('[verify-visuals] Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
