<h1 align="center">Markdown Workspace</h1>

<p align="center">
  <img src="src-tauri/icons/icon.png" width="96" alt="Markdown Workspace logo" />
</p>

<p align="center">
  <b>Local-first desktop Markdown editor</b> for macOS and Windows.<br/>
  Your files on disk stay the source of truth — no accounts, no vault, no cloud lock-in.
</p>

<p align="center">
  <a href="https://github.com/aleksandrsafiullin/Markdown-Workspace/releases">Download beta</a> ·
  <a href="docs/user/README.md">Docs</a> ·
  <a href="docs/user/install.md">Install</a> ·
  <a href="docs/user/getting-started.md">Getting started</a> ·
  <a href="https://github.com/aleksandrsafiullin/Markdown-Workspace/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/aleksandrsafiullin/Markdown-Workspace/releases"><img alt="release" src="https://img.shields.io/github/v/release/aleksandrsafiullin/Markdown-Workspace?include_prereleases&style=flat&color=00bcd4&label=release&include_prereleases" /></a>
  <img alt="status" src="https://img.shields.io/badge/status-public%20beta-orange?style=flat" />
  <img alt="stack" src="https://img.shields.io/badge/Tauri%202-Rust%20%C2%B7%20React%2019-1a1a1a?style=flat" />
  <img alt="platforms" src="https://img.shields.io/badge/macOS%20%7C%20Windows-111111?style=flat" />
  <img alt="i18n" src="https://img.shields.io/badge/UI-6%20languages-00897b?style=flat" />
  <img alt="license" src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat" />
</p>

<p align="center"><b>English</b> · <a href="docs/i18n/README.ru.md">Русский</a></p>

<p align="center">
  <img src="docs/user/images/github-hero.png" alt="Markdown Workspace — local-first desktop Markdown editor for macOS and Windows, English, Russian, Arabic, Chinese, French and Spanish" width="100%" />
</p>

---

## What is Markdown Workspace

Open a Markdown file and edit the formatted text directly. Show the source pane when you want to work with the markup. Your documents stay on your computer.

**Public beta 0.1.0-beta.1** for Apple silicon Macs and Windows x64. The Windows installer is **unsigned**. Windows may warn or block installation.

[Download for macOS](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-macOS-arm64.dmg) · [Download for Windows](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-Windows-x64-setup.exe) · [Checksums](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/tag/v0.1.0-beta.1)

---

## Product tour

Real UI, captured from the running app (dark theme). Click a shot to view full size.

<table>
<tr>
<td colspan="2" valign="top">
<a href="docs/user/images/tour-split.png"><img src="docs/user/images/tour-split.png" alt="Split view: CodeMirror source on the left, sanitized GFM preview on the right, outline in the sidebar" /></a><br/>
<sub><b>Split</b> — source and preview together. Outline, diagnostics, and the formatting toolbar stay in view.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<a href="docs/user/images/tour-preview.png"><img src="docs/user/images/tour-preview.png" alt="Preview-only pane with code, KaTeX math, Mermaid flowchart, and a task list" /></a><br/>
<sub><b>Preview</b> — GFM, Shiki, KaTeX, Mermaid. Hide the editor when you just want to read.</sub>
</td>
<td width="50%" valign="top">
<a href="docs/user/images/tour-mermaid.png"><img src="docs/user/images/tour-mermaid.png" alt="Mermaid diagram in the preview with Copy and Save actions; matching source in the editor" /></a><br/>
<sub><b>Mermaid</b> — sandboxed diagrams with copy/save. Source stays plain Markdown on disk.</sub>
</td>
</tr>
<tr>
<td colspan="2" valign="top">
<a href="docs/user/images/tour-settings.png"><img src="docs/user/images/tour-settings.png" alt="Settings page: General category with language selector and per-field help" /></a><br/>
<sub><b>Settings</b> — EN · RU · AR · ES · FR · ZH, theme, editor, preview, recovery. Per-field help via <code>?</code>.</sub>
</td>
</tr>
</table>

---

## Why

- 🛡️ **The user's file is sacred** — atomic saves, fingerprint checks, no silent overwrite
- 🏠 **Local and private** — no account, no proprietary storage format
- 🤝 **Cooperate with other tools** — Cursor, Git, and terminal editors can change an open file; the app detects it and reconciles
- 🔐 **Untrusted Markdown** — HTML is sanitized before the DOM; KaTeX `trust: false`; Mermaid is sandboxed
- 🛟 **Crash recovery** — unsaved snapshots live apart from settings
- 🌐 **English, Russian, Arabic, Chinese, French and Spanish** UI

### Compared to…

| | Browser MD preview | Notes vault app | IDE | **Markdown Workspace** |
|---|:---:|:---:|:---:|:---:|
| Plain files on disk | ✅ | Often a vault | ✅ | **✅ source of truth** |
| Account / cloud required | Sometimes | Often | No | **❌ never** |
| Atomic save + conflict UI | ❌ | Varies | ❌ | **✅** |
| Sanitized preview | Varies | Varies | Varies | **✅** |
| External-editor watch | ❌ | Varies | N/A | **✅** |
| Crash recovery (unsaved) | ❌ | Varies | Varies | **✅ dedicated store** |

