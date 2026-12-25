import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as vscode from 'vscode';
import { release, StepRunner } from '../../core/vw-release';
import { createAsk } from '../../vw-language-model';
import type { Node, VersionWizardTreeProvider } from '../../vw-tree-provider';

interface Api {
  provider: VersionWizardTreeProvider;
  view: vscode.TreeView<Node>;
  runAsTask: StepRunner;
}

/** Smoke test inside a real extension host: the view, its labels and a full release as tasks. */
export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension<Api>('til0r.version-wizard');
  assert.ok(extension, 'extension not found');

  const { provider, view, runAsTask } = await extension.activate();
  const cwd = vscode.workspace.workspaceFolders![0].uri.fsPath;

  if (vscode.workspace.workspaceFolders!.length > 1) return checkWorkspace(provider, view);

  assert.equal(view.description, '1.2.3 · npm');

  const rows = provider.getChildren().flatMap((group) => [group, ...provider.getChildren(group)]);
  const labels = rows.map((node) => {
    const item = provider.getTreeItem(node);
    return [item.label, item.description].filter(Boolean).join(' ');
  });

  console.log(labels.join('\n'));
  assert.deepEqual(labels, [
    'Release',
    'patch → 1.2.4',
    'minor → 1.3.0',
    'major → 2.0.0',
    'Pre-release',
    'prerelease → 1.2.4-rc.0',
    'prepatch → 1.2.4-rc.0',
    'preminor → 1.3.0-rc.0',
    'premajor → 2.0.0-rc.0',
  ]);

  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes('version-wizard.command'));

  // A failing script must report its exit code, not success.
  assert.notEqual(await runAsTask({ name: 'fail', command: 'npm', args: ['run', 'nope'] }, cwd), 0);

  await release({ cwd, manager: 'npm', version: '1.2.4', buildScript: 'build' }, runAsTask);

  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  assert.equal(git('ls-remote', '--tags', 'origin').split('\t')[1], 'refs/tags/1.2.4');
  assert.match(git('log', '-1', '--pretty=%B'), /^feat: Release new version 1\.2\.4\n\nRecap/);
  console.log('Release through VS Code tasks succeeded.');

  await releaseFromTheView(provider, git);
  await releaseWithAi(git);
}

/** AI turned on: with a model the notes are committed, without one the release still happens. */
async function releaseWithAi(git: (...args: string[]) => string) {
  const window = vscode.window as unknown as Record<string, unknown>;
  const lm = vscode.lm as unknown as Record<string, unknown>;
  const stubbed = [
    'showQuickPick',
    'showWarningMessage',
    'showInformationMessage',
    'showErrorMessage',
  ];
  const original = Object.fromEntries(stubbed.map((name) => [name, window[name]]));
  const selectChatModels = lm.selectChatModels;
  const config = () => vscode.workspace.getConfiguration('versionWizard');
  const warnings: string[] = [];
  const errors: string[] = [];
  let suggested: string | undefined;

  const model = {
    sendRequest: async (messages: unknown) => ({
      text: (async function* () {
        yield JSON.stringify(messages).includes('JSON only')
          ? '{"type":"minor","reason":"new feature"}'
          : '- Note written by the model';
      })(),
    }),
  };

  window.showErrorMessage = async (message: string) => void errors.push(message);
  window.showInformationMessage = async () => undefined;
  window.showWarningMessage = async (message: string, _options?: unknown, action?: string) => {
    if (!action) warnings.push(message);
    return action;
  };
  window.showQuickPick = async (items: Array<{ label: string; detail?: string }>) => {
    suggested ??= items.find((item) => item.detail?.includes('Suggested'))?.label;
    return items.find((item) => item.label === 'patch') ?? items[0];
  };

  try {
    await config().update('ai.enabled', true, vscode.ConfigurationTarget.Workspace);

    lm.selectChatModels = async () => [model];
    await vscode.commands.executeCommand('version-wizard.ai.release');
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 0, warnings.join());
    assert.equal(suggested, 'minor');
    assert.match(git('log', '-1', '--pretty=%B'), /- Note written by the model\n\nRecap/);

    lm.selectChatModels = async () => [];
    const before = git('rev-parse', 'HEAD');
    await vscode.commands.executeCommand('version-wizard.ai.release');
    assert.deepEqual(errors, []);
    assert.ok(warnings[0].includes('No language model'), warnings[0]);
    assert.notEqual(git('rev-parse', 'HEAD'), before);
    // With confirmations off, a missing draft still asks, and dismissing releases nothing.
    await config().update('confirmBeforeRelease', false, vscode.ConfigurationTarget.Workspace);
    const head = git('rev-parse', 'HEAD');
    let asked = 0;
    window.showWarningMessage = async (_message: string, _options?: unknown, action?: string) => {
      if (action) asked++;
      return undefined;
    };
    await vscode.commands.executeCommand('version-wizard.ai.release');
    assert.equal(asked, 1);
    assert.equal(git('rev-parse', 'HEAD'), head);

    lm.selectChatModels = async () => [{ sendRequest: () => new Promise(() => undefined) }];
    await assert.rejects(createAsk('', 50)('hello'), /too long/);
    console.log('AI release, fallbacks and timeout succeeded.');
  } finally {
    lm.selectChatModels = selectChatModels;
    Object.assign(window, original);
    await config().update('ai.enabled', undefined, vscode.ConfigurationTarget.Workspace);
    await config().update('confirmBeforeRelease', undefined, vscode.ConfigurationTarget.Workspace);
  }
}

