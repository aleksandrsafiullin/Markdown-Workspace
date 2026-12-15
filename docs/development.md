# Development Guide

**Product:** Markdown Workspace  
**Last updated:** 2026-08-17
**Package manager:** **pnpm only** (never create npm/yarn lockfiles)

Release / signing / rollback: [`docs/release.md`](release.md). User docs: [`docs/user/`](user/). Public scope: [`docs/public/`](public/). Architecture: [`docs/architecture/system-overview.md`](architecture/system-overview.md) and [`threat-model.md`](architecture/threat-model.md).

## Prerequisites

| Tool | Version | Install |
|---|---|---|
| Node.js | **24.x** LTS (`engines.node`) | [nodejs.org](https://nodejs.org/) or nvm |
| pnpm | **10.33.2** (`packageManager`) | `corepack enable && corepack prepare pnpm@10.33.2 --activate` |
| Rust | stable (`rust-toolchain.toml`) + `rustfmt`, `clippy` | [rustup.rs](https://rustup.rs/) |
| Tauri CLI | via `@tauri-apps/cli` in devDependencies | `pnpm tauri` (do not invent a global-only workflow) |

### macOS

- Xcode Command Line Tools: `xcode-select --install`
- WebKit is system-provided

### Windows 10/11

- [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
- [WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (usually preinstalled on Windows 11)
- x64 toolchain

## Clean checkout setup

```bash
git clone https://github.com/aleksandrsafiullin/Markdown-Workspace.git
cd Markdown-Workspace
corepack enable
pnpm install --frozen-lockfile
pnpm tauri:dev        # desktop shell (authoritative for native behavior)
```

Frontend-only (no native I/O / dialogs / updater):

```bash
pnpm dev
```

Label evidence as **browser** (`pnpm dev`) vs **native** (`pnpm tauri:dev` / packaged app).

## Architecture (pointer)

| Layer | Path | Rule |
|---|---|---|
| Domain | `src/domain/` | Pure; no React / Tauri / FS |
| Application | `src/application/` | Use cases + ports; depends on domain |
| Infrastructure | `src/infrastructure/` | Tauri adapters, i18n, persistence |
| UI | `src/features/`, `src/components/` | Presentation; no raw FS |
| Native | `src-tauri/` | Privileged I/O, path auth, watchers, search, recovery |

IPC is a trust boundary — validate in Rust. Details: the [system overview](architecture/system-overview.md), [threat model](architecture/threat-model.md), and [data-safety guide](user/data-safety-and-recovery.md).

## Commands (`package.json`)

| Command | Purpose |
|---|---|
| `pnpm tauri:dev` | Desktop app |
| `pnpm tauri:build` | Local native packages without updater artifacts |
| `pnpm release:build` | Release build with unsigned / optional-signing fallbacks |
| `pnpm release:checksums` | SHA-256 for release artifacts |
| `pnpm release:updater-manifest` | `latest.json` when `.sig` present |
| `pnpm bump:version` | Coordinated triad bump (tag time only) |
| `pnpm dev` / `pnpm build` | Vite only |
| `pnpm validate` | Aggregate PR gate (format, lint, typecheck, tests, Rust, build, contracts) |
| `pnpm validate:full` | Portable validate + implemented a11y/security/performance/integration layers; native packaged desktop E2E remains manual/pending |
| `pnpm format` / `pnpm format:check` | Prettier |
| `pnpm lint` / `pnpm lint:i18n` | ESLint + key and parameter parity across six languages |
| `pnpm check:versions` | package / Tauri / Cargo version triad |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | Vitest unit/component |
| `pnpm test:contracts` | IPC / contract tests |
| `pnpm test:integration` | Vitest integration fakes under `test/integration` (not native desktop E2E) |
| `pnpm test:a11y` | a11y-focused vitest |
| `pnpm test:security` | Malicious Markdown/export security fixtures |
| `pnpm test:performance` | Local outline/large-file performance smoke tests |
| `pnpm test:rust` / `pnpm lint:rust` | Cargo test / fmt+clippy `-D warnings` |
| `pnpm audit:deps` | Full tree advisories (high+) |
| `pnpm audit:deps:prod` | Production advisories (Moderate+) — local hard gate |
| `pnpm audit:rust` | RustSec advisory scan for `src-tauri/Cargo.lock` |
| `pnpm audit:licenses` | License policy fail gate |
| `pnpm sbom` | CycloneDX SBOM → `artifacts/sbom/` |
| `pnpm notices` | Third-party notices → `docs/legal/` + `public/` |
| `pnpm supply-chain` | licenses + prod audit + sbom + notices |
Release-candidate builds require explicit `MW_GIT_COMMIT` (reviewed public
7–40-character hexadecimal commit) and `MW_UPDATE_CHANNEL=beta` or `stable`,
matching the package version: `0.1.0-beta.N` requires `beta`, while a stable
non-prerelease version requires `stable`. Unsupported prerelease labels are
rejected before Tauri starts. Use `pnpm tauri:build` for an ad-hoc
local package that is not a release candidate. Never derive release metadata
from a private dirty checkout.


## Tests and fixtures

| Kind | Location / command | Evidence label |
|---|---|---|
| Unit / component | `pnpm test` (`src/**/*.test.*`) | browser/jsdom unless noted |
| Contracts | `pnpm test:contracts` (`test/contracts`) | boundary |
| Integration | `pnpm test:integration` (`test/integration`) | browser/jsdom Vitest fakes; not native desktop E2E |
| a11y | `pnpm test:a11y` | jsdom |
| Rust | `pnpm test:rust` | native |
| Malicious / export corpus | `test/fixtures/export/` (e.g. `malicious.md`) | security fixtures |
| Manual desktop | packaged-app smoke notes supplied with the release | native |

## Architecture decisions

Architecture and security decisions are summarized in the public system overview,
threat model, and release documentation. Keep implementation-specific design
notes close to the code and update those public summaries when a boundary changes.

## Secret scanning

- Never commit `.env`, private keys, certificates, notarization passwords.
- Keep updater private keys and signing credentials outside the repository in protected host storage.
- GitHub hosts source code; signing secrets stay on the release build machine and never belong in Git or documentation.

## License / SBOM

- Product: [`LICENSE`](../LICENSE) and [`docs/legal/PRODUCT_LICENSE.md`](legal/PRODUCT_LICENSE.md) — Apache-2.0; third-party licenses remain separate.
- Policy: [`docs/policies/license-policy.md`](policies/license-policy.md).
- Notices: [`docs/legal/THIRD_PARTY_NOTICES.md`](legal/THIRD_PARTY_NOTICES.md) (`pnpm notices`).
- Optional local Rust mirror: `cargo deny check` with `src-tauri/deny.toml` if `cargo-deny` is installed.

## Branch protection

The public `.github/workflows/validate.yml` workflow runs read-only validation and source-build checks. Require its `validate` status check on `main` after the public repository is created; release publication remains manual.
