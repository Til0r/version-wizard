import * as assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  bumpArgs,
  detectPackageManager,
  findBuildScripts,
  isYarnBerry,
  PackageManager,
} from '../core/vw-package-manager';
import { releaseNotes, suggestBump } from '../core/vw-assistant';
import { countChanges, readHistory } from '../core/vw-git';
import { release, StepError, StepRunner } from '../core/vw-release';
import { BUMP_TYPES, isValidPreid, nextVersion } from '../core/vw-version';

// On Windows npm, pnpm and yarn are .cmd files, which only start through a shell.
const shell = (command: string) => process.platform === 'win32' && command !== 'git';

const runner: StepRunner = async (step, cwd) => {
  const result = spawnSync(step.command, step.args, {
    cwd,
    encoding: 'utf8',
    shell: shell(step.command),
  });
  if (result.status !== 0 && process.env.VW_DEBUG) console.log(result.stdout, result.stderr);

  return result.status ?? undefined;
};

const temporary: string[] = [];
const sh = (cwd: string, command: string, ...args: string[]) =>
  execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    shell: shell(command),
  }).trim();
const versionOf = (cwd: string) =>
  JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')).version;

/** A committed and pushed project whose "origin" is a local bare repository. */
function project(manager: PackageManager, version = '1.2.3') {
  const root = mkdtempSync(path.join(tmpdir(), 'vw-'));
  temporary.push(root);
  const remote = path.join(root, 'remote.git');
  const cwd = path.join(root, 'work');

  sh(root, 'git', 'init', '--bare', '-b', 'main', remote);
  sh(root, 'git', 'clone', remote, cwd);
  sh(cwd, 'git', 'config', 'user.name', 'Tester');
  sh(cwd, 'git', 'config', 'user.email', 'tester@example.com');
  sh(cwd, 'git', 'config', 'core.autocrlf', 'false');
  sh(cwd, 'git', 'checkout', '-b', 'main');

  const packageJson = {
    name: 'demo',
    version,
    scripts: {
      build: "node -e \"require('fs').writeFileSync('built.txt','ok')\"",
      'build:fail': 'node -e "process.exit(1)"',
    },
  };
  writeFileSync(path.join(cwd, 'package.json'), JSON.stringify(packageJson, null, 2) + '\n');
  writeFileSync(path.join(cwd, '.gitignore'), 'node_modules\n.yarn\n.pnp.*\n');

  if (manager === 'npm') sh(cwd, 'npm', 'install', '--package-lock-only', '--no-audit');
  else {
    writeFileSync(
      path.join(cwd, manager === 'yarn' ? 'yarn.lock' : 'pnpm-lock.yaml'),
      manager === 'yarn' ? '' : "lockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n",
    );
    sh(cwd, manager, 'install');
  }

  sh(cwd, 'git', 'add', '.');
  sh(cwd, 'git', 'commit', '-m', 'chore: initial "quoted" $HOME commit');
  sh(cwd, 'git', 'push', '-u', 'origin', 'main');

  return { cwd, remote };
}

/** Makes the remote refuse pushes to refs matching the shell pattern. */
function rejectPushes(remote: string, pattern: string) {
  const hook = path.join(remote, 'hooks', 'pre-receive');

  writeFileSync(
    hook,
    `#!/bin/sh\nwhile read old new ref; do case "$ref" in ${pattern}) exit 1;; esac; done\n`,
  );
  chmodSync(hook, 0o755);
}

afterEach(() => {
  temporary.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }));
});

describe('versions', () => {
  it('previews every bump type', () => {
    assert.deepEqual(
      BUMP_TYPES.map((type) => nextVersion('1.2.3', type)),
      ['1.2.4', '1.3.0', '2.0.0', '1.2.4-rc.0', '1.2.4-rc.0', '1.3.0-rc.0', '2.0.0-rc.0'],
    );
    assert.equal(nextVersion('1.2.4-rc.0', 'prerelease', 'rc'), '1.2.4-rc.1');
    assert.throws(() => nextVersion('not-a-version', 'patch'));
  });

  it('rejects preids that are unsafe or invalid', () => {
    for (const preid of ['rc', 'beta', 'alpha-2']) assert.ok(isValidPreid(preid), preid);
    for (const preid of ['', 'a b', 'x;rm -rf', '$(id)', 'a.b', '01'])
      assert.ok(!isValidPreid(preid), preid);
  });
});

