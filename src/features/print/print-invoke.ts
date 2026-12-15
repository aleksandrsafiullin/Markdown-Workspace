/**
 * Print invocation for the same-window print surface (P8-02 / D4 + review H3).
 *
 * `window.print()` stays the primary path: it needs no new IPC command, capability, or
 * window, and the OS dialog owns the destination (Save as PDF / Microsoft Print to PDF).
 *
 * Some WebViews accept the call and do nothing — printing in WKWebView depends on the
 * embedder implementing the print delegate, so a Tauri macOS build can silently no-op.
 * Nothing in the DOM advertises that capability, so the only available signal is whether
 * the webview dispatched `beforeprint` / `afterprint`. When it did not, the same prepared
 * (already sanitized) document is printed through a hidden same-origin iframe, which is
 * the `about:blank` variant of D4's reserved fallback: still frontend-only, still under
 * the unchanged app CSP, no new privilege.
 *
 * The same lifecycle heuristic is applied to the frame, so a webview that cannot print at
 * all reports `unavailable` instead of pretending the fallback worked (review M5).
 *
 * The fallback is defensive. It has NOT been verified against a real macOS/Windows print
 * dialog — AT-020 remains manual and unclaimed.
 */

import type { PreviewTheme } from "../../domain/settings/app-settings-v1";
import printCssRaw from "../../styles/print.css?raw";

/**
 * How long to wait for a print lifecycle event before deciding the call was a no-op.
 * A blocking (Chromium-style) print dialog resolves this synchronously, because
 * `window.print()` only returns after `afterprint`.
 */
const PRINT_EVENT_TIMEOUT_MS = 700;

/**
 * Upper bound on waiting for the fallback frame to load and for its images and web fonts
 * to become renderable. Printing before that produces blank images (review M3); waiting
 * forever would hang the Print button, so every wait is raced against this budget.
 */
const ASSET_READY_TIMEOUT_MS = 3_000;

const FALLBACK_FRAME_CLASS = "mw-print-fallback-frame";

export interface PrintableDocument {
  /** Sanitized article markup from `preparePrintDocument`. */
  readonly html: string;
  /** `prepareExportStylesheet`-processed export CSS. */
  readonly css: string;
  /** The single `@page { size; margin }` rule. */
  readonly pageCss: string;
  readonly theme: PreviewTheme;
  readonly title: string;
}

export type PrintInvocationResult =
  /** The webview reported a print lifecycle for `window.print()`. */
  | "printed"
  /** `window.print()` produced no lifecycle; the hidden iframe was printed instead. */
  | "fallback"
  /** Neither path could reach a print dialog; the caller must tell the user. */
  | "unavailable";

