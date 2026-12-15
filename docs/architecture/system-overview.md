# System Overview

**Product:** Markdown Workspace  
**Architecture:** Layered ports-and-adapters (Tauri 2 + React)

## Layers

| Layer | Location | Responsibility |
|---|---|---|
| UI | `src/features/`, `src/components/` | Presentation, CodeMirror host, preview |
| Application | `src/application/` | Commands, queries, port interfaces |
| Domain | `src/domain/` | Models, policies, pure state machines |
| Infrastructure | `src/infrastructure/` | Tauri IPC, persistence, i18n, logging |
| Workers | `src/workers/` | Markdown parsing, link diagnostics |
| Native | `src-tauri/` | File I/O, watchers, search, OS integration |

## Key subsystems

- **Document lifecycle** — open, edit, save, close with dirty tracking
- **Preview pipeline** — sanitized Markdown rendering in Web Worker
- **Workspace** — multi-root file tree, outline, search
- **Conflict management** — external change detection and resolution
- **Recovery** — crash snapshots and startup restore
- **Settings** — validated schema with migrations

## Diagram

The runtime follows the layered boundaries above: user-facing features call
application use cases, infrastructure implements external ports, and Rust owns
privileged filesystem and operating-system operations.

## Further reading

- [Threat model](threat-model.md) — trust boundaries and abuse cases
- [Data safety and recovery](../user/data-safety-and-recovery.md) — user-facing persistence guarantees