describe('package managers', () => {
  it('builds the version command for each one', () => {
    assert.deepEqual(bumpArgs('npm', '2.0.0'), ['version', '2.0.0', '--no-git-tag-version']);
    assert.ok(bumpArgs('pnpm', '2.0.0').includes('--no-git-checks'));
    assert.ok(bumpArgs('yarn', '2.0.0').includes('--new-version'));
    assert.deepEqual(bumpArgs('yarn', '2.0.0', true), ['version', '2.0.0']);
  });

  it('detects from the lockfile and needs a package.json', () => {
    const { cwd } = project('npm');
    assert.equal(detectPackageManager(cwd), 'npm');
    writeFileSync(path.join(cwd, 'yarn.lock'), '');
    assert.equal(detectPackageManager(cwd), 'yarn');
    rmSync(path.join(cwd, 'package.json'));
    assert.equal(detectPackageManager(cwd), undefined);
  });

  it('counts every new file, not just the new folder', async () => {
    const { cwd } = project('npm');
    mkdirSync(path.join(cwd, 'new'));
    for (const name of ['a', 'b', 'c']) writeFileSync(path.join(cwd, 'new', name), name);
    assert.equal(await countChanges(cwd), 3);
  });

  it('lists build scripts and copes with none', () => {
    assert.deepEqual(findBuildScripts({}), []);
    assert.deepEqual(findBuildScripts({ scripts: { a: 'vite build', test: 'x' } }), [
      { name: 'a', value: 'vite build' },
    ]);
  });
});

describe('assistant', () => {
  const history = { lastTag: '1.0.0', subjects: ['feat: add export'], files: ['src/a.ts'] };

  it('accepts only a known bump type', async () => {
    const reply = (text: string) => suggestBump(async () => text, history, '1.0.0');

    assert.deepEqual(await reply('Sure!\n{"type":"minor","reason":"new\\nfeature"}'), {
      type: 'minor',
      reason: 'new feature',
    });
    assert.equal(await reply('{"type":"huge","reason":"x"}'), undefined);
    assert.equal(await reply('no idea'), undefined);
  });

  it('sends subjects and file names, and cleans up the notes', async () => {
    let prompt = '';
    const notes = await releaseNotes(
      async (text) => {
        prompt = text;
        return '```markdown\n- Export to CSV\n```';
      },
      history,
      'Italian',
      'Group by feature.',
    );

    assert.equal(notes, '- Export to CSV');
    for (const part of ['feat: add export', 'src/a.ts', 'Italian', 'Group by feature.'])
      assert.ok(prompt.includes(part), part);
  });

  it('passes model errors on to the caller', async () => {
    const failing = async (): Promise<string> => {
      throw new Error('quota');
    };

    await assert.rejects(releaseNotes(failing, history, 'English', ''), /quota/);
  });

  it('reads subjects and file names, including uncommitted ones', async () => {
    const { cwd } = project('npm');
    writeFileSync(path.join(cwd, 'draft.txt'), 'x');
    writeFileSync(path.join(cwd, 'package.json'), '{"version":"1.2.3"}');

    const found = await readHistory(cwd);

    assert.deepEqual(found.subjects, ['chore: initial "quoted" $HOME commit']);
    for (const file of ['package.json', 'draft.txt']) assert.ok(found.files.includes(file), file);
  });
});

const managers = (['npm', 'pnpm', 'yarn'] as const).filter(
  (manager) => spawnSync(manager, ['--version'], { shell: shell(manager) }).status === 0,
);

// CI sets this so that a missing package manager fails instead of being skipped quietly.
for (const required of (process.env.VW_REQUIRE_MANAGERS ?? '').split(',').filter(Boolean))
  assert.ok((managers as string[]).includes(required), `${required} is not available`);

