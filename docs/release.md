# Release engineering

**Product:** Markdown Workspace  
**Last updated:** 2026-08-17
**Status:** Release engineering reference for the beta candidate. Signing, native qualification, and a live update feed are release-specific and must not be inferred from source availability.

Companions: [`docs/development.md`](development.md), [`CONTRIBUTING.md`](../CONTRIBUTING.md), [`docs/public/KNOWN_LIMITATIONS.md`](public/KNOWN_LIMITATIONS.md).

## End-to-end release path

```text
local: bump triad → pnpm release:build on the target platform →
checksums → supply-chain (SBOM + notices) → updater latest.json (if signed) →
optional: attach artifacts to a GitHub Release by hand → smoke → publish
```

The public repository includes a read-only validation workflow for pull requests and source-build checks. It does not publish releases, sign artifacts, or expose signing secrets; release publication remains a manual owner-controlled step.

## Commands

| Command | Purpose |
|---|---|
| `pnpm check:versions` | Triad: `package.json` = `tauri.conf.json` = `Cargo.toml` |
| `pnpm bump:version 0.1.0-beta.1` | Coordinated triad bump immediately before the first beta tag |
| `pnpm release:build` | `tauri build` with unsigned / optional-signing fallbacks |
| `pnpm release:checksums` | SHA-256 for bundle installers / updater archives |
| `pnpm release:updater-manifest` | Write `latest.json` when `.sig` artifacts exist |
| `pnpm tauri:build` | Local package using `src-tauri/tauri.local.toml`, without signed update artifacts |
| `pnpm supply-chain` | `audit:licenses` + `audit:deps:prod` + `sbom` + `notices` |
| `pnpm sbom` / `pnpm notices` | CycloneDX → `artifacts/sbom/`; notices → `docs/legal/` + `public/` |

`pnpm release:build` is a release-candidate command and fails closed unless both
metadata variables are supplied explicitly: `MW_GIT_COMMIT` must be a reviewed
7–40 character hexadecimal public commit, and `MW_UPDATE_CHANNEL` must be exactly
`beta` or `stable` and match the package version. A `0.1.0-beta.N` package
requires `beta`; a stable non-prerelease package requires `stable`; unsupported
prerelease labels are rejected. Do not derive the commit from a private dirty
checkout or invent a future public hash. For example, after the clean public
snapshot exists:

```bash
MW_GIT_COMMIT=<explicit-public-commit> MW_UPDATE_CHANNEL=beta pnpm release:build -- --target aarch64-apple-darwin
```

For a developer package, use `pnpm tauri:build`. On macOS, `pnpm tauri:build --bundles app` produces only the app bundle. The release command keeps its own metadata and signing requirements.

## Manual beta installers

Beta builds use manual installation. They omit the stable updater plugin and hide its controls even if a profile previously opted into background checks. No beta feed is published. Use the exact source commit for `MW_GIT_COMMIT` and set `MW_UPDATE_CHANNEL=beta` for both builds.

The native macOS bundle configuration defines the window, background and positions. For headless packaging, build the app alone and encode Finder metadata directly. Use an isolated Python environment with `dmgbuild==2.0.0`. Run these commands at the repository root with the Developer ID Application identity in `APPLE_SIGNING_IDENTITY` and the desired full paths in `APP` and `DMG`.

```sh
pnpm release:build --bundles app
codesign --verify --deep --strict "$APP"
codesign --display --verbose=4 "$APP"
dmgbuild -s scripts/dmg-settings.py -D "app=$APP" "Markdown Workspace" "$DMG"
codesign --sign "$APPLE_SIGNING_IDENTITY" --identifier pro.safiullin.markdownworkspace.dmg --timestamp "$DMG"
codesign --verify --strict "$DMG"
hdiutil verify "$DMG"
```

Mount the image read-only and verify the Finder layout, alias and signed payload. Avoid setting extension flags directly on the signed app. Close the mounted volume after the checks.

