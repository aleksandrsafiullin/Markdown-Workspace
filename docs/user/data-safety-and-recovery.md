# Data Safety and Recovery

Markdown Workspace treats your files as sacred.

## Principles

1. **Files on disk are the source of truth** — no proprietary database.
2. **Atomic saves** — writes use temp-file-then-rename to prevent partial corruption.
3. **Conflict protection** — if another program changes an open file, you choose what to keep.
4. **Crash recovery** — unsaved work is snapshotted periodically and offered on restart.

## External editors

Markdown Workspace cooperates with Cursor, Git, and other tools. External changes are detected via file watchers on authorized paths.

| Buffer state | Behavior |
|---|---|
| Clean | May auto-reload when the file changes on disk |
| Dirty | Edits kept; conflict UI — compare / keep yours / take disk / merge (three-way when available) |

## Recovery data location

Recovery snapshots live under the application data directory:

```text
{app_data_dir}/recovery/
  manifest.json
  blobs/{snapshotId}.json
```

They are **never** written into `settings.json`, `session.json`, `workspace.json`, or your original Markdown files.

| Setting | Default |
|---|---|
| Idle delay before snapshot | **2 seconds** (`recoveryIdleMs`) |
| Retention | **14 days** (`recoveryRetentionDays`) |
| Total blob budget | **128 MiB** (not user-configurable) |
| Revisions kept per document | at most **2** (`current` + `previous`) |

Snapshots use opaque UUID filenames, SHA-256 integrity checksums, and atomic fsync→rename writes. If recovery storage fails, the app shows a sticky warning and never claims that edits are protected — explicit Save still works.

## On restart

If recovery snapshots remain from a previous session (for example after a crash), Markdown Workspace shows a recovery screen **before** restoring your normal session tabs. You can restore each snapshot into a tab, save it elsewhere, or discard it permanently. After every item is resolved, Continue merges recovered tabs with your last session without wiping recovered work.

## Deletion / move

If an open file is deleted or moved externally, the app surfaces a missing-file state. Save As or restore from recovery when applicable — dirty buffers are not silently discarded.

## What we never do

- Silently overwrite your edits when the file changed on disk
- Discard dirty buffers without confirmation
- Lock files or prevent other programs from editing
- Claim crash-recovery protection when storage is unavailable or disabled
- Mix recovery blobs into settings or your document tree

The recovery and conflict rules above apply consistently to open files, external changes, and startup recovery.
