import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  EventEmitter,
  ThemeIcon,
  TreeDataProvider,
  TreeItem,
  TreeItemCollapsibleState,
  Uri,
  workspace,
} from 'vscode';
import { PackageManager, detectPackageManager } from './core/vw-package-manager';
import { BumpType, PRE_TYPES, STABLE_TYPES, isPreType, nextVersion } from './core/vw-version';
import { PreidState } from './vw-preid-state';

export interface Project {
  name: string;
  cwd: string;
  manager: PackageManager;
  version: string;
}

export type Node =
  | { kind: 'project'; project: Project }
  | { kind: 'group'; project: Project; pre: boolean }
  | { kind: 'bump'; project: Project; type: BumpType };

/** Every open folder that has a lockfile and a readable, versioned package.json. */
export function findProjects(): Project[] {
  return (workspace.workspaceFolders ?? []).flatMap((folder) => {
    const cwd = folder.uri.fsPath;
    const manager = detectPackageManager(cwd);
    if (!manager) return [];

    try {
      const { version } = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8'));
      nextVersion(version, 'patch'); // throws on a missing or malformed version

      return [{ name: folder.name, cwd, manager, version }];
    } catch {
      return [];
    }
  });
}

export class VersionWizardTreeProvider implements TreeDataProvider<Node> {
  private readonly changed = new EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(
    private readonly extensionUri: Uri,
    private readonly preids: PreidState,
  ) {}

  refresh(): void {
    this.changed.fire();
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      const projects = findProjects();

      return projects.length === 1
        ? groups(projects[0])
        : projects.map((project) => ({ kind: 'project', project }));
    }

    if (node.kind === 'project') return groups(node.project);

    if (node.kind === 'group')
      return (node.pre ? PRE_TYPES : STABLE_TYPES).map((type) => ({
        kind: 'bump',
        project: node.project,
        type,
      }));

    return [];
  }

  getTreeItem(node: Node): TreeItem {
    const { project } = node;

    if (node.kind === 'project') {
      const item = new TreeItem(project.name, TreeItemCollapsibleState.Expanded);
      item.id = project.cwd;
      item.iconPath = ThemeIcon.Folder;
      item.description = `${project.version} · ${project.manager}`;
      item.tooltip = project.cwd;
      return item;
    }

    if (node.kind === 'group') {
      const item = new TreeItem(
        node.pre ? 'Pre-release' : 'Release',
        TreeItemCollapsibleState.Expanded,
      );
      item.id = `${project.cwd}:${node.pre}`;
      return item;
    }

    const next = nextVersion(project.version, node.type, this.preids.list()[0]);
    const item = new TreeItem(node.type);
    item.id = `${project.cwd}:${node.type}`;
    item.description = `→ ${next}`;
    item.tooltip = isPreType(node.type)
      ? `${project.version} → ${next}\nYou choose the identifier in the next step.`
      : `${project.version} → ${next}`;
    item.iconPath = Uri.joinPath(this.extensionUri, 'resources', 'icons', `${node.type}.svg`);
    item.contextValue = 'bump';
    item.command = { title: 'Release', command: 'version-wizard.command', arguments: [node] };
    return item;
  }
}

const groups = (project: Project): Node[] => [
  { kind: 'group', project, pre: false },
  { kind: 'group', project, pre: true },
];