```sh
diskutil image attach --readOnly "$DMG"
python scripts/check-macos-dmg.py "/Volumes/Markdown Workspace"
xcrun stapler validate "/Volumes/Markdown Workspace/Markdown Workspace.app"
spctl --assess --type execute --verbose=4 "/Volumes/Markdown Workspace/Markdown Workspace.app"
diskutil eject "/Volumes/Markdown Workspace"
xcrun stapler validate "$DMG"
spctl --assess --type open --context context:primary-signature --verbose=4 "$DMG"
```

Check the authority, hardened runtime, team and timestamp in the app signature. For public distribution, obtain and staple the app ticket before packaging and the disk image ticket after signing. Verify the stapled, mounted copy and Gatekeeper before hashing the final bytes. To regenerate the backgrounds on macOS, run `swift scripts/render-dmg.swift` from the repository root.

For a Windows x64 beta build from macOS, install the x64 MSVC Rust target, LLVM, lld, NSIS and cargo-xwin. Run `pnpm release:build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis`. Record Authenticode status separately. Emulation on ARM and cross-compilation do not establish native x64 qualification.

### Windows signing and verification

For a signed release, set `MW_REQUIRE_WINDOWS_SIGNING=1` and select exactly one provider below. The build wrapper checks configuration. Verify the publisher independently on Windows before claiming a signed build.

- On Windows, set `WINDOWS_CERTIFICATE_THUMBPRINT` to the 40 hexadecimal characters identifying the code signing certificate in the user's store. Keep the private key in the provider's protected device or cloud service. The native path requests SHA-256 and RFC 3161 timestamps. `WINDOWS_TIMESTAMP_URL` can select a public timestamp endpoint.
- For cross-builds, set `MW_WINDOWS_SIGNER` to the absolute path of a trusted executable outside the checkout. The executable receives one path per invocation, including NSIS plugins and the temporary uninstaller. It must sign in place with SHA-256, request an RFC 3161 timestamp, verify the result and exit nonzero on failure. Keep credentials in the provider's secure client. A clean build directory prevents reuse of previous signed inputs.

Use the publisher name confirmed by the issuer. For a fixed certificate, also pass `-Thumbprint $expectedThumbprint` to both checks. Verify the downloaded installer before running it on a clean Windows guest. After installation check the exact installed payload and uninstaller together with that same installer.

```powershell
.\scripts\verify-windows-signatures.ps1 -InstallerOnly -Installer $setup -Publisher $publisher
.\scripts\verify-windows-signatures.ps1 -Installer $setup -Application $app -Uninstaller $uninstall -Publisher $publisher
```

Both checks must succeed with the normal Windows trust store. Save the JSON receipts and compare SHA-256 digests with the packaged files. A new publisher or download can still trigger a SmartScreen warning. Keep unsigned builds restricted to internal tests.

## Version / tags

1. Keep the version triad aligned and use a beta version for the first public candidate.
2. The first public candidate is **`0.1.0-beta.1`** → tag **`v0.1.0-beta.1`**.
3. Bump immediately before tagging:
   ```bash
   pnpm bump:version 0.1.0-beta.1
   pnpm check:versions
   git commit -am "chore: bump version to 0.1.0-beta.1"
   git tag v0.1.0-beta.1
   git push origin HEAD --tags
   ```
4. Tags do **not** trigger automation. Build the advertised macOS artifact locally with `pnpm release:build`. Attach it to a GitHub Release only after signing, notarization, and native smoke pass. The first Windows beta ships as an explicitly unsigned x64 installer. Verify package hashes, installation, editing, saving and removal on Windows. Describe the test environment and any untested configurations.

## Unsigned vs signed

| Platform | Without secrets | With secrets |
|---|---|---|
| macOS | Ad-hoc (`signingIdentity: "-"`) + entitlements/hardenedRuntime configured | Developer ID via `APPLE_*`; notarize+staple when notary creds present |
| Windows | Unsigned x64 beta, with a visible publisher warning in the release notes | Verify Authenticode signature, timestamp and installed payload before claiming a signed release |
| Updater | `release:build` disables `createUpdaterArtifacts` | Set `TAURI_SIGNING_PRIVATE_KEY` → `.sig` + `latest.json` |

**Never commit** certificates, notarization credentials, or updater private keys. Keep them in protected host storage outside the source tree.

## Secret inventory (names only — never values)

