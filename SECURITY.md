# Security policy

Albarque is the public reporting entry point for Albarque Open and the official Albarque desktop app, including bundled Alba features, installers, and updates. Report here even if you are unsure which component is affected.

## Reporting a vulnerability

Email [security@albarque.com](mailto:security@albarque.com) privately. Keep vulnerability details out of public issues and pull requests.

Include the affected edition, installed version or source revision, operating system, and the impact you observed. Describe the expected and observed behavior and include steps using synthetic data if you can reproduce the issue safely. Share only redacted logs or screenshots. Omit private messages, workspace data, local profiles, credentials, and tokens.

We may ask for more information to assess the report and will coordinate disclosure through the private reporting thread. If you have a disclosure deadline, include it in your report.

## Secrets

If you find a credential in this repository or its history, report it privately in the same way. Don't post it anywhere. Maintainers rotate exposed credentials first and then remove them; [security scanning](docs/security-scanning.md#when-gitleaks-finds-a-secret) describes how CI handles them.

## Versions

We prioritize fixes for the [latest official desktop release](https://github.com/Albarque/albarque/releases/latest) and the current Albarque Open source on `main`. Reports about older versions are welcome. Include the exact version or commit where you observed the issue.
