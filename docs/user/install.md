# Install the beta

The [0.1.0-beta.1 release](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/tag/v0.1.0-beta.1) includes the installers and `SHA256SUMS.txt`. Compare the SHA-256 digest of your download with its entry. Try the beta on a copy of a document first.

## macOS

1. Download the [Apple silicon disk image](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-macOS-arm64.dmg) for macOS 13 or later.
2. Open the DMG and drag **Markdown Workspace** to Applications. Both the app and the image are signed with Developer ID and notarized by Apple.
3. Launch the app and open a Markdown file. If Gatekeeper blocks the app, verify your download source and checksum. Keep system protection enabled.

## Windows

The [Windows x64 installer](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-Windows-x64-setup.exe) is **unsigned**. Windows may show an unknown publisher warning or prevent execution. Keep system protection enabled. If Windows permits the installer to run, open the EXE and follow its prompts.

To check the file in your downloads folder, run `Get-FileHash -Algorithm SHA256 .\Markdown-Workspace-Windows-x64-setup.exe` in PowerShell. A checksum verifies the bytes. It does not identify the publisher.

[Getting started](getting-started.md) · [Updates](updates.md)

## Run from source (development)

Build the desktop app from a clean checkout.

**Requirements:** Node.js 24.x LTS · pnpm 10.33.2 (Corepack) · Rust stable · macOS or Windows 10/11. Details: [docs/development.md](../development.md).

```bash
git clone https://github.com/aleksandrsafiullin/Markdown-Workspace.git
cd Markdown-Workspace
corepack enable
pnpm install
pnpm tauri:dev
```

| Command | What you get |
|---|---|
| `pnpm tauri:dev` | Full desktop app (native dialogs, filesystem, updater plumbing) — preferred |
| `pnpm dev` | Vite UI only in the browser — no native I/O / Open Folder / updater |

Validate before contributing:

```bash
pnpm validate
```

## After install

Continue with [Getting started](getting-started.md). For privacy and local data locations, see [Privacy](privacy.md).
