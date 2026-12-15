# Known limitations

Markdown Workspace is a public beta. Keep backups of important files.

| Area | Current limitation |
|---|---|
| Release status | [Beta 0.1.0-beta.1](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/tag/v0.1.0-beta.1) provides manual installers and checksums. |
| macOS binary | Apple silicon only, macOS 13 or newer. Both app and DMG are signed and notarized. |
| Windows binary | The x64 installer is unsigned. Windows may warn or block it. Testing used Windows 11 on Arm with x64 emulation. Native x64 hardware, Windows 10 and upgrades remain unverified. |
| Updates | Install each beta manually. Automatic checks are disabled and there is no beta update feed. |
| Browser mode | `pnpm dev` runs the frontend only. Native dialogs, filesystem access, watchers, path authorization, and updater behavior require `pnpm tauri:dev` or a packaged app. |
| Large files | Very large documents can exceed practical typing, preview, or search budgets. Keep a backup and report reproducible thresholds. |
| Remote content | Remote images and other network resources are restricted by default. Enabling an explicit setting does not make remote content trusted. |
| Native UI | Some operating-system menu labels and installer behavior may remain platform-specific while the in-app UI is localized. |

For the data-safety model, see [Data safety and recovery](../user/data-safety-and-recovery.md). For privacy, see [Privacy](../user/privacy.md). For contribution and security reporting, see [CONTRIBUTING.md](../../CONTRIBUTING.md) and [SECURITY.md](../../SECURITY.md).