---

## Features

<table>
<tr>
<td width="50%" valign="top">

**Read / edit / both**  
Files open in Preview. Select text and press Bold twice to apply and remove emphasis. Show source when needed, toggle line numbers with # and collapse the sidebar for more room.

**Editor**  
CodeMirror 6, formatting toolbar, unsaved-change highlights, image paste/drop, undo/redo.

**Preview**  
GFM, Shiki highlighting, KaTeX, Mermaid, GitHub alerts, custom CSS (policy-gated).

</td>
<td width="50%" valign="top">

**Workspace**  
Multi-root folders, file tree, outline, tabs, Quick Open, command palette, workspace search.

**Safety**  
Watchers, three-way merge, Keep local / Accept disk, recovery on startup.

**Desktop**  
Native menus & shortcuts, HTML export, print/PDF, SVG documents, EN · RU · AR · ES · FR · ZH, light/dark/system.

</td>
</tr>
</table>

**Out of GA scope:** cloud sync, accounts, live collab, Obsidian-style graph, in-app AI chat, visual editing of every Markdown construct, Git UI, MDX/React in preview.

---

## Quick start

### Download the beta

[Download for macOS](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-macOS-arm64.dmg) · [Download for Windows](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/download/v0.1.0-beta.1/Markdown-Workspace-Windows-x64-setup.exe) · [Checksums](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/tag/v0.1.0-beta.1)

The app and disk image for Apple silicon require macOS 13 or later. Both are signed and notarized. The Windows x64 setup file is unsigned. Install beta updates manually.

Install notes, Gatekeeper, and checksums: [docs/user/install.md](docs/user/install.md) · [RU](docs/user/ru/install.md).

### 🧑‍💻 Run from source

Node.js **24.x** · pnpm **10.33.2** (Corepack) · Rust **stable** · macOS 13+ or Windows 10/11.

```bash
git clone https://github.com/aleksandrsafiullin/Markdown-Workspace.git
cd Markdown-Workspace
corepack enable
pnpm install
pnpm tauri:dev          # desktop app — preferred
```

Frontend-only (no native dialogs / filesystem / updater):

```bash
pnpm dev
```

Toolchain: [docs/development.md](docs/development.md). First-run: [docs/user/getting-started.md](docs/user/getting-started.md).

### Scripts

| Command | Purpose |
|---|---|
| `pnpm tauri:dev` | Desktop app (Tauri + Vite) |
| `pnpm validate` | Format, lint, typecheck, tests, Rust, build |
| `pnpm test` / `pnpm test:rust` | Vitest · Cargo |
| `pnpm tauri:build` | Local native package without signed update artifacts |
| `pnpm supply-chain` | License gate + prod audit + SBOM + notices |

---

## Architecture

```
src/domain/          Pure types & state machines
src/application/     Use cases & ports
src/infrastructure/  Tauri adapters, persistence, i18n
src/features/        UI features
src-tauri/           Privileged I/O, path auth, watchers, search, recovery
```

IPC is a trust boundary: payloads are validated in Rust.

---

## Documentation

| | |
|---|---|
| [User docs (EN)](docs/user/README.md) · [RU](docs/user/ru/README.md) | Install, safety, privacy, updates, troubleshooting |
| [Getting started](docs/user/getting-started.md) | First-run overview |
| [Data safety & recovery](docs/user/data-safety-and-recovery.md) | Saves, conflicts, recovery |
| [Keyboard shortcuts](docs/user/keyboard-shortcuts.md) | Hotkeys |
| [Privacy](docs/user/privacy.md) | Local-first privacy |
| [Development](docs/development.md) | Toolchain & validation |
| [Release engineering](docs/release.md) | Signing, SBOM, feed, rollback |
| [Public project scope](docs/public/PROJECT_SCOPE.md) · [Known limitations](docs/public/KNOWN_LIMITATIONS.md) | Beta boundary and platform limits |
| [Contributing](CONTRIBUTING.md) · [Support](SUPPORT.md) · [Security](SECURITY.md) | Community and responsible disclosure |
| [License policy](docs/policies/license-policy.md) | Allowed licenses + CI gates |
| [Third-party notices](docs/legal/THIRD_PARTY_NOTICES.md) | Dependency attribution |
| [System overview](docs/architecture/system-overview.md) | Architecture |
| [Threat model](docs/architecture/threat-model.md) | Security |
| [Changelog](CHANGELOG.md) | Public product changes |

---

## License

Markdown Workspace is licensed under [Apache License 2.0](LICENSE). Copyright 2026 Aleksandr Safiullin. Third-party open-source components retain their own licenses and notices: [`docs/legal/THIRD_PARTY_NOTICES.md`](docs/legal/THIRD_PARTY_NOTICES.md).

## About the author

Markdown Workspace is created by **Aleksandr Safiullin**, a Business Improvement and Digital Transformation Consultant with over 11 years of experience driving change in the Metals, Mining, and Energy sectors across Eastern Europe, Central Asia, India, and MENA regions. Find more work on [GitHub](https://github.com/aleksandrsafiullin/Markdown-Workspace), [LinkedIn](https://www.linkedin.com/in/asafiullin/), or [safiullin.pro](https://safiullin.pro/).
