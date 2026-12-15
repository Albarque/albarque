# Desktop source preview threat model

The desktop shell, embedded server and local workspace run under one operating system account. The profile may contain mail, calendar entries, personal notes, files and provider credentials. Keep it private and separate from other installations. A process with the same user's privileges can access local resources.

## Boundaries and controls

- The desktop shell starts the app server with a per-launch secret. Preserve the request checks and the limited browser callbacks for account setup in [app-server.mjs](../desktop/app-server.mjs). Keep the local server off shared networks.
- Provider account connections and mail delivery cross the machine boundary. Configure registrations locally. Sending a message discloses its contents to recipients and mail providers. Treat remote messages, documents and embedded content as untrusted.
- The local database contains user data. The writer reservation protects against concurrent opens during migration. Backups and exports can also contain private data. A separate default profile reduces accidental reuse across installations.
- Manual project linking reads selected sources in the owner's scope and submits their versions when saving. Reject missing or changed sources. Extension previews recheck the active installation, lock, permission revision and entry visibility.
- The source build excludes assistant inference and automatic discovery. The background drain handles mail sync and queued sends. Stored compatibility fields and UI labels do not enable a model. Reassess external data flows, consent and revocation before introducing any background reader.

## Pull request reviews

A write-authorized contributor can request a Claude review of an open, ready pull request from this repository by commenting `@claude review`. The workflow passes the public diff and source to Anthropic. It uses the repository’s Claude OAuth secret and pins the actions it runs. The default branch stays at the workflow root, and the pull request checkout is read as review input with shell and edit tools disabled. Claude can post inline findings. Keep sensitive data out of pull requests. A malicious change can still try to influence the automated review, and a compromised action could misuse its job credentials.

## Residual risk

A compromised host, malicious dependency or lost backup can expose the workspace. The source preview has no signed distribution channel. Review dependencies and use synthetic accounts and a fresh profile for evaluation. Browser tests exercise a subset of local workflows and do not verify remote providers or a packaged desktop installation.

The unpacked manual build has its own application identity. Its builder disables publishing and excludes local OAuth registrations and generated provider configuration. CI checks that the packaged application does not include an update feed. Only use trusted checkouts and dependencies when packaging the app.
