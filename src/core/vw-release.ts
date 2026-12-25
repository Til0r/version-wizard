import { readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { assertNotBehind, assertReleasable, assertTagIsFree, git, releaseMessage } from './vw-git';
import { PackageManager, bumpArgs, readPackageJson } from './vw-package-manager';

export interface Step {
  name: string;
  command: PackageManager | 'git';
  args: string[];
}

/** Runs one step and resolves to its exit code (undefined if it was killed or never started). */
export type StepRunner = (step: Step, cwd: string) => Promise<number | undefined>;

export interface ReleaseOptions {
  cwd: string;
  manager: PackageManager;
  version: string;
  buildScript?: string;
  yarnBerry?: boolean;
  /** Release notes placed above the recap in the commit message. */
  summary?: string;
}

export class StepError extends Error {
  constructor(
    public readonly step: Step,
    public readonly exitCode: number | undefined,
    detail: string,
  ) {
    super(
      `"${step.name}" failed (${
        exitCode === undefined ? 'cancelled' : `exit code ${exitCode}`
      }). ${detail}`,
    );
  }
}

/**
 * Fetch, bump, build, commit, tag and push. Every step must succeed before the next one starts.
 * A failure up to and including the commit puts package.json, the lockfile and the git index
 * back as they were.
 * The branch is pushed before the tag, so a rejected push never leaves a stray tag on the remote.
 */
export async function release(options: ReleaseOptions, run: StepRunner): Promise<void> {
  const { cwd, manager, version, buildScript, yarnBerry, summary } = options;

  const execute = async (step: Step, detail: string) => {
    const exitCode = await run(step, cwd);

    if (exitCode !== 0) throw new StepError(step, exitCode, detail);
  };

  const remote = await assertReleasable(cwd, version);

  await execute({ name: 'fetch', command: 'git', args: ['fetch', remote] }, 'Nothing was changed.');
  await assertNotBehind(cwd);
  await assertTagIsFree(cwd, version); // the fetch may have brought it in

  const index = path.resolve(cwd, await git(cwd, 'rev-parse', '--git-path', 'index'));
  const restore = await snapshot([
    path.join(cwd, 'package.json'),
    path.join(cwd, 'package-lock.json'),
    index,
  ]);
  const undone =
    'Nothing was released. package.json, package-lock.json and your staged files are as before.';

  try {
    await execute(
      { name: 'version bump', command: manager, args: bumpArgs(manager, version, yarnBerry) },
      undone,
    );

    const written = (await readPackageJson(cwd)).version;

    if (written !== version)
      throw new Error(`Expected package.json to be at ${version} but found ${written}. Stopping.`);

    if (buildScript)
      await execute({ name: 'build', command: manager, args: ['run', buildScript] }, undone);

    await execute({ name: 'stage', command: 'git', args: ['add', '.'] }, undone);

    const message = await releaseMessage(cwd, version, summary);

    await execute(
      {
        name: 'commit',
        command: 'git',
        args: ['commit', '--allow-empty', ...message.flatMap((paragraph) => ['-m', paragraph])],
      },
      undone,
    );
  } catch (error) {
    await restore();
    throw error;
  }

  const finish = `git tag ${version} && git push ${remote} ${version}`;

  await execute(
    { name: 'push branch', command: 'git', args: ['push'] },
    `The release commit is only local. Fix the cause, then run "git push && ${finish}".`,
  );
  await execute(
    { name: 'tag', command: 'git', args: ['tag', version] },
    `The branch is pushed. Fix the cause, then run "${finish}".`,
  );

  try {
    await execute(
      { name: 'push tag', command: 'git', args: ['push', remote, version] },
      `The branch is pushed. Fix the cause, then run "${finish}".`,
    );
  } catch (error) {
    // Drop the local tag so the suggested commands work as written.
    await git(cwd, 'tag', '-d', version);
    throw error;
  }
}

/** Remembers the given files and returns a function that writes them back. */
async function snapshot(files: string[]): Promise<() => Promise<void>> {
  const saved = await Promise.all(
    files.map(async (file) => ({
      file,
      content: await readFile(file).catch(() => undefined),
    })),
  );

  return async () => {
    for (const { file, content } of saved) if (content) await writeFile(file, content);
  };
}
