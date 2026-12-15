# Asset provenance

**Product:** Markdown Workspace  
**Copyright holder:** Aleksandr Safiullin  
**Attestation status:** Owner-confirmed for the current logo, generated icon
variants, GitHub hero, and four tour screenshots on 2026-08-17.

This record covers assets that may be included in a public source snapshot or
referenced by product documentation. It does not grant rights to third-party
components; those remain governed by their own licenses and the generated
third-party notices.

## Owner-controlled brand assets

| Asset set | Current paths | Source/provenance | Redistribution terms |
|---|---|---|---|
| Application logo master | `src-tauri/icons/icon.png` | Owner-provided Markdown Workspace split-screen mark; current master is 512×512 RGBA | Owner confirmed the right to publish and redistribute it under the project’s Apache-2.0 source release |
| Generated desktop/mobile icon matrix | `src-tauri/icons/32x32.png`, `64x64.png`, `128x128.png`, `128x128@2x.png`, `icon.icns`, `icon.ico`; Windows `Square*Logo.png`/`StoreLogo.png`; Android `mipmap-*`; iOS `AppIcon-*` | Generated from the owner-approved master with `pnpm tauri icon src-tauri/icons/icon.png`; 50 tracked files | Owner confirmed the right to publish and redistribute every generated variant; regenerate only from the attested master |
| GitHub hero | `docs/user/images/github-hero.png` (1536×1024) | Markdown Workspace marketing banner containing the current logo and product UI/claims | Owner confirmed the right to publish and redistribute the image, including embedded UI/content |
| Product tour screenshots | `docs/user/images/tour-mermaid.png`, `tour-preview.png`, `tour-settings.png`, `tour-split.png` (2880×1800 each) | Markdown Workspace product screenshots | Owner confirmed the right to publish and redistribute all four images, including embedded UI/content |

The current logo and marketing images are owner-controlled assets, not Lucide
brand artwork. Lucide is used only for cross-platform interface symbols.

## Third-party interface symbols

The former Apple-symbol wrapper dependency and all of its source imports were
removed. Apple SF Symbols artwork is not part of the application source or
public asset set. Interface symbols now come from `lucide-react@1.31.0`; its
ISC license and the required MIT attribution for Feather-derived icons are
recorded in `THIRD_PARTY_NOTICES.md` after regeneration.

## Fonts and other images

No font files are bundled. The application uses platform/system font stacks;
font names in CSS are not redistributed font assets.

Security fixtures used by automated tests are not bundled by the application.
Only fixtures approved for public reproducibility may enter the public snapshot.

## Installer artwork

The macOS installer backgrounds in `src-tauri/dmg/` are original vector drawings rendered with AppKit by `scripts/render-dmg.swift`. The gradient, fine curves and directional arrow require no downloaded assets. Finder draws the actual application and Applications folder icons.

## Private and excluded assets

Unapproved test/workspace material, temporary evidence, and generated build
outputs must be excluded from the public snapshot. The owner explicitly
confirmed that the private compatibility corpus remains excluded. No portrait
or remote author image is bundled.

## Review controls

- Do not replace the owner-controlled logo with a library icon.
- Keep generated icon variants reproducible from the attested master.
- Regenerate notices and SBOM after dependency changes.
- Re-run the deterministic public-export verifier before any publication
  action; preparation never creates a remote or release automatically.
