# License and advisory policy

**Product:** Markdown Workspace  
**Last updated:** 2026-08-12  
**Related:** supply-chain validation; `scripts/audit-licenses.mjs`

## Product license (root)

The application source is licensed under **Apache-2.0**. The unmodified root
license is [`LICENSE`](../../LICENSE), the application copyright is in
[`NOTICE`](../../NOTICE), and the product/third-party boundary is documented in
[`PRODUCT_LICENSE.md`](../legal/PRODUCT_LICENSE.md).

This source-license declaration does not claim a published repository, release,
notarized binary, Windows signature, live updater, or production readiness.
Those remain separate release gates.

Third-party dependency attribution is separate and required: [`docs/legal/THIRD_PARTY_NOTICES.md`](../legal/THIRD_PARTY_NOTICES.md).

## Allowed dependency licenses

A dependency license string is **allowed** when every SPDX expression alternative / conjunction component is in this set (case-insensitive; `OR` / `AND` / `/` / `WITH` handled by the auditor):

| SPDX id | Notes |
|---|---|
| `MIT` | |
| `Apache-2.0` | Including `Apache-2.0 WITH LLVM-exception` |
| `BSD-2-Clause` | |
| `BSD-3-Clause` | |
| `ISC` | |
| `0BSD` | |
| `Unlicense` | |
| `CC0-1.0` | |
| `MIT-0` | |
| `Zlib` | |
| `MPL-2.0` | Weak copyleft — source of modified MPL files only |
| `Unicode-3.0` | Unicode data / algorithms |
| `BlueOak-1.0.0` | |
| `BSL-1.0` | Boost Software License 1.0 (**not** BUSL / Business Source) |
| `CDLA-Permissive-2.0` | Community Data License Agreement — Permissive |

Multi-license expressions such as `MIT OR Apache-2.0` or `(MPL-2.0 OR Apache-2.0)` are allowed when **at least one** `OR` branch is fully allowed (and every `AND` / `WITH` component on that branch is allowed).

## Disallowed licenses (fail gate)

Any of the following (alone or as the only viable branch) **fails validation**:

- Strong copyleft: `GPL-2.0`, `GPL-3.0`, `AGPL-3.0`, `LGPL-*` used as the sole license without an allowed alternative
- `SSPL-*`, `BUSL-*`, Commons Clause, `CPAL-*`, `OSL-*`, `EPL-*` (review required — currently fail)
- Proprietary / commercial-only without an owner waiver recorded in this file
- Missing / `Unknown` / empty license **unless** listed under [Metadata exceptions](#metadata-exceptions)

## Metadata exceptions

These packages ship without a machine-readable `license` field (or report `Unknown` via `pnpm licenses`) but have been reviewed manually:

| Package | Reviewed as | Evidence |
|---|---|---|
| `khroma@2.1.0` | MIT | Upstream `license` file (MIT) in package tarball |
| `remark-footnotes@5.0.0` | MIT (deprecated; prefer `remark-gfm`) | Unified/remark lineage; no conflicting LICENSE; tracked for future removal |

Add new exceptions only with package@version, SPDX conclusion, and evidence path. Exceptions are production-scope (`--prod`) only.

## Advisory fail gates

| Gate | Command | Validation behavior |
|---|---|---|
| JS production advisories | `pnpm audit --prod --audit-level=moderate` | **Fail** |
| JS full tree advisories | `pnpm audit --audit-level=moderate` | Reported; development-only findings require review |
| License policy | `pnpm audit:licenses` | **Fail** |
| Rust licenses | Included in `pnpm audit:licenses` via `cargo metadata` | **Fail** |
| Lockfile integrity | `pnpm install --frozen-lockfile` | **Fail** |

Optional: install [`cargo-deny`](https://github.com/EmbarkStudios/cargo-deny) and run `cargo deny check` locally; `deny.toml` mirrors this policy when present.

## SBOM and notices

| Artifact | Format | Path / command |
|---|---|---|
| SBOM | CycloneDX 1.5 JSON | `pnpm sbom` → `artifacts/sbom/` |
| Notices | Human-readable Markdown | `pnpm notices` → `docs/legal/THIRD_PARTY_NOTICES.md` (+ `public/` copy) |

Attach SBOM + notices to GitHub Releases. Regenerate before every release candidate.

## Network endpoints (release compliance)

Documented allowed outbound hosts for signed updates (native updater plugin; not WebView `fetch`):

| Host | Purpose |
|---|---|
| `github.com` | Update manifest (`latest.json`) |
| `objects.githubusercontent.com` | Release asset download |
| `release-assets.githubusercontent.com` | Release asset download |

See `src/domain/updates/updater-policy.ts` and `src-tauri/tauri.conf.json` → `plugins.updater.endpoints`.

## Capabilities review

Main window (`src-tauri/capabilities/default.json`): `core:*` defaults, `core:window:allow-destroy` (main window self-quit only), dialog, clipboard image write, `updater:default`, `process:allow-restart`, `process:allow-exit` (main window self-quit only), and `allow-app-commands` (narrow custom IPC). No broad filesystem capability. Path-scoped commands enforce authorization in Rust. Do not add `core:window:allow-close` or `process:default`.
