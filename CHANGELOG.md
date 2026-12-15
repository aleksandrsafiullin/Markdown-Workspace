# Changelog

All notable public changes to Markdown Workspace will be recorded here. This file intentionally describes product changes, not private orchestration history.

## [0.1.0-beta.1] — Public beta

Read and edit Markdown directly in Preview. Open the source pane alongside the document when needed.

### Added

- Local-first Markdown editing and reading with CodeMirror 6 and a sanitized preview.
- GFM-oriented rendering with syntax highlighting, KaTeX, Mermaid, alerts, and preview/export flows.
- Folder workspaces, tabs, outline navigation, search, and command actions.
- Atomic save and external-change conflict handling that keeps the file on disk as the source of truth.
- Isolated crash-recovery snapshots for unsaved buffers.
- English, Russian, Arabic (right to left), Chinese, French and Spanish in the app and native menus.
- Apache-2.0 licensing, third-party notices, SBOM tooling, contributor guidance, and security/support policies.

### Beta limitations

- Install updates manually from [GitHub Releases](https://github.com/aleksandrsafiullin/Markdown-Workspace/releases).
- The macOS Apple silicon build is signed and notarized. The Windows x64 installer is unsigned and may trigger a warning or be blocked.
- See [known limitations](docs/public/KNOWN_LIMITATIONS.md) before using the beta with important documents.

[Unreleased]: https://github.com/aleksandrsafiullin/Markdown-Workspace/compare/v0.1.0-beta.1...HEAD
[0.1.0-beta.1]: https://github.com/aleksandrsafiullin/Markdown-Workspace/releases/tag/v0.1.0-beta.1
