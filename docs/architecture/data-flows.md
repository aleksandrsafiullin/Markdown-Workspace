# Data Flows

## Open document

```
User action → OpenDocuments command
  → DocumentIoPort.read(path)
  → IPC read_document
  → Rust: authorize path → bounded read → fingerprint
  → DocumentSession created in store
  → CodeMirror loads text
  → Preview worker schedules render
```

## Save document

```
User action → SaveDocument command
  → Verify fingerprint (disk unchanged)
  → IPC save_atomic(content, metadata)
  → Rust: temp write → fsync → rename
  → Update fingerprint, clear dirty
  → Suppress watcher self-event
```

## External file change

```
OS filesystem event
  → Rust watcher normalizes event
  → IPC file_changed event
  → Domain: compare fingerprint vs session
  → Clean buffer: reload OR prompt (per settings)
  → Dirty buffer: enter conflict state
  → UI: conflict panel with an explicit user choice
```

## Preview render

```
Editor text change (debounced)
  → markdown.worker: remark → rehype → sanitize
  → Serialized safe AST/HTML
  → Preview component renders
  → Scroll sync extension updates position
```

## Crash recovery

```
Idle debounce timer
  → RecoveryPort.writeSnapshot(session)
  → App data directory (atomic)
  
Startup
  → RecoveryPort.listPending()
  → UI: restore / discard prompt
  → On restore: load snapshot into new session
```

## Optional original-file autosave

```
Idle debounce (files.autosaveOriginal OFF by default)
  → AutosaveScheduler → DocumentService.autosaveDocument
  → IPC save_atomic with fingerprint (same path as explicit save)
```

## Settings change

```
Settings UI → validate AppSettingsV1
  → SettingsPort.save(settings)
  → Tauri persistence (atomic JSON)
  → Theme/locale providers react
```

All flows cross the IPC boundary only through typed adapters in `src/infrastructure/tauri/`.
