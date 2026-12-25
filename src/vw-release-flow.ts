import * as path from 'node:path';
import { commands, QuickPickItem, QuickPickItemKind, window, workspace } from 'vscode';
import { releaseNotes, suggestBump, Suggestion } from './core/vw-assistant';
import { assertReleasable, countChanges, readHistory } from './core/vw-git';
import {
  detectPackageManager,
  findBuildScripts,
  isYarnBerry,
  readPackageJson,
} from './core/vw-package-manager';
import { release } from './core/vw-release';
import { BUMP_TYPES, BumpType, isPreType, isValidPreid, nextVersion } from './core/vw-version';
import { createAsk } from './vw-language-model';
import { PreidState } from './vw-preid-state';
import { runAsTask } from './vw-task-runner';

const running = new Set<string>();
const settings = () => workspace.getConfiguration('versionWizard');

/** Asks the questions, shows what will happen, then releases. Escape cancels at any point. */
export async function releaseFlow(preids: PreidState, cwd?: string, type?: BumpType) {
  try {
    const folder = cwd ?? (await pickFolder());
    if (!folder) return;

    if (running.has(folder)) {
      window.showWarningMessage('A release is already running for this folder.');
      return;
    }

    running.add(folder);

    try {
      await releaseFolder(preids, folder, type);
    } finally {
      running.delete(folder);
    }
  } catch (error) {
    window.showErrorMessage(`Version Wizard. ${messageOf(error)}`);
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** AI is optional help. When it fails, say so and carry on without it. */
async function optional<T>(work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (error) {
    window.showWarningMessage(`Version Wizard continues without AI. ${messageOf(error)}`);
    return undefined;
  }
}

async function releaseFolder(preids: PreidState, cwd: string, type?: BumpType) {
  const manager = detectPackageManager(cwd);
  if (!manager) throw new Error('No package.json with an npm, pnpm or Yarn lockfile here.');

  const packageJson = await readPackageJson(cwd);
  const current = packageJson.version;
  if (!current) throw new Error('package.json has no "version" field.');

  const ai = settings().get('ai.enabled', false);
  const ask = createAsk(settings().get('ai.modelFamily', ''));

  let bump = type;

  if (!bump) {
    const suggestion =
      ai && settings().get('ai.suggestBump', true)
        ? await optional(async () => suggestBump(ask, await readHistory(cwd), current))
        : undefined;

    bump = await pickType(current, preids.list()[0], suggestion);
  }

  if (!bump) return;

  const preid = isPreType(bump) ? await pickPreid(bump, preids.list()) : undefined;
  if (isPreType(bump) && !preid) return;

  const version = nextVersion(current, bump, preid);

  await assertReleasable(cwd, version);

  const buildScript = await pickBuildScript(bump, findBuildScripts(packageJson));
  if (buildScript === undefined) return;

  let summary: string | undefined;
  // Cancelling or losing the model request must not turn into an unattended push.
  let mustConfirm = false;

  if (ai && settings().get('ai.releaseNotes', true)) {
    const draft = await optional(async () =>
      releaseNotes(
        ask,
        await readHistory(cwd),
        settings().get('ai.language', 'English'),
        settings().get('ai.instructions', ''),
      ),
    );

    if (!draft) mustConfirm = true;
    else {
      const reviewed = await reviewNotes(draft);
      if (reviewed === undefined) return;
      summary = reviewed || undefined;
    }
  }

  if (mustConfirm || settings().get('confirmBeforeRelease', true))
    if (!(await confirm(cwd, current, version, buildScript, summary))) return;

  if (preid) await preids.use(preid);

  await release(
    {
      cwd,
      manager,
      version,
      buildScript: buildScript || undefined,
      yarnBerry: manager === 'yarn' && (await isYarnBerry(cwd)),
      summary,
    },
    runAsTask,
  );

  window.showInformationMessage(`Version ${version} released and pushed.`);
}

/**
 * Opens the draft in an editor so it can be changed before it is committed.
 * Resolves to the final text, '' to leave the notes out, or undefined to cancel the release.
 */
async function reviewNotes(draft: string): Promise<string | undefined> {
  const document = await workspace.openTextDocument({ language: 'markdown', content: draft });
  await window.showTextDocument(document, { preview: false });

  const picked = await window.showQuickPick(
    [
      { label: 'Use these notes', use: true },
      { label: 'Release without notes', use: false },
    ],
    {
      title: 'Version Wizard, release notes',
      placeHolder: 'Edit the text in the editor if you like, then choose',
      ignoreFocusOut: true,
    },
  );

  const text = document.getText().trim();

  if (window.activeTextEditor?.document === document)
    await commands.executeCommand('workbench.action.revertAndCloseActiveEditor');

  if (!picked) return undefined;

  return picked.use ? text : '';
}

async function pickFolder(): Promise<string | undefined> {
  const folders = (workspace.workspaceFolders ?? []).filter((folder) =>
    detectPackageManager(folder.uri.fsPath),
  );

  if (!folders.length) throw new Error('No open folder has a package.json and a lockfile.');
  if (folders.length === 1) return folders[0].uri.fsPath;

  const picked = await window.showQuickPick(
    folders.map((folder) => ({
      label: folder.name,
      description: folder.uri.fsPath,
    })),
    { title: 'Version Wizard, choose a project' },
  );

  return picked?.description;
}

async function pickType(
  current: string,
  preid: string,
  suggestion?: Suggestion,
): Promise<BumpType | undefined> {
  const picked = await window.showQuickPick(
    BUMP_TYPES.map((type) => ({
      label: type,
      description: `${current} → ${nextVersion(current, type, preid)}`,
      detail:
        suggestion?.type === type ? `$(sparkle) Suggested by AI. ${suggestion.reason}` : undefined,
    })),
    { title: 'Version Wizard, choose the release type' },
  );

  return picked?.label as BumpType | undefined;
}

/** A list of known identifiers that also accepts a new, typed one. */
function pickPreid(type: BumpType, known: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    const quickPick = window.createQuickPick();
    const items: QuickPickItem[] = known.map((label) => ({ label }));
    let picked: string | undefined;

    quickPick.title = `Version Wizard, ${type}`;
    quickPick.placeholder = 'Pick a pre-release identifier or type a new one';
    quickPick.items = items;

    quickPick.onDidChangeValue((value) => {
      const isNew = isValidPreid(value) && !known.includes(value);

      quickPick.items = isNew ? [{ label: value, description: 'new' }, ...items] : items;
    });

    quickPick.onDidAccept(() => {
      picked = quickPick.selectedItems[0]?.label ?? quickPick.activeItems[0]?.label;
      if (picked) quickPick.hide();
    });

    quickPick.onDidHide(() => {
      quickPick.dispose();
      resolve(picked);
    });

    quickPick.show();
  });
}

