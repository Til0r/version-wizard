import * as semver from 'semver';

export const STABLE_TYPES = ['patch', 'minor', 'major'] as const;
export const PRE_TYPES = ['prerelease', 'prepatch', 'preminor', 'premajor'] as const;
export const BUMP_TYPES = [...STABLE_TYPES, ...PRE_TYPES] as const;

export type BumpType = (typeof BUMP_TYPES)[number];

export const DEFAULT_PREID = 'rc';

export const isPreType = (type: BumpType): boolean =>
  (PRE_TYPES as readonly string[]).includes(type);

/** A preid ends up in a version, a git tag and a shell command, so keep it strict. */
export const isValidPreid = (preid: string): boolean =>
  /^[0-9A-Za-z-]+$/.test(preid) && semver.valid(`1.0.0-${preid}.0`) !== null;

/** Same arithmetic as `npm version`, computed up front so it can be previewed and verified. */
export function nextVersion(current: string, type: BumpType, preid?: string): string {
  const next = isPreType(type)
    ? semver.inc(current, type, preid || DEFAULT_PREID)
    : semver.inc(current, type);

  if (!next) throw new Error(`"${current}" is not a valid semantic version.`);

  return next;
}
