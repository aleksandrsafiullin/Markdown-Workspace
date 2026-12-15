# Contributing to Markdown Workspace

Thank you for helping improve Markdown Workspace. Contributions should keep the application local-first, safe for user files, and understandable to both English- and Russian-speaking users.

## Before you start

Please read the [public project scope](docs/public/PROJECT_SCOPE.md), [known limitations](docs/public/KNOWN_LIMITATIONS.md), and [security policy](SECURITY.md). For a substantial change, open an issue first so the intended behavior and scope are clear.

## Development setup

Requirements: Node.js 24.x, pnpm 10.33.2 via Corepack, and stable Rust with `rustfmt` and `clippy`. macOS requires Xcode Command Line Tools; Windows requires the Microsoft C++ Build Tools and WebView2 runtime.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm tauri:dev
```

`pnpm dev` is frontend-only browser mode; it is not evidence for native dialogs, filesystem access, watchers, path authorization, or updater behavior.

## Architecture rules

- `src/domain/` contains pure types and state machines; it must not depend on React, Tauri, or filesystem APIs.
- `src/application/` contains use cases and ports.
- `src/infrastructure/` contains Tauri adapters, persistence, and localization.
- `src/features/` and `src/components/` contain UI; they must not perform raw filesystem access.
- `src-tauri/` owns privileged I/O, path authorization, watchers, search, and recovery.

Treat IPC as a trust boundary. User files are sacred: preserve atomic writes, fingerprint checks, conflict handling, recovery isolation, and canonical path containment. Markdown is untrusted input and must be sanitized before DOM insertion.

## Validation

Run targeted tests first, then the broadest checks justified by the change:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:security
pnpm test:rust
pnpm validate
```

`pnpm dev` browser evidence and `pnpm tauri:dev`/packaged native evidence must be labeled separately. Native packaged desktop E2E is not implied by the Vitest integration suite.

## Pull requests

Keep a pull request focused. Describe the user-visible behavior, affected platforms, tests run, and any manual/native checks that remain. Update English and Russian user-facing copy together. Do not claim Formal GA, signing, notarization, Windows installer support, or a live updater without corresponding evidence.

## Safety and privacy rules

- Never commit secrets, certificates, private keys, `.env` files, personal paths, or real user documents.
- Use synthetic fixtures for tests and issue reports.
- Do not add telemetry, accounts, cloud sync, or proprietary document storage without an explicit product decision.
- Preserve unrelated work in the checkout and avoid generated build output in commits.

## Licensing

Markdown Workspace is licensed under Apache-2.0. By submitting a contribution, you agree that the contribution is licensed under Apache-2.0 under the terms of the repository's `LICENSE` and `NOTICE` files. No copyright assignment or separate CLA is required for this project at present.
