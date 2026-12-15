## Summary

Describe the user-visible change and why it is needed.

## Scope and safety

- [ ] This PR is focused and does not include unrelated generated files.
- [ ] No secrets, certificates, private keys, personal paths, or real user documents are included.
- [ ] Markdown/HTML/SVG/diagram input remains sanitized where applicable.
- [ ] Atomic save, conflict, recovery, and path-authorization invariants remain intact.
- [ ] English and Russian user-facing copy is aligned.

## Validation

List exact commands and whether evidence is browser, native development, or packaged native.

```text
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm validate
```

## Release claims

- [ ] I have not claimed Formal GA, signing/notarization, Windows installer support, or a live updater without corresponding evidence.
- [ ] Any remaining manual or platform-specific checks are listed here.
