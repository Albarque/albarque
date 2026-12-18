# Albarque

Albarque is a local-first desktop workspace for email, calendar, projects, notes and files. Connect a mailbox, review messages, link selected correspondence to a project and manage your calendar.

This repository starts with an independent source snapshot. It is a **source preview** for manual workflows. It does not include the Alba assistant, its model runtime or autonomous discovery. Shared screens, data formats and migrations still contain assistant-related labels and fields. Some controls and integrations are unavailable in this build.

## Run locally

Use Node.js 22.22.2 or later, npm and a desktop environment supported by Electron. Start with a fresh checkout.

```sh
npm ci
npm run desktop:build
npm run desktop:start
```

To package an unpacked application for your current OS, run `npm run desktop:package` after the build. Find Albarque Open in `dist-desktop/`. Install updates by rebuilding from the desired revision. This build has no official release feed.

Choose **Open workspace**. The source build defaults to a separate `Albarque-Open` profile. Use a fresh profile for testing. Avoid pointing this preview at an existing workspace.

Mail providers require separate configuration. Google uses `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Microsoft uses `MICROSOFT_CLIENT_ID`. Supply your own provider registration through the local environment. Keep those values out of Git. Mail sync, sending and other connected features can contact external services.

## Verify changes

```sh
npm run check
npm run check:integration
```

After building, run `npm run check:e2e` with Playwright Chromium installed or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to a compatible browser. This exercises the compiled app server with a temporary database and browser, including accessibility and keyboard checks. It does not package an installer or test real mail accounts. [Continuous integration](docs/ci.md) lists every check and its npm script.

Read the [contribution guide](CONTRIBUTING.md), [security policy](SECURITY.md) and [threat model](docs/threat-model.md).

## License

Albarque contributors. Licensed under the [GNU Affero General Public License, version 3 only](LICENSE). See [third-party notices](third-party-notices/) for bundled components.
