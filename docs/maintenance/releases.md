# Source preview

This repository has no publishing workflow or signed installers. The local build described in the [README](../../README.md) is for development. Only the owner starts release and build workflows. Review the exact command, target, version, update channel and signing configuration with the owner before dispatch.

## Validate a release candidate

1. Add the release to [release-schema-checkpoints.json](../../db/release-schema-checkpoints.json) with the newest migration it includes, so later releases are tested for upgrades from it.
2. Ask the owner to start **Release validation** in Actions for the commit, with `gh workflow run release-validation.yml --ref <branch-or-tag>`. Leave **attest** off for a trial run; turning it on records build provenance in the public Sigstore transparency log.
3. Check that every job passed. The run's artifacts hold the Windows and Linux packages, `SHA256SUMS` files and CycloneDX and SPDX SBOMs. The workflow publishes nothing and creates no tag or release.

`npm run check:release` runs the same checks locally and writes the checksums and SBOMs to `dist-desktop/release-files/`.

## Update channels and distribution

The desktop app's updater lives in [desktop/updates.mjs](../../desktop/updates.mjs) and how a copy was installed in [desktop/distribution.mjs](../../desktop/distribution.mjs). These rules hold for any packaged build of this source.

| Channel | Version form | GitHub release | Update file names |
| --- | --- | --- | --- |
| Stable | `0.2.2` | Full release, marked latest | `latest.yml`, `latest-mac.yml`, `latest-linux.yml`, plus the same files named `beta*.yml` so Preview copies can move to it |
| Preview | `0.2.2-beta.1` | Pre-release, never marked latest | `beta.yml`, `beta-mac.yml`, `beta-linux.yml` |
| Dev | `0.2.2-dev.1` | Pre-release, never marked latest | `dev.yml`, `dev-mac.yml`, `dev-linux.yml` |

- A copy follows the channel its version came from until the user picks another in Settings > App. Stable reads only GitHub's latest release, so it never sees a pre-release. Preview takes the newest preview or stable release. Dev takes the newest development build, or the latest stable release when no development build is newer than the installed copy, so a Dev copy also gets stable fixes.
- Switching channels never installs an older version (`allowDowngrade` stays off). A copy that leaves Dev or Preview keeps its version until the chosen channel has a newer one, so its local database is never opened by an older app.
- A version can't reach the wrong channel by name alone: the updater ignores a download whose version belongs to another channel. Preview and Dev also accept stable versions.
- The Linux AppImage installs an update only when its metadata carries a valid Ed25519 signature from the release key. A Windows build that names its publisher in `app-update.yml` accepts only installers signed by that publisher, and macOS accepts an update only when it is signed by the same Developer ID as the installed app, so a signed copy never silently moves to an unsigned build.
- A copy installed from the Microsoft Store (an MSIX/AppX package) never runs the app's updater. Settings > App says the Store keeps it up to date, and Windows manages start-at-login for packaged apps. Store packages carry no GitHub update feed.
- Portable test builds (`0.2.2-test.7`), copies started with a profile, source checkouts and Linux `.deb` installs don't update themselves.
- Settings > App lists Stable and Preview. Click the version number there seven times to show Dev. A copy that follows Dev or runs a development build always lists it. This only keeps Dev out of the way: its builds are still public pre-releases on GitHub.
