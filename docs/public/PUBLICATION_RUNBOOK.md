# Public repository publication runbook

This document is an operator checklist for publishing the already-reviewed source snapshot. It contains no credentials and must not be used as evidence that publication has happened.

## Before creating the public repository

- Confirm that the clean export contains only the approved source, tests, build scripts, public documentation, license/notices, and public GitHub templates.
- Confirm that internal engineering metadata, machine-specific paths, credentials, signing material, test corpora with personal content, build output, and temporary evidence are absent.
- Run the public-source validator and release-readiness checks from the maintained source workspace.
- The clean export contains the reviewed public `.github/**` validation, Dependabot, and community configuration. Keep private engineering metadata, `.cursor/**`, and internal AI-SDLC evidence out of the public repository.
- Run `pnpm verify:public-github` and a YAML/Prettier parse check on the mapped files. The public configuration contains one validation workflow, Dependabot, and community templates; it contains no release or duplicate CodeQL workflow.
- Review `LICENSE`, `NOTICE`, `AUTHORS.md`, `CITATION.cff`, and `docs/legal/THIRD_PARTY_NOTICES.md` together.
- Confirm that screenshots contain no private paths, personal documents, tokens, or email addresses.

## Create the repository

Create a new **public** repository owned by `aleksandrsafiullin` with the name `Markdown-Workspace`. Do not import the private repository history. Start from the clean export so the first public commit has a deliberately small and auditable history.

After creation, verify the repository URL:

<https://github.com/aleksandrsafiullin/Markdown-Workspace>

## Configure repository settings

- Keep the repository public and enable GitHub security reporting when available.
- Enable Issues and Discussions only if they will be monitored.
- Add the Apache-2.0 license metadata and preserve the committed `LICENSE` file.
- Configure `main` as the default branch and protect it before accepting contributions:
  - require pull requests (at least one approving review), dismiss stale approvals, and require conversation resolution;
  - require the first green public validation checks: `validate`, `source-build (macos-15)`, `source-build (windows-2022)`, and `secret-scan`;
  - block force-pushes and branch deletion; keep administrators subject to the rule where practical.
- In Actions settings, restrict allowed actions to GitHub-authored actions plus the explicitly reviewed `pnpm/action-setup` and `gitleaks/gitleaks-action`; keep the workflow permission default read-only. Review every Dependabot action update before merging it.
- Enable Dependabot alerts and security updates, and keep the version-update configuration from `.github/dependabot.yml`. Dependabot pull requests must pass the same required checks and require review; do not enable automatic merging.
- Enable secret scanning and push protection before the first public commit is accepted. Do not add credentials to repository or environment secrets for the validation workflow; the first public workflow is intentionally read-only and has no signing or release path.
- Enable GitHub private vulnerability reporting and keep `SECURITY.md` aligned with that route. Until it is enabled, follow the documented interim reporting route without publishing private contact data.
- Enable GitHub's default CodeQL setup after publication for the repository languages it detects. This source snapshot deliberately contains no duplicate `codeql.yml`; keep one CodeQL owner and review its generated query/language configuration before making it a required check.
- Do not add signing keys, updater private keys, certificates, or personal contact data to repository secrets unless a later release workflow explicitly needs them.

## First public release

- Publish the filtered source first. Verify the native smoke results and the stated signing status for each binary. The first Windows x64 beta is unsigned. Disclose this on the download page and in the release notes.
- Label the first release as a beta and describe its exact platform scope.
- Attach checksums, SBOM, and third-party notices to any release that includes installers.
- State clearly whether the updater feed is live. Never enable a client-facing update promise before a signed manifest and rollback path exist.
- Re-check every README and install link after the first release is visible.

## After publication

- Test clone, source setup, issue links, security-reporting links, and the About-author links from a clean browser session.
- Run the first public `Validate` workflow and confirm all four required checks are green before announcing the repository. The macOS/Windows checks prove source compilation and contract tests only; they do not prove native GUI behavior, signing, notarization, Authenticode, or a downloadable installer.
- Monitor issues for accidental confidential attachments and remove them according to the repository moderation policy.
- Keep the public README aligned with the latest released behavior; use public release notes and reproducible validation results to explain quality.

No step in this runbook authorizes publication, repository creation, release creation, or an external announcement by itself.