export interface InvokePrintOptions {
  readonly eventTimeoutMs?: number;
  readonly assetTimeoutMs?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function appendStyle(target: Document, css: string): void {
  if (css.trim().length === 0) {
    return;
  }
  const style = target.createElement("style");
  style.textContent = css;
  target.head.append(style);
}

interface PrintEventWatcher {
  /** A `beforeprint` or `afterprint` event was seen — a dialog was reached. */
  readonly started: () => boolean;
  /** `afterprint` was seen — the dialog is already closed. */
  readonly finished: () => boolean;
  readonly stop: () => void;
}

function watchPrintEvents(...targets: readonly Window[]): PrintEventWatcher {
  let started = false;
  let finished = false;
  const markStarted = () => {
    started = true;
  };
  const markFinished = () => {
    started = true;
    finished = true;
  };
  for (const target of targets) {
    target.addEventListener("beforeprint", markStarted);
    target.addEventListener("afterprint", markFinished);
  }
  return {
    started: () => started,
    finished: () => finished,
    stop: () => {
      for (const target of targets) {
        target.removeEventListener("beforeprint", markStarted);
        target.removeEventListener("afterprint", markFinished);
      }
    },
  };
}

async function waitForFrameLoad(frame: HTMLIFrameElement): Promise<void> {
  if (frame.contentDocument?.readyState === "complete") {
    return;
  }
  await new Promise<void>((resolve) => {
    frame.addEventListener(
      "load",
      () => {
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * Wait until the frame content can actually be rasterized: `data:` images decoded and
 * web fonts resolved. Failures are swallowed — a broken image must not block the dialog.
 */
async function waitForRenderableAssets(target: Document): Promise<void> {
  await Promise.all(
    [...target.querySelectorAll("img")].map(async (image) => {
      if (image.complete) {
        return;
      }
      if (typeof image.decode === "function") {
        await image.decode().catch(() => undefined);
        return;
      }
      await new Promise<void>((resolve) => {
        const done = () => {
          resolve();
        };
        image.addEventListener("load", done, { once: true });
        image.addEventListener("error", done, { once: true });
      });
    }),
  );
  const fonts: FontFaceSet | undefined = target.fonts;
  if (fonts) {
    await Promise.resolve(fonts.ready).then(
      () => undefined,
      () => undefined,
    );
  }
}

function populateFrame(frameDocument: Document, printable: PrintableDocument): void {
  frameDocument.documentElement.lang = document.documentElement.lang || "en";
  frameDocument.title = printable.title;
  appendStyle(frameDocument, printCssRaw);
  appendStyle(frameDocument, printable.css);
  appendStyle(frameDocument, printable.pageCss);

  const surface = frameDocument.createElement("div");
  surface.className = "mw-print";
  const article = frameDocument.createElement("article");
  article.className = `mw-export mw-export--${printable.theme}`;
  article.id = "mw-print-root";
  // Already through `processMarkdown` (rehype-sanitize) + the export HAST transforms.
  article.innerHTML = printable.html;
  surface.append(article);
  frameDocument.body.append(surface);
}

/**
 * Print the prepared document from a 0×0 same-origin iframe.
 *
 * `about:blank` inherits the application CSP (`style-src 'self' 'unsafe-inline'`,
 * `img-src 'self' data: https:`). Print still force-blocks remotes (M3) and inlines
 * local images as `data:`; session allowlist / preview `allow` do not apply here.
 * The frame keeps a layout box (`display: none` frames do not print) but is visually
 * and semantically hidden.
 */
export async function printViaHiddenIframe(
  printable: PrintableDocument,
  options: InvokePrintOptions = {},
): Promise<PrintInvocationResult> {
  const eventTimeout = options.eventTimeoutMs ?? PRINT_EVENT_TIMEOUT_MS;
  const assetTimeout = options.assetTimeoutMs ?? ASSET_READY_TIMEOUT_MS;

  const frame = document.createElement("iframe");
  frame.className = FALLBACK_FRAME_CLASS;
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  frame.title = printable.title;
  document.body.append(frame);

  let removed = false;
  const removeFrame = () => {
    if (!removed) {
      removed = true;
      frame.remove();
    }
  };

  // Content written before the initial `about:blank` load commits can be discarded.
  await Promise.race([waitForFrameLoad(frame), delay(assetTimeout)]);

  const frameDocument = frame.contentDocument;
  const frameWindow = frame.contentWindow;
  if (!frameDocument || !frameWindow || typeof frameWindow.print !== "function") {
    removeFrame();
    return "unavailable";
  }

  populateFrame(frameDocument, printable);
  await Promise.race([waitForRenderableAssets(frameDocument), delay(assetTimeout)]);

  // Engines differ on whether the frame or the top window receives the lifecycle.
  const watcher = watchPrintEvents(frameWindow, window);
  try {
    frameWindow.focus();
    frameWindow.print();
  } catch {
    watcher.stop();
    removeFrame();
    return "unavailable";
  }

  if (!watcher.started()) {
    await delay(eventTimeout);
  }
  const started = watcher.started();
  const finished = watcher.finished();
  watcher.stop();

  if (!started) {
    // The frame no-opped exactly like the window did: report it instead of leaving a
    // silent frame behind (review M4 / M5).
    removeFrame();
    return "unavailable";
  }
  if (finished) {
    removeFrame();
    return "fallback";
  }
  // A non-blocking dialog is still open; drop the frame when it closes. Dismissing the
  // overlay is the backstop (`dismissPrintFallback`) — there is no blind TTL.
  frameWindow.addEventListener("afterprint", removeFrame, { once: true });
  window.addEventListener("afterprint", removeFrame, { once: true });
  return "fallback";
}

/** Remove any fallback frame still attached, e.g. when the print overlay is dismissed. */
export function dismissPrintFallback(): void {
  for (const frame of document.querySelectorAll(`.${FALLBACK_FRAME_CLASS}`)) {
    frame.remove();
  }
}

export async function invokePrint(
  printable: PrintableDocument,
  options: InvokePrintOptions = {},
): Promise<PrintInvocationResult> {
  const timeout = options.eventTimeoutMs ?? PRINT_EVENT_TIMEOUT_MS;
  const watcher = watchPrintEvents(window);
  try {
    if (typeof window.print === "function") {
      try {
        window.print();
      } catch {
        // Treated exactly like a no-op: fall through to the iframe path.
      }
      if (watcher.started()) {
        return "printed";
      }
      await delay(timeout);
      if (watcher.started()) {
        return "printed";
      }
    }
  } finally {
    watcher.stop();
  }

  return printViaHiddenIframe(printable, options);
}
