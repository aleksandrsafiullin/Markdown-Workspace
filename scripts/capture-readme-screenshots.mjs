#!/usr/bin/env node
/**
 * Capture README product-tour screenshots from the Vite web shell.
 *
 * Playwright is not a repo dependency. From a throwaway install:
 *
 *   pnpm dev                                          # http://localhost:1420
 *   mkdir -p /tmp/pw-mdw && cd /tmp/pw-mdw && npm i playwright@1.55.0
 *   npx playwright install chromium
 *   MDW_ROOT="/path/to/MD reader" MDW_URL="http://localhost:1420" \
 *     node /tmp/pw-mdw/node_modules/playwright/cli.js  # or copy this script there
 *
 * Easier: copy this file next to a local `playwright` install and set MDW_ROOT.
 */
import { chromium } from "playwright";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root =
  process.env.MDW_ROOT ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "docs/user/images");
const demoPath = path.join(outDir, "readme-tour.md");
const url = process.env.MDW_URL ?? "http://localhost:1420";

const SETTINGS = {
  schemaVersion: 1,
  locale: "en",
  onboardingDismissed: true,
  appearance: {
    appTheme: "dark",
    previewTheme: "reading",
    reducedMotion: "off",
    paneOrder: "editor-preview",
  },
  editor: {
    fontFamily: "system-mono",
    fontSizePx: 14,
    lineWrapping: true,
    lineNumbers: true,
    tabSize: 2,
    indentWithTabs: false,
    highlightActiveLine: true,
    largeFileOverrides: {
      disableLineNumbers: true,
      disableActiveLineHighlight: true,
      forceLineWrapping: true,
    },
  },
  files: {
    cleanExternalChange: "auto-reload",
    autosaveOriginal: false,
    autosaveIdleMs: 30000,
    preserveLineEndings: true,
    recoveryEnabled: true,
    recoveryIdleMs: 2000,
    recoveryRetentionDays: 14,
    imageAssetsRelativeDir: "assets",
  },
  preview: {
    remoteImagePolicy: "ask",
    syncScroll: true,
    showFrontMatter: false,
    lineNumbers: false,
    fontSizePx: 16,
    fontFamily: "system-sans",
    customCss: "",
  },
  updates: {
    automaticChecks: false,
    channel: "stable",
  },
};

async function waitForMermaid(page) {
  await page.waitForFunction(
    () => document.querySelector(".preview-pane svg, .mermaid svg, [data-mermaid] svg"),
    { timeout: 15000 },
  ).catch(() => {});
  await page.waitForTimeout(800);
}

async function main() {
  await mkdir(outDir, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    args: ["--disable-font-subpixel-positioning"],
  });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });

  await page.addInitScript((settings) => {
    localStorage.setItem("markdown-workspace.settings", JSON.stringify(settings));
  }, SETTINGS);

  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector('[aria-label="File actions"], [aria-label="Explorer"]', {
    timeout: 20000,
  });

  // Dismiss onboarding if settings merge failed.
  const skip = page.getByRole("button", { name: /^Skip$/i });
  if (await skip.isVisible().catch(() => false)) {
    await skip.click();
  }
  const close = page.getByRole("button", { name: /^Close$/i });
  if (await close.isVisible().catch(() => false)) {
    await close.click();
  }

  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout: 10000 }),
    page.getByRole("button", { name: /^Open$/ }).click(),
  ]);
  await chooser.setFiles(demoPath);

  await page.waitForSelector(".cm-editor, .cm-content", { timeout: 15000 });
  const closeUntitled = page.getByRole("button", { name: /Close Untitled/i });
  if (await closeUntitled.isVisible().catch(() => false)) {
    await closeUntitled.click();
    await page.waitForTimeout(300);
  }
  await page.mouse.move(900, 400);
  const dismiss = page.getByRole("button", { name: /^Dismiss$/i });
  if (await dismiss.isVisible().catch(() => false)) {
    await dismiss.click();
  }
  await page.waitForTimeout(1200);
  await waitForMermaid(page);

  await page.screenshot({
    path: path.join(outDir, "tour-split.png"),
    type: "png",
  });

  const diagram = page.getByRole("treeitem", { name: /Diagram/ }).or(
    page.getByRole("button", { name: /Diagram/ }),
  );
  if (await diagram.first().isVisible().catch(() => false)) {
    await diagram.first().click();
    await page.waitForTimeout(700);
    await waitForMermaid(page);
    await page.screenshot({
      path: path.join(outDir, "tour-mermaid.png"),
      type: "png",
    });
  }

  const editorToggle = page.getByRole("button", { name: /^Editor pane$/ });
  await editorToggle.waitFor({ state: "visible", timeout: 5000 });
  if (await editorToggle.isEnabled()) {
    await editorToggle.click();
    await page.waitForTimeout(600);
  }
  await page.screenshot({
    path: path.join(outDir, "tour-preview.png"),
    type: "png",
  });

  if ((await editorToggle.getAttribute("aria-pressed")) === "false") {
    await editorToggle.click();
    await page.waitForTimeout(400);
  }

  await page.getByRole("button", { name: /^Settings$/ }).click();
  await page.waitForTimeout(700);
  await page.screenshot({
    path: path.join(outDir, "tour-settings.png"),
    type: "png",
  });

  await browser.close();
  console.log("Wrote tour-split / tour-preview / tour-settings / tour-mermaid");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
