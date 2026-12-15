# Troubleshooting

| Symptom | What to try |
|---|---|
| App won’t open on macOS (downloaded build) | Do not bypass Gatekeeper. Re-download the signed/notarized build from the official release, verify its checksum, and report the release version if the warning persists. |
| Running on Windows | The x64 installer is unsigned. If execution is blocked, keep security settings enabled and see [Install](install.md). |
| File won’t open / permission denied | Confirm the path is under an authorized scope (opened file or workspace root). Removable / network volumes may need re-authorization. |
| Save fails / conflict | Another app changed the file — use conflict UI; never force-overwrite blindly. Check disk space and write permissions. |
| Preview blank / stuck | Toggle preview pane; check Problems / diagnostics for parse errors; try a smaller fixture. Large Mermaid/math docs may take longer. |
| External change not detected | Confirm the file is saved on disk by the other app; watchers cover authorized roots. |
| Recovery screen on startup | Expected after crash / abnormal quit with unsaved snapshots — restore, save elsewhere, or discard deliberately. |
| No update check | Beta releases use [manual updates](updates.md). |
| UI language wrong | Settings → General → Language. Each language is also listed by its own name. |
| Need logs | Settings → Privacy → Open log folder or Export diagnostics (local ZIP only). |

Still stuck? Capture build info from **About → Copy build info** and attach a diagnostics ZIP (no document contents) when reporting issues.
