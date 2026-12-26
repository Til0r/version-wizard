# <img src="./resources/icon.png" width="40" alt=""> Version Wizard

[![Marketplace version](https://vsmarketplacebadges.dev/version/til0r.version-wizard.svg)](https://marketplace.visualstudio.com/items?itemName=til0r.version-wizard)
[![Marketplace downloads](https://vsmarketplacebadges.dev/downloads/til0r.version-wizard.svg)](https://marketplace.visualstudio.com/items?itemName=til0r.version-wizard)
![License](https://img.shields.io/github/license/til0r/version-wizard)

Release an npm, pnpm or Yarn project from the VS Code Explorer. Pick a version bump, optionally run a build, and Version Wizard commits, tags and pushes for you. It can also [ask a language model](#ai-help-optional) to suggest the bump and draft the release notes.

![A release finishing in VS Code, with the Version Wizard view on the left and the git output in the terminal](./resources/readme/release.png)

## Quick start

1. Install [Version Wizard from the Marketplace](https://marketplace.visualstudio.com/items?itemName=til0r.version-wizard).
2. Open a folder that has a `package.json` with a `version`, a lockfile and a git remote.
3. In the Explorer, open **Version Wizard** and click a release type.

You can also run **Version Wizard: Release a New Version** from the Command Palette.

## The view

Each row shows the version you will get before you click it.

<img src="./resources/readme/view.png" width="340" alt="Release and pre-release rows, each with the resulting version">

| Type         | From `2.4.1` | Use it for                            |
| ------------ | ------------ | ------------------------------------- |
| `patch`      | `2.4.2`      | Bug fixes                             |
| `minor`      | `2.5.0`      | New features, backwards compatible    |
| `major`      | `3.0.0`      | Breaking changes                      |
| `prerelease` | `2.4.2-rc.0` | The next pre-release of the same line |
| `prepatch`   | `2.4.2-rc.0` | First pre-release of a patch          |
| `preminor`   | `2.5.0-rc.0` | First pre-release of a minor          |
| `premajor`   | `3.0.0-rc.0` | First pre-release of a major          |

In a multi-root workspace every project gets its own row, with its version and package manager.

## What happens when you release

1. For pre-releases, you pick an identifier such as `rc`, or type a new one like `beta`. It is remembered.
2. If `package.json` has scripts that mention `build`, you choose one or skip.

   <img src="./resources/readme/build.png" width="600" alt="Choosing a build script">

3. A summary shows the old and new version. Nothing has changed yet.

   <img src="./resources/readme/confirm.png" width="420" alt="Confirmation dialog before the release">

4. Version Wizard then runs these steps, and stops at the first one that fails. Their output shows in the terminal panel.

   | Step        | Command                                  |
   | ----------- | ---------------------------------------- |
   | Fetch       | `git fetch`, then stop if you are behind |
   | Bump        | your package manager's `version` command |
   | Build       | `<pm> run <script>`, if you chose one    |
   | Stage       | `git add .`                              |
   | Commit      | `git commit` with the recap below        |
   | Push branch | `git push`                               |
   | Tag         | `git tag 2.5.0`                          |
   | Push tag    | `git push <remote> 2.5.0`                |

> [!IMPORTANT] > `git add .` puts **every uncommitted change in the project folder** into the release commit. The summary tells you how many there are. Commit or stash anything you want to keep out.

### Release commit

```text
feat: Release new version 2.5.0

Recap since 2.4.1

- fix: keep the session after refresh
- feat: add export to CSV
```

Tags have no `v` prefix.

## AI help (optional)

Turn on `versionWizard.ai.enabled` to get help from a language model that is already available in VS Code, such as GitHub Copilot. There are no API keys to set up, and VS Code asks for your consent the first time.

- **Suggested bump.** Click the sparkle button in the view, or run the release command from the Command Palette. The list marks the type the model suggests and says why. You still choose.
- **Release notes.** Before the confirmation, a draft opens in an editor. Change it, use it as it is, or release without it. The text goes into the release commit above the recap.

> [!NOTE]
> The model receives the **commit subjects and file names** since the last tag, **including the names of uncommitted and untracked files**. File contents and diffs are never sent. The setting is off by default.

If there is no model, you refuse consent, or the request fails or takes more than 30 seconds, the release carries on without AI. If you asked for release notes and none arrived, the confirmation is shown even with `confirmBeforeRelease` off.

## Package managers

The lockfile decides which one is used. If there are several, the first match in this table wins.

| Lockfile            | Package manager            |
| ------------------- | -------------------------- |
| `pnpm-lock.yaml`    | pnpm                       |
| `yarn.lock`         | Yarn 1 and Yarn 2 or later |
| `package-lock.json` | npm                        |

## Commands and settings

| Command                       | What it does                                    |
| ----------------------------- | ----------------------------------------------- |
| Release a New Version         | Starts a release                                |
| Release with AI Suggestion    | Same, from the list with the suggested type     |
| Refresh                       | Reloads the view                                |
| Reset Pre-release Identifiers | Forgets typed identifiers and goes back to `rc` |

| Setting                              | Default   | What it does                                  |
| ------------------------------------ | --------- | --------------------------------------------- |
| `versionWizard.confirmBeforeRelease` | `true`    | Shows the summary before anything changes     |
| `versionWizard.ai.enabled`           | `false`   | Turns the AI help on                          |
| `versionWizard.ai.suggestBump`       | `true`    | Marks the suggested release type              |
| `versionWizard.ai.releaseNotes`      | `true`    | Drafts release notes for you to review        |
| `versionWizard.ai.language`          | `English` | Language of the notes                         |
| `versionWizard.ai.instructions`      | empty     | Your own guidance, such as how to group items |
| `versionWizard.ai.modelFamily`       | empty     | Preferred model, otherwise the first one      |

## Requirements

- VS Code 1.90 or later
- git, with the current branch tracking a remote branch, pulling from and pushing to the same remote
- The package manager that matches your lockfile, available on your `PATH`

## Troubleshooting

**The view says there is no releasable project.** Check that `package.json` is at the root of the opened folder, has a valid `version`, and sits next to a lockfile.

**The current branch has no upstream.** Run `git push -u origin <branch>` once.

**The bump, build or commit failed.** `package.json`, `package-lock.json` and what you had staged are restored, so you can fix the problem and release again. Files written by the build stay on disk.

**The branch is behind its remote.** Pull, then release again.

**A push was rejected.** The release commit already exists locally. The error message gives the exact commands to finish once the cause is fixed.

## Contributing

See [CONTRIBUTING](CONTRIBUTING.md) to set up the project and run the tests.

## License

[MIT](LICENSE)
