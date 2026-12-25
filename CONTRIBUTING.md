# Contributing to Albarque

Only collaborators can open pull requests for now. If you find a bug or have an idea, please [open an issue](https://github.com/Albarque/albarque/issues). You can still fork the code and change it under the terms of its [license](LICENSE).

The rest of this guide is for collaborators.

Start from this repository's main branch. Clone into a new directory if you have an older checkout. Keep changes focused and use synthetic fixtures. Include the checks you ran and their limitations.

Follow [the repository instructions](AGENTS.md) for security changes, the feature registry and localized guides. See the [README](README.md) for build and test commands.

## Checks

Run `npm run check` before you push. Pull requests run the checks in [CI](docs/ci.md) and [security scanning](docs/security-scanning.md). To reproduce a failing job locally, run the npm script with the same name, which the CI guide lists. Don't weaken a check, skip a test or suppress a finding to make a pull request pass; explain the problem in the pull request instead.

Report security vulnerabilities privately as described in the [security policy](SECURITY.md), not in issues or pull requests.

## Supported platforms

Albarque Open builds for Windows and Linux with Node.js 22.22.2 or later. CI tests Node.js 24 on Linux, and Node.js 22 and Windows when desktop or build files change. There is no macOS build.

## Merging pull requests

Bring a pull request branch up to date with `main` only when it is next to merge or when you need to resolve a merge conflict. After updating the branch, wait for the required checks to pass before merging.
