import {
  Disposable,
  ProcessExecution,
  ShellExecution,
  ShellQuoting,
  Task,
  TaskPanelKind,
  TaskRevealKind,
  TaskScope,
  tasks,
  Uri,
  workspace,
} from 'vscode';
import { StepRunner } from './core/vw-release';

/** Runs each step as a VS Code task, so output and credential prompts stay visible. */
export const runAsTask: StepRunner = async (step, cwd) => {
  // git gets its arguments directly (no shell). Package managers need a shell on Windows.
  const execution =
    step.command === 'git'
      ? new ProcessExecution('git', step.args, { cwd })
      : new ShellExecution(
          step.command,
          step.args.map((value) => ({ value, quoting: ShellQuoting.Strong })),
          { cwd },
        );

  const task = new Task(
    { type: 'version-wizard', step: step.name, cwd },
    workspace.getWorkspaceFolder(Uri.file(cwd)) ?? TaskScope.Workspace,
    step.name,
    'Version Wizard',
    execution,
    [],
  );
  task.presentationOptions = {
    reveal: TaskRevealKind.Always,
    panel: TaskPanelKind.Shared,
    showReuseMessage: false,
    clear: false,
  };

  const listeners: Disposable[] = [];

  try {
    return await new Promise<number | undefined>((resolve, reject) => {
      const isOurs = (other: Task) =>
        other.definition.type === 'version-wizard' &&
        other.definition.step === step.name &&
        other.definition.cwd === cwd;

      listeners.push(
        tasks.onDidEndTaskProcess((event) => {
          if (isOurs(event.execution.task)) resolve(event.exitCode);
        }),
        // Fallback for a process that never started. The delay lets the exit code arrive first.
        tasks.onDidEndTask((event) => {
          if (isOurs(event.execution.task)) setTimeout(() => resolve(undefined), 1000);
        }),
      );

      tasks.executeTask(task).then(undefined, reject);
    });
  } finally {
    listeners.forEach((listener) => listener.dispose());
  }
};
