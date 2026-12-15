# Product license status

**Product:** Markdown Workspace  
**Source license** · Apache-2.0

Markdown Workspace application source is licensed under the Apache License 2.0.
The complete, unmodified license text is in the repository root:
[`LICENSE`](../../LICENSE). Copyright 2026 Aleksandr Safiullin.

## What this means

- The application source is offered under Apache-2.0, including permission to
  modify and redistribute it under that license’s terms.
- `NOTICE` contains the application copyright notice.
- The official About surface may identify the author, but forks may remove or
  modify that promotional UI; it is not an Apache-2.0 condition.
- Third-party open-source components retain their own licenses and required
  notices in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
- Bundled and marketing assets are included only when their provenance and
  redistribution rights have been reviewed by the project owner.

## Downloads

The [installation guide](../user/install.md) lists packages and signing details.
The first beta includes a signed and notarized macOS app for Apple silicon
and an unsigned Windows x64 installer. Beta updates are manual.

## Metadata

- `package.json` declares `license: "Apache-2.0"`.
- `src-tauri/Cargo.toml` declares `license = "Apache-2.0"`.
- `src-tauri/tauri.conf.json` declares `bundle.license` and
  `bundle.licenseFile` and uses `Copyright 2026 Aleksandr Safiullin`.
