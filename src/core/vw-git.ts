import { execFile } from 'node:child_process';

export function git(cwd: string, ...args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve(stdout.trim());
    });
  });
}

const succeeds = (cwd: string, ...args: string[]): Promise<boolean> =>
  git(cwd, ...args).then(
    () => true,
    () => false,
  );

const lines = (text: string): string[] => (text ? text.split('\n') : []);

/**
 * Fails before anything is modified if the release could not be completed.
 * Returns the remote that `git push` uses, which is also where the tag goes.
 */
export async function assertReleasable(cwd: string, tag: string): Promise<string> {
  if (!(await succeeds(cwd, 'rev-parse', '--is-inside-work-tree')))
    throw new Error('This folder is not inside a git repository.');

  if (!(await succeeds(cwd, 'rev-parse', '--abbrev-ref', '@{upstream}')))
    throw new Error('The current branch has no upstream. Push it once with "git push -u".');

  const branch = await git(cwd, 'symbolic-ref', '-q', 'HEAD');
  const [upstream, push] = (
    await git(cwd, 'for-each-ref', '--format=%(upstream:remotename)|%(push:remotename)', branch)
  ).split('|');
  const remote = push || upstream;

  if (!remote || remote === '.')
    throw new Error('The upstream of this branch is not a remote, so there is nowhere to push.');

  if (upstream !== remote)
    throw new Error(
      `This branch pulls from "${upstream}" but pushes to "${remote}". Release from a branch that uses one remote.`,
    );

  await assertTagIsFree(cwd, tag);

  return remote;
}

export async function assertTagIsFree(cwd: string, tag: string): Promise<void> {
  if (await succeeds(cwd, 'rev-parse', '-q', '--verify', `refs/tags/${tag}`))
    throw new Error(`Tag "${tag}" already exists.`);
}

/** Meaningful only right after a fetch. A branch that is behind would have its push rejected. */
export async function assertNotBehind(cwd: string): Promise<void> {
  const behind = Number(await git(cwd, 'rev-list', '--count', 'HEAD..@{upstream}'));

  if (behind) throw new Error(`The branch is ${behind} commit(s) behind its remote. Pull first.`);
}

/** Files that would end up in the release commit, including ones staged outside this folder. */
export async function countChanges(cwd: string): Promise<number> {
  const here = await git(cwd, 'status', '--porcelain', '--untracked-files=all', '--', '.');
  const stagedElsewhere = await git(
    cwd,
    'diff',
    '--cached',
    '--name-only',
    '--',
    ':/',
    ':(exclude).',
  );

  return lines(here).length + lines(stagedElsewhere).length;
}

export interface History {
  lastTag: string;
  subjects: string[];
  files: string[];
}

/** What happened since the last tag, plus the files that are still uncommitted. */
export async function readHistory(cwd: string): Promise<History> {
  const lastTag = await git(cwd, 'describe', '--tags', '--abbrev=0').catch(() => '');
  const range = lastTag ? [`${lastTag}..HEAD`] : [];
  const quiet = (...args: string[]) => git(cwd, ...args).catch(() => '');

  const subjects = await quiet('log', '--pretty=format:%s', ...range);
  const committed = await quiet('log', '--name-only', '--pretty=format:', ...range);
  const uncommitted = await quiet('status', '--porcelain', '--untracked-files=all', '--', '.');

  const files = [
    ...lines(committed),
    // The output is trimmed, so the status column may or may not have its leading space.
    ...lines(uncommitted).map((line) => line.replace(/^\s*\S+\s+/, '')),
  ].filter(Boolean);

  return { lastTag, subjects: lines(subjects), files: [...new Set(files)] };
}

/** The paragraphs of the release commit (subject, optional summary, recap title, recap). */
export async function releaseMessage(
  cwd: string,
  version: string,
  summary?: string,
): Promise<string[]> {
  const { lastTag, subjects } = await readHistory(cwd);

  return [
    `feat: Release new version ${version}`,
    ...(summary ? [summary] : []),
    lastTag ? `Recap since ${lastTag}` : 'Recap since first commit',
    subjects.map((subject) => `- ${subject}`).join('\n') || '- No code changes since last tag.',
  ];
}
