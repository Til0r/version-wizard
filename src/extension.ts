import { commands, ExtensionContext, RelativePattern, window, workspace } from 'vscode';
import { LOCKFILES } from './core/vw-package-manager';
import { PreidState } from './vw-preid-state';
import { releaseFlow } from './vw-release-flow';
import { runAsTask } from './vw-task-runner';
import { findProjects, Node, VersionWizardTreeProvider } from './vw-tree-provider';

export function activate(context: ExtensionContext) {
  const preids = new PreidState(context);
  const provider = new VersionWizardTreeProvider(context.extensionUri, preids);
  const view = window.createTreeView('version-wizard', { treeDataProvider: provider });

  // With a single project there is no folder row, so its version goes in the view header.
  const refresh = () => {
    const projects = findProjects();

    view.description =
      projects.length === 1 ? `${projects[0].version} · ${projects[0].manager}` : undefined;
    provider.refresh();
  };

  let watchers = watchProjects(refresh);

  context.subscriptions.push(
    view,
    { dispose: () => watchers.forEach((watcher) => watcher.dispose()) },
    workspace.onDidChangeWorkspaceFolders(() => {
      watchers.forEach((watcher) => watcher.dispose());
      watchers = watchProjects(refresh);
      refresh();
    }),
    commands.registerCommand('version-wizard.command', async (node?: Node) => {
      // From the tree the node says what to release. From the Command Palette we ask.
      await releaseFlow(preids, node?.project.cwd, node?.kind === 'bump' ? node.type : undefined);
      refresh();
    }),
    // The same flow without a preset type, so the list with the suggestion is shown.
    commands.registerCommand('version-wizard.ai.release', async () => {
      await releaseFlow(preids);
      refresh();
    }),
    commands.registerCommand('version-wizard.refresh', refresh),
    commands.registerCommand('version-wizard.reset-preid-state', async () => {
      await preids.reset();
      refresh();
    }),
  );

  refresh();

  // Exposed for the extension host tests.
  return { provider, view, runAsTask };
}

function watchProjects(onChange: () => void) {
  const files = ['package.json', ...LOCKFILES.map(([file]) => file)].join(',');

  return (workspace.workspaceFolders ?? []).map((folder) => {
    const watcher = workspace.createFileSystemWatcher(new RelativePattern(folder, `{${files}}`));

    watcher.onDidChange(onChange);
    watcher.onDidCreate(onChange);
    watcher.onDidDelete(onChange);

    return watcher;
  });
}

export function deactivate() {}
