# Contributing to Version Wizard

Thanks for taking the time to contribute! ❤️

If you like the project but can't contribute code, a star or a mention to a colleague helps too.

## Development

```bash
npm install
npm test             # compile, lint, and run full releases against temporary git repositories
npm run test:vscode  # the same flow inside a real VS Code (downloads it on first run, needs Node 22+)
```

Press `F5` in VS Code to try your changes in an Extension Development Host.

`npm test` also covers pnpm and Yarn when they are on your `PATH`. Set `VSCODE_VERSION` to run `test:vscode` on a specific version.

GitHub Actions runs both on Linux, macOS and Windows for every pull request.

| Path                       | Contents                                                                |
| -------------------------- | ----------------------------------------------------------------------- |
| `src/core/`                | Versions, package managers, git, AI prompts and the release. No VS Code |
| `src/vw-language-model.ts` | Talks to the VS Code language model                                     |
| `src/vw-release-flow.ts`   | Pickers and confirmation                                                |
| `src/vw-tree-provider.ts`  | The Explorer view                                                       |
| `src/vw-task-runner.ts`    | Runs each release step as a VS Code task                                |

## Pull requests

1. Fork the repository and create a branch.
2. Follow the [commit message guidelines](https://github.com/angular/angular/blob/22b96b9/CONTRIBUTING.md#-commit-message-guidelines).
3. Make sure `npm test` passes and add a test for new behaviour.
4. Describe the change and reference related issues.
5. Squash your commits before merging.

`CHANGELOG.md` is generated. Maintainers refresh it with `npm run changelog`.

## Reporting issues

Open one on the [issue tracker](https://github.com/Til0r/version-wizard/issues).

## Code of conduct

Please read the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

Contributions are released under the [MIT License](LICENSE).
