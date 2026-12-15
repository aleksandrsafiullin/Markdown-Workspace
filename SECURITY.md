# Security policy

## Supported versions

The latest public beta on the default branch is the supported version. Older previews may not receive fixes. When reporting a vulnerability, include the exact application version or source revision and operating system.

## Reporting a vulnerability

Please use GitHub's **private vulnerability reporting** channel for this repository when it is enabled. If that channel is not available, open a minimal issue titled **Security contact requested** without describing the vulnerability; a maintainer can then provide a private route.

Do not put exploit details, credentials, private documents, crash dumps, logs with paths, or personal data in a public issue, pull request, discussion, or attachment. Redact reproduction files and use a synthetic Markdown fixture.

## What to include privately

- A concise description and impact assessment.
- Affected version or commit and operating system.
- Reproduction steps or a minimal synthetic fixture.
- Whether the issue can read, overwrite, execute, or disclose local data.
- Any suggested mitigation, if known.

Please allow reasonable time for triage and a fix before public disclosure. We will acknowledge reports when possible, coordinate a disclosure date with the reporter, and credit the reporter only with permission.

## Scope

Security reports are especially valuable for path authorization, atomic saves, conflict handling, recovery storage, Markdown/HTML/SVG/Mermaid rendering, updater verification, and dependency supply chain issues. General bugs and feature requests belong in the normal issue templates.

Markdown Workspace is local-first software. A report that requires a service, account, or backend not shipped by this project is outside the product's normal security boundary, but may still be useful context.
