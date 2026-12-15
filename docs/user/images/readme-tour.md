# Markdown Workspace

A **local-first** desktop editor. The file on disk stays the source of truth — no vault, no account, no cloud lock-in.

> Open a `.md` file, read it immediately, edit it without mode anxiety, and stay safe when Cursor or Git touches the same path.

## Why it exists

- Atomic saves with fingerprint checks
- External-change watchers and three-way merge
- Sanitized GFM preview (untrusted Markdown)
- Crash recovery for unsaved buffers

## Code

```ts
type Document = {
  path: string;
  dirty: boolean;
  fingerprint: string;
};
```

## Math

Inline: $E = mc^2$. Display:

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

## Diagram

```mermaid
flowchart LR
  Disk[(Plain .md on disk)] --> Editor[CodeMirror 6]
  Editor --> Preview[Sanitized GFM]
  Preview --> Export[HTML / Print]
  Disk -.-> Watcher[File watcher]
  Watcher --> Conflict[Conflict UI]
```

## Checklist

- [x] Read / Split / Edit panes
- [x] English and Russian UI
- [ ] Public beta release