| Secret name | Purpose |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | Updater artifact signing |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Optional encrypted key password |
| `APPLE_CERTIFICATE` / `APPLE_CERTIFICATE_PASSWORD` / `APPLE_SIGNING_IDENTITY` | macOS code sign |
| `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` | Notarization (Apple ID path) |
| `APPLE_API_KEY` / `APPLE_API_ISSUER` / `APPLE_API_KEY_CONTENT` (or `APPLE_API_KEY_PATH`) | Notarization (API key path) |
| `WINDOWS_CERTIFICATE_THUMBPRINT` | Native Windows certificate identifier |
| `MW_WINDOWS_SIGNER` | External signing executable path for the selected provider |

Signing secrets stay on the build machine in protected storage outside the source tree. GitHub is code hosting only; there is no automated release-secret path. Rotation requires shipping a build with the new updater public key before signing subsequent updates with its matching private key. Losing the private key ends the update chain for installed clients.

## Update feed

| Item | Value |
|---|---|
| Prod endpoint (conf) | `https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/latest/download/latest.json` (future; do not promise a live feed before publication) |
| Manifest asset base | `MW_RELEASE_BASE_URL` may override the generated artifact base only when it exactly matches this repository and release tag; other hosts/paths fail closed |
| Tooling env | `MW_RELEASE_TAG` (optional explicit tag); `MW_RELEASE_BASE_URL` (strictly validated asset base); `MW_UPDATER_NOTES` (manifest body) |
| Allowlisted hosts | `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com` |
| CSP | Updater HTTP is native Rust — do not broaden WebView `connect-src` casually |

Policy: `src/domain/updates/updater-policy.ts`. The feed is optional until a signed public manifest is published.

## SBOM and license gates

```bash
pnpm audit:licenses      # hard fail
pnpm audit:deps:prod     # hard fail (Moderate+)
pnpm sbom                # CycloneDX 1.5 → artifacts/sbom/
pnpm notices             # docs/legal/THIRD_PARTY_NOTICES.md
```

Attach `artifacts/sbom/cyclonedx-merged.json` + `docs/legal/THIRD_PARTY_NOTICES.md` to a GitHub Release only when publishing an installer. Product SPDX is Apache-2.0 — [`docs/legal/PRODUCT_LICENSE.md`](legal/PRODUCT_LICENSE.md). Policy: [`docs/policies/license-policy.md`](policies/license-policy.md).

## Automation status (validation only)

The public `.github/workflows/validate.yml` workflow runs the portable validation, dependency, and source-build checks. It has read-only permissions and no release or signing path. Run `pnpm validate` / `pnpm release:build` locally when preparing a release.

## Rollback

1. Convert the bad GitHub Release to draft or delete bad assets; keep checksum records.
2. Restore prior `latest.json` / prior signed artifacts so clients are not offered the bad version. **Never** ship an update that skips signature verification.
3. Communicate affected versions and upgrade path (data-safety impact is usually none if only the binary is bad).
4. Do **not** revoke users’ local documents.
5. Compromised signing key → stop signing; rotate pubkey in a new build; burn the old private key (credentials inventory).

## Incident response (high level)

| Class | First actions |
|---|---|
| Bad updater signature / feed compromise | Pull feed assets; rotate keys; ship fixed build with new pubkey if needed |
| Path traversal / data-loss bug | Patch atomic I/O; notify with recovery steps |
| XSS / sanitizer bypass | Patch rehype schema; add fixture under `test/fixtures/export/`; Security Reviewer |
| Prod dependency Moderate+ | `pnpm audit:deps:prod` fail → upgrade; regenerate SBOM/notices |
| Signing cert theft | Revoke at CA / Apple / Windows; rotate; rebuild |

## Architecture pointer

Layer boundaries and IPC trust: [`docs/development.md`](development.md), [`docs/architecture/system-overview.md`](architecture/system-overview.md), and [`threat-model.md`](architecture/threat-model.md). Capabilities: `src-tauri/capabilities/default.json`.

## Release checklist

- State the exact platform and signing state for every installer.
- Publish checksums and third-party notices with installers.
- Verify that the signed update manifest, public key, and rollback plan agree before enabling update checks.
- Keep private credentials and signing material on the build machine; never commit them.
