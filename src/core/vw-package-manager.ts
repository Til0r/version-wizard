import { exec } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';

export type PackageManager = 'npm' | 'pnpm' | 'yarn';

/** Checked in order, so a pnpm or Yarn lockfile wins over a leftover package-lock.json. */
export const LOCKFILES: ReadonlyArray<[string, PackageManager]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
];

export interface PackageJson {
  version?: string;
  scripts?: Record<string, string>;
}

export function detectPackageManager(dir: string): PackageManager | undefined {
  if (!existsSync(path.join(dir, 'package.json'))) return undefined;

  return LOCKFILES.find(([file]) => existsSync(path.join(dir, file)))?.[1];
}

export async function readPackageJson(dir: string): Promise<PackageJson> {
  return JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
}

export function findBuildScripts(packageJson: PackageJson): Array<{ name: string; value: string }> {
  return Object.entries(packageJson.scripts ?? {})
    .filter(([name, value]) => name.includes('build') || value.includes('build'))
    .map(([name, value]) => ({ name, value }));
}

/** Yarn 2+ ("Berry") has a different `version` command than Yarn 1. */
export function isYarnBerry(dir: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    exec('yarn --version', { cwd: dir }, (error, stdout) => {
      if (error) reject(new Error(`Could not run "yarn --version". ${error.message}`));
      else resolve(Number.parseInt(stdout.trim(), 10) >= 2);
    });
  });
}

/** Arguments that write `version` to package.json without committing or tagging. */
export function bumpArgs(manager: PackageManager, version: string, yarnBerry = false): string[] {
  switch (manager) {
    case 'npm':
      return ['version', version, '--no-git-tag-version'];
    case 'pnpm':
      // Without --no-git-checks pnpm refuses to run on a tree with uncommitted changes.
      return ['version', version, '--no-git-tag-version', '--no-git-checks'];
    case 'yarn':
      return yarnBerry
        ? ['version', version]
        : ['version', '--new-version', version, '--no-git-tag-version'];
  }
}
