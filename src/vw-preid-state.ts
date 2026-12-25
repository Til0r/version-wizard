import { ExtensionContext } from 'vscode';
import { DEFAULT_PREID, isValidPreid } from './core/vw-version';

const KEY = 'version-wizard.preid';

/** Pre-release identifiers the user has used, most recent first. */
export class PreidState {
  constructor(private readonly context: ExtensionContext) {}

  list(): string[] {
    const stored = this.context.globalState.get<string[]>(KEY, []).filter(isValidPreid);

    return stored.length ? [...new Set(stored)] : [DEFAULT_PREID];
  }

  async use(preid: string): Promise<void> {
    await this.context.globalState.update(KEY, [
      preid,
      ...this.list().filter((item) => item !== preid),
    ]);
  }

  async reset(): Promise<void> {
    await this.context.globalState.update(KEY, undefined);
  }
}
