/**
 * Document size limits — keep in sync with
 * `src-tauri/src/services/document_io.rs` (`HARD_MAX_BYTES` / `SOFT_MAX_BYTES`).
 *
 * Soft is reserved for Rust soft-size metadata parity; web Open MVP does **not**
 * toast on soft ≤ size ≤ hard (char-based large-file status chip only).
 *
 * Spec §65.8 / FR-FILE-015 UX thresholds (char-based soft mode uses
 * `LARGE_FILE_CHAR_THRESHOLD` separately):
 * - ≤ 2 MiB: full features
 * - 2–5 MiB: adaptive / deferred expensive work
 * - > 5 MiB: large-file mode (diagnostics/preview may pause)
 * - > 20 MiB: prefer explicit confirmation for heavy edit (host MANUAL)
 * - absolute: {@link HARD_MAX_BYTES} typed reject (no unbounded alloc)
 */
export const HARD_MAX_BYTES = 32 * 1024 * 1024;
export const SOFT_MAX_BYTES = 16 * 1024 * 1024;

/** Spec §65.8 large-file mode entry (bytes). */
export const LARGE_FILE_MODE_BYTES = 5 * 1024 * 1024;

/** Spec §65.8 heavy / confirm-edit threshold (bytes). */
export const HEAVY_FILE_CONFIRM_BYTES = 20 * 1024 * 1024;
