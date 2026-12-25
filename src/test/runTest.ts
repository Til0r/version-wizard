import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import { runTests } from '@vscode/test-electron';

/** A throwaway project with a local bare remote for VS Code to open. */
function createFixture(root: string): string {
  const remote = path.join(root, 'remote.git');
  const cwd = path.join(root, 'work');
  const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir });

  git(root, 'init', '--bare', '-b', 'main', remote);
  git(root, 'clone', remote, cwd);
  git(cwd, 'config', 'user.name', 'Tester');
  git(cwd, 'config', 'user.email', 'tester@example.com');
  git(cwd, 'checkout', '-b', 'main');
  writeFileSync(
    path.join(cwd, 'package.json'),
    JSON.stringify({ name: 'demo', version: '1.2.3', scripts: { build: 'node -v' } }) + '\n',
  );
  execFileSync('npm', ['install', '--package-lock-only', '--no-audit'], { cwd, shell: true });
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-m', 'chore: initial');
  git(cwd, 'push', '-u', 'origin', 'main');

  return cwd;
}

async function main() {
  const root = mkdtempSync(path.join(tmpdir(), 'vw-host-'));

  const run = (target: string) =>
    runTests({
      // CI also runs the oldest supported version.
      version: process.env.VSCODE_VERSION,
      extensionDevelopmentPath: path.resolve(__dirname, '../../'),
      extensionTestsPath: path.resolve(__dirname, './suite/index'),
      launchArgs: [target, '--disable-extensions', '--disable-workspace-trust'],
    });

  try {
    const project = createFixture(root);
    await run(project);

    // The same project next to a second one, as a multi-root workspace.
    const api = path.join(root, 'api');
    mkdirSync(api);
    writeFileSync(path.join(api, 'package.json'), '{ "name": "api", "version": "0.1.0" }\n');
    writeFileSync(path.join(api, 'yarn.lock'), '');

    const workspaceFile = path.join(root, 'demo.code-workspace');
    writeFileSync(workspaceFile, JSON.stringify({ folders: [{ path: project }, { path: api }] }));
    await run(workspaceFile);
  } catch (err) {
    console.error('Failed to run tests', err);
    process.exitCode = 1;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

main();