/** With several folders each project gets its own row and the header stays empty. */
function checkWorkspace(provider: VersionWizardTreeProvider, view: vscode.TreeView<Node>) {
  assert.equal(view.description, undefined);

  const projects = provider.getChildren();
  const labels = projects.map((node) => {
    const item = provider.getTreeItem(node);
    return `${item.label} ${item.description}`;
  });

  assert.equal(labels.length, 2);
  assert.match(labels[0], /^work \S+ · npm$/);
  assert.equal(labels[1], 'api 0.1.0 · yarn');
  assert.equal(provider.getChildren(projects[1]).length, 2);
  console.log(`Multi-root view succeeded (${labels.join(', ')}).`);
}

/** Drives the real command with the dialogs answered by stubs. */
async function releaseFromTheView(
  provider: VersionWizardTreeProvider,
  git: (...args: string[]) => string,
) {
  const window = vscode.window as unknown as Record<string, unknown>;
  // Spreading `window` would touch proposed-API getters, so save only what gets stubbed.
  const stubbed = [
    'showErrorMessage',
    'showInformationMessage',
    'showQuickPick',
    'showWarningMessage',
    'createQuickPick',
  ];
  const original = Object.fromEntries(stubbed.map((name) => [name, window[name]]));
  const bump = (type: string) =>
    provider
      .getChildren()
      .flatMap((group) => provider.getChildren(group))
      .find((node) => node.kind === 'bump' && node.type === type);
  const run = (type: string) =>
    vscode.commands.executeCommand('version-wizard.command', bump(type));
  const errors: string[] = [];
  let confirmation: string | undefined;

  window.showErrorMessage = async (message: string) => void errors.push(message);
  window.showInformationMessage = async () => undefined;
  window.showQuickPick = async (items: Array<{ label: string }>) => items[0]; // Skip the build
  window.showWarningMessage = async (_title: string, _options: unknown, action: string) =>
    confirmation ? action : undefined;
  window.createQuickPick = () => fakeQuickPick('beta');

  try {
    // Cancelling the confirmation changes nothing.
    await run('patch');
    assert.equal(git('tag'), '1.2.4');

    confirmation = 'yes';
    await run('patch');
    assert.deepEqual(errors, []);
    assert.equal(git('tag'), '1.2.4\n1.2.5');

    // A typed pre-release identifier is used and remembered.
    await run('preminor');
    assert.deepEqual(errors, []);
    assert.ok(git('tag').includes('1.3.0-beta.0'));
    const label = () => provider.getTreeItem(bump('premajor')!).description;
    assert.equal(label(), '→ 2.0.0-beta.0');

    await vscode.commands.executeCommand('version-wizard.reset-preid-state');
    assert.equal(label(), '→ 2.0.0-rc.0');
    console.log('Release from the view, preid history and reset succeeded.');
  } finally {
    Object.assign(window, original);
  }
}

/** Types `text` as soon as it is shown, then accepts the first row. */
function fakeQuickPick(text: string) {
  const handlers: Record<string, (value?: string) => void> = {};
  const on = (name: string) => (handler: (value?: string) => void) => {
    handlers[name] = handler;
    return { dispose() {} };
  };

  return {
    title: '',
    placeholder: '',
    items: [] as Array<{ label: string }>,
    get activeItems() {
      return this.items.slice(0, 1);
    },
    selectedItems: [] as Array<{ label: string }>,
    onDidChangeValue: on('value'),
    onDidAccept: on('accept'),
    onDidHide: on('hide'),
    show() {
      setImmediate(() => {
        handlers.value(text);
        handlers.accept();
      });
    },
    hide: () => handlers.hide(),
    dispose() {},
  };
}
