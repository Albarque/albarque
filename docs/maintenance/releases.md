# Source preview

This repository has no publishing workflow or signed installers. The local build described in the [README](../../README.md) is for development. Only the owner starts release and build workflows. Review the exact command, target, version, update channel and signing configuration with the owner before dispatch.

## Validate a release candidate

1. Add the release to [release-schema-checkpoints.json](../../db/release-schema-checkpoints.json) with the newest migration it includes, so later releases are tested for upgrades from it.
2. Ask the owner to start **Release validation** in Actions for the commit, with `gh workflow run release-validation.yml --ref <branch-or-tag>`. Leave **attest** off for a trial run; turning it on records build provenance in the public Sigstore transparency log.
3. Check that every job passed. The run's artifacts hold the Windows and Linux packages, `SHA256SUMS` files and CycloneDX and SPDX SBOMs. The workflow publishes nothing and creates no tag or release.

`npm run check:release` runs the same checks locally and writes the checksums and SBOMs to `dist-desktop/release-files/`.