/** Resolves to '' for no build and undefined if the user cancelled. */
async function pickBuildScript(
  type: BumpType,
  scripts: Array<{ name: string; value: string }>,
): Promise<string | undefined> {
  if (!scripts.length) return '';

  const picked = await window.showQuickPick(
    [
      { label: 'Skip the build', script: '' },
      { label: 'Build first', kind: QuickPickItemKind.Separator, script: '' },
      ...scripts.map(({ name, value }) => ({ label: name, description: value, script: name })),
    ],
    { title: `Version Wizard, ${type}`, placeHolder: 'Run a build before committing?' },
  );

  return picked?.script;
}

async function confirm(
  cwd: string,
  current: string,
  version: string,
  buildScript: string,
  summary?: string,
): Promise<boolean> {
  const changes = await countChanges(cwd);
  const action = `Release ${version}`;
  const detail = [
    buildScript && `Runs the "${buildScript}" script.`,
    changes
      ? `Your ${changes} uncommitted change(s) will be part of the release commit.`
      : 'The working tree is clean.',
    summary && 'The release notes you reviewed go into the commit message.',
    `Commits, pushes the branch, then creates and pushes tag ${version}.`,
  ]
    .filter(Boolean)
    .join('\n');

  const answer = await window.showWarningMessage(
    `${path.basename(cwd)}  ${current} → ${version}`,
    { modal: true, detail },
    action,
  );

  return answer === action;
}
