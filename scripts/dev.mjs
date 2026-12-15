import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const DEV_URL = 'http://127.0.0.1:5188';

function resolveLocalBin(name) {
  const binDir = path.join(rootDir, 'node_modules', '.bin');
  if (process.platform === 'win32') {
    const cmdPath = path.join(binDir, `${name}.cmd`);
    if (fs.existsSync(cmdPath)) return cmdPath;
  }
  return path.join(binDir, name);
}

function waitForUrl(url, timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - started >= timeoutMs) {
          reject(new Error(`Timed out waiting for Vite dev server at ${url}`));
          return;
        }
        setTimeout(check, 200);
      });
      req.setTimeout(1000, () => {
        req.destroy();
      });
    };
    check();
  });
}

function runCommand(cmd, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: rootDir,
      stdio: 'inherit',
      env,
      shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}`));
    });
  });
}

async function main() {
  const viteBin = resolveLocalBin('vite');
  const electronBin = resolveLocalBin('electron');

  let viteProc = null;
  let electronProc = null;
  let shuttingDown = false;

  const cleanup = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (electronProc && !electronProc.killed) {
      electronProc.kill();
    }
    if (viteProc && !viteProc.killed) {
      viteProc.kill();
    }
  };

  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(0);
  });
  process.on('exit', cleanup);

  try {
    await runCommand(process.execPath, [path.join(rootDir, 'scripts/build-electron.mjs')]);

    viteProc = spawn(viteBin, ['--host', '127.0.0.1', '--port', '5188', '--strictPort'], {
      cwd: rootDir,
      stdio: 'inherit',
      shell: process.platform === 'win32' && viteBin.endsWith('.cmd'),
    });

    await waitForUrl(`${DEV_URL}/pill.html`);

    electronProc = spawn(electronBin, ['.'], {
      cwd: rootDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        VITE_DEV_SERVER_URL: DEV_URL,
      },
      shell: process.platform === 'win32' && electronBin.endsWith('.cmd'),
    });

    electronProc.on('exit', (code) => {
      cleanup();
      process.exit(code ?? 0);
    });
  } catch (err) {
    cleanup();
    console.error('[dev] Error:', err);
    process.exit(1);
  }
}

main();