for (const manager of managers) {
  describe(`release with ${manager}`, () => {
    const options = async (cwd: string, version: string, buildScript?: string) => ({
      cwd,
      manager,
      version,
      buildScript,
      yarnBerry: manager === 'yarn' && (await isYarnBerry(cwd)),
    });

    it('bumps, builds, commits uncommitted work, tags and pushes', async () => {
      const { cwd, remote } = project(manager);
      writeFileSync(path.join(cwd, 'feature.txt'), 'uncommitted');

      await release(await options(cwd, '1.2.4', 'build'), runner);

      assert.equal(versionOf(cwd), '1.2.4');
      assert.equal(sh(remote, 'git', 'rev-parse', '1.2.4'), sh(cwd, 'git', 'rev-parse', 'HEAD'));
      assert.equal(sh(remote, 'git', 'rev-parse', 'main'), sh(cwd, 'git', 'rev-parse', 'HEAD'));
      assert.equal(sh(cwd, 'git', 'status', '--porcelain'), '');

      const message = sh(cwd, 'git', 'log', '-1', '--pretty=%B');
      assert.match(message, /^feat: Release new version 1\.2\.4\n\nRecap since first commit/);
      assert.ok(message.includes('- chore: initial "quoted" $HOME commit'), message);

      const files = sh(cwd, 'git', 'show', '--name-only', '--pretty=', 'HEAD');
      assert.ok(files.includes('feature.txt') && files.includes('built.txt'), files);
    });

    it('puts the release notes above the recap', async () => {
      const { cwd } = project(manager);

      await release({ ...(await options(cwd, '1.2.4')), summary: '- Faster startup' }, runner);

      const message = sh(cwd, 'git', 'log', '-1', '--pretty=%B');
      assert.match(message, /1\.2\.4\n\n- Faster startup\n\nRecap since first commit/);
    });

    it('recaps only what happened since the last tag', async () => {
      const { cwd } = project(manager);
      await release(await options(cwd, '2.0.0-rc.0'), runner);
      sh(cwd, 'git', 'commit', '--allow-empty', '-m', 'fix: second');
      await release(await options(cwd, '2.0.0-rc.1'), runner);

      const message = sh(cwd, 'git', 'log', '-1', '--pretty=%B');
      assert.match(message, /Recap since 2\.0\.0-rc\.0\n\n- fix: second$/);
    });

    it('stops before committing when the build fails', async () => {
      const { cwd, remote } = project(manager);
      const head = sh(cwd, 'git', 'rev-parse', 'HEAD');

      await assert.rejects(release(await options(cwd, '1.2.4', 'build:fail'), runner), StepError);

      assert.equal(sh(cwd, 'git', 'rev-parse', 'HEAD'), head);
      assert.equal(sh(remote, 'git', 'tag'), '');
      assert.equal(versionOf(cwd), '1.2.3');
      assert.equal(sh(cwd, 'git', 'status', '--porcelain'), '');
    });

    it('restores the version when the commit is refused, so a retry works', async () => {
      const { cwd } = project(manager);
      const head = sh(cwd, 'git', 'rev-parse', 'HEAD');
      const hook = path.join(cwd, '.git', 'hooks', 'pre-commit');
      writeFileSync(hook, '#!/bin/sh\nexit 1\n');
      chmodSync(hook, 0o755);

      await assert.rejects(release(await options(cwd, '1.2.4'), runner), /"commit" failed/);

      assert.equal(versionOf(cwd), '1.2.3');
      assert.equal(sh(cwd, 'git', 'rev-parse', 'HEAD'), head);
      assert.equal(sh(cwd, 'git', 'status', '--porcelain'), '');
      assert.equal(sh(cwd, 'git', 'tag'), '');

      rmSync(hook);
      await release(await options(cwd, '1.2.4'), runner);
      assert.equal(sh(cwd, 'git', 'tag'), '1.2.4');
    });

    it('stops at once when the version bump fails', async () => {
      const { cwd } = project(manager);
      const ran: string[] = [];

      await assert.rejects(
        release(await options(cwd, '1.2.4'), async (step) => {
          ran.push(step.name);
          return step.name === 'fetch' ? 0 : 1;
        }),
        /"version bump" failed/,
      );
      assert.deepEqual(ran, ['fetch', 'version bump']);
    });

    it('keeps what was staged, fully or partly, when the commit is refused', async () => {
      const { cwd } = project(manager);
      writeFileSync(path.join(cwd, 'staged.txt'), 'staged');
      writeFileSync(path.join(cwd, 'partly.txt'), 'first');
      sh(cwd, 'git', 'add', 'staged.txt', 'partly.txt');
      writeFileSync(path.join(cwd, 'partly.txt'), 'first and second');
      writeFileSync(path.join(cwd, 'untracked.txt'), 'untracked');
      const before = sh(cwd, 'git', 'status', '--porcelain');
      const hook = path.join(cwd, '.git', 'hooks', 'pre-commit');
      writeFileSync(hook, '#!/bin/sh\nexit 1\n');
      chmodSync(hook, 0o755);

      await assert.rejects(
        release(await options(cwd, '1.2.4'), runner),
        /staged files are as before/,
      );

      assert.equal(sh(cwd, 'git', 'status', '--porcelain'), before);
      assert.equal(sh(cwd, 'git', 'show', ':partly.txt'), 'first');
    });

    it('stops before the bump when the branch is behind', async () => {
      const { cwd, remote } = project(manager);
      const other = path.join(cwd, '..', 'other');
      sh(cwd, 'git', 'clone', remote, other);
      sh(other, 'git', 'config', 'user.name', 'Other');
      sh(other, 'git', 'config', 'user.email', 'other@example.com');
      sh(other, 'git', 'commit', '--allow-empty', '-m', 'feat: from a colleague');
      sh(other, 'git', 'push');

      await assert.rejects(release(await options(cwd, '1.2.4'), runner), /behind/);
      assert.equal(versionOf(cwd), '1.2.3');
    });

    it('stops when the fetch brings in the tag', async () => {
      const { cwd, remote } = project(manager);
      const other = path.join(cwd, '..', 'other');
      sh(cwd, 'git', 'clone', remote, other);
      sh(other, 'git', 'config', 'user.name', 'Other');
      sh(other, 'git', 'config', 'user.email', 'other@example.com');
      sh(other, 'git', 'tag', '1.2.4');
      sh(other, 'git', 'push', 'origin', '1.2.4');

      await assert.rejects(release(await options(cwd, '1.2.4'), runner), /already exists/);
      assert.equal(versionOf(cwd), '1.2.3');
    });

    it('uses the remote of the branch, whatever its name', async () => {
      const { cwd, remote } = project(manager);
      sh(cwd, 'git', 'remote', 'rename', 'origin', 'company');

      await release(await options(cwd, '1.2.4'), runner);

      assert.equal(sh(remote, 'git', 'tag'), '1.2.4');
    });

    it('refuses a branch that pulls and pushes to different remotes', async () => {
      const { cwd, remote } = project(manager);
      sh(cwd, 'git', 'remote', 'add', 'fork', remote);
      sh(cwd, 'git', 'config', 'branch.main.pushRemote', 'fork');

      await assert.rejects(release(await options(cwd, '1.2.4'), runner), /pushes to "fork"/);
    });

    it('leaves no tag behind when the branch push is rejected', async () => {
      const { cwd, remote } = project(manager);
      rejectPushes(remote, 'refs/heads/*');

      await assert.rejects(release(await options(cwd, '1.2.4'), runner), /"push branch" failed/);

      assert.equal(sh(cwd, 'git', 'tag'), '');
      assert.equal(sh(remote, 'git', 'tag'), '');
    });

    it('removes the local tag when the tag push is rejected', async () => {
      const { cwd, remote } = project(manager);
      rejectPushes(remote, 'refs/tags/*');

      await assert.rejects(release(await options(cwd, '1.2.4'), runner), /"push tag" failed/);

      assert.equal(sh(cwd, 'git', 'tag'), '');
    });

    it('changes nothing when the tag exists or there is no upstream', async () => {
      const { cwd } = project(manager);
      sh(cwd, 'git', 'tag', '1.2.4');
      await assert.rejects(release(await options(cwd, '1.2.4'), runner), /already exists/);

      sh(cwd, 'git', 'checkout', '-b', 'local-only');
      await assert.rejects(release(await options(cwd, '1.2.5'), runner), /no upstream/);

      assert.equal(versionOf(cwd), '1.2.3');
    });
  });
}
