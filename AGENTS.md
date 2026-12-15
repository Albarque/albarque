# Albarque repository instructions

## Git commit identity

Always use `SYU8384` as the commit name and `62822461+SYU8384@users.noreply.github.com` as the commit email in this repository. Verify the author and committer identity before committing.

## Threat Model Maintenance

When implementing or reviewing changes that affect security, read
[the threat model](docs/threat-model.md). Check for new threats, attack surfaces,
trust boundaries, and sensitive data flows.

- Update the threat model in the same PR when security-relevant architecture,
  functionality, or assumptions change. Leave it untouched for unrelated changes.
- Document new threats, implemented mitigations, and residual risks. Verify
  mitigations against the code and label planned controls as planned.
- Preserve existing security requirements. Explicitly justify any removal.
- Keep credentials, secrets, and private user data out of the threat model.

## Feature registry and Help

Before completing a feature addition, change or removal, follow [registry and Help maintenance](docs/feature-registry/README.md). Update the affected records and localized Help guides in the implementation commit, including local-only work. Preserve retired IDs, run `npm run check:feature-registry`, and report the affected IDs or the reason no guide changes were needed.

## Merging pull requests

Follow the [merge instructions](CONTRIBUTING.md#merging-pull-requests) when
deciding when to update a pull request branch.

## Assistant context

For each new feature or extension, follow [the context contract](docs/manager-context.md).
Register searchable, authorized evidence or document why the feature has none.
Keep permissions and writes separate from discovery. Test revocation and owner isolation.
Do not hardcode subject-specific suggestions.

## Releases

To build and release a new version, follow the runbook at the top of
[docs/maintenance/releases.md](docs/maintenance/releases.md). It covers the
checks, how to choose the version number, and what to do after the run. Only
the owner starts release and build workflow runs: prepare everything, then ask
them to approve the exact command before anything is dispatched.
