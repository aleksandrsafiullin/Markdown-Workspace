import { afterEach, describe, expect, it, vi } from "vitest";
import { dismissPrintFallback, invokePrint } from "./print-invoke";

const printable = {
  html: '<h1>Printed heading</h1><p>Body <img src="data:image/png;base64,AAA" alt="x" /></p>',
  css: ".mw-export { color: #111; }",
  pageCss: "@page {\n  size: A4;\n  margin: 20mm;\n}",
  theme: "reading" as const,
  title: "Quarterly report",
};

const REAL_CONTENT_WINDOW = Object.getOwnPropertyDescriptor(
  HTMLIFrameElement.prototype,
  "contentWindow",
);

function frames(): HTMLIFrameElement[] {
  return [...document.querySelectorAll<HTMLIFrameElement>(".mw-print-fallback-frame")];
}

/** Keeps every wait in the fallback path inside the test budget. */
const FAST = { eventTimeoutMs: 5, assetTimeoutMs: 5 } as const;

/**
 * A frame `print()` that behaves like a real (blocking) dialog: the lifecycle is
 * dispatched on the frame's own window, which is what `invokePrint` watches (M5).
 */
function printingFrameWindow(events: readonly string[]) {
  return vi.fn(function (this: Window) {
    for (const type of events) {
      this.dispatchEvent(new Event(type));
    }
  });
}

/**
 * jsdom's own `window.print` support is not a stable base for these assertions, so the
 * frame's view is replaced with an explicit stub (a printable window, or none at all).
 *
 * `prepareView` runs against the frame's realm — an iframe gets its own `Window` and its
 * own DOM class prototypes, so image stubs must be installed there, not on the top one.
 */
function stubFrameWindow(
  print: (() => void) | null,
  prepareView?: (view: Window & typeof globalThis) => void,
): void {
  const prepared = new WeakSet<Window>();
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get(this: HTMLIFrameElement) {
      const view = REAL_CONTENT_WINDOW?.get?.call(this) as Window | null;
      if (!view || !print) {
        return null;
      }
      if (prepareView && !prepared.has(view)) {
        prepared.add(view);
        prepareView(view as Window & typeof globalThis);
      }
      return Object.assign(view, { print });
    },
  });
}

afterEach(() => {
  for (const frame of frames()) {
    frame.remove();
  }
  if (REAL_CONTENT_WINDOW) {
    Object.defineProperty(
      HTMLIFrameElement.prototype,
      "contentWindow",
      REAL_CONTENT_WINDOW,
    );
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("invokePrint", () => {
  it("uses window.print() when the webview reports a print lifecycle", async () => {
    const print = vi.fn(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    vi.stubGlobal("print", print);
    stubFrameWindow(() => {
      throw new Error("fallback must not run when the webview really prints");
    });

    await expect(invokePrint(printable, FAST)).resolves.toBe("printed");
    expect(print).toHaveBeenCalledTimes(1);
    expect(frames()).toHaveLength(0);
  });

  it("prints the prepared document from a hidden frame when window.print() no-ops", async () => {
    const print = vi.fn();
    // Only `beforeprint`: the dialog is still open, so the frame must survive the call.
    const framePrint = printingFrameWindow(["beforeprint"]);
    vi.stubGlobal("print", print);
    stubFrameWindow(framePrint);

    await expect(invokePrint(printable, FAST)).resolves.toBe("fallback");
    expect(print).toHaveBeenCalledTimes(1);
    expect(framePrint).toHaveBeenCalledTimes(1);

    const [frame] = frames();
    expect(frame).toBeDefined();
    const frameDocument = frame.contentDocument;
    expect(frameDocument?.title).toBe("Quarterly report");
    expect(frameDocument?.querySelector(".mw-print > article")).toHaveClass(
      "mw-export--reading",
    );
    expect(frameDocument?.body.innerHTML).toContain("Printed heading");

    const css = [...(frameDocument?.querySelectorAll("style") ?? [])]
      .map((style) => style.textContent ?? "")
      .join("\n");
    expect(css).toContain("@page");
    expect(css).toContain(".mw-export { color: #111; }");
    // `print.css?raw` resolves to "" under Vitest (same as the P8-01 export `?raw`
    // stylesheets) and empty parts are skipped, so only the two prepared sheets land
    // here; the break-avoidance rules can only be verified in a real Vite build.
    expect(frameDocument?.querySelectorAll("style")).toHaveLength(2);
  });

  it("waits for frame images to decode before printing", async () => {
    const order: string[] = [];
    vi.stubGlobal("print", vi.fn());
    stubFrameWindow(
      vi.fn(function (this: Window) {
        order.push("print");
        this.dispatchEvent(new Event("beforeprint"));
        this.dispatchEvent(new Event("afterprint"));
      }),
      (view) => {
        // jsdom neither loads nor decodes images: force the pending path.
        Object.defineProperty(view.HTMLImageElement.prototype, "complete", {
          configurable: true,
          get: () => false,
        });
        Object.defineProperty(view.HTMLImageElement.prototype, "decode", {
          configurable: true,
          value: () => {
            order.push("decode");
            return Promise.resolve();
          },
        });
      },
    );

    await expect(invokePrint(printable, FAST)).resolves.toBe("fallback");
    expect(order).toEqual(["decode", "print"]);
  });

  it("removes the frame as soon as the frame dialog reports afterprint", async () => {
    vi.stubGlobal("print", vi.fn());
    stubFrameWindow(printingFrameWindow(["beforeprint", "afterprint"]));

    await expect(invokePrint(printable, FAST)).resolves.toBe("fallback");
    expect(frames()).toHaveLength(0);
  });

  it("removes the frame when a still-open frame dialog later reports afterprint", async () => {
    vi.stubGlobal("print", vi.fn());
    stubFrameWindow(printingFrameWindow(["beforeprint"]));

    await invokePrint(printable, FAST);
    const [frame] = frames();
    expect(frame).toBeDefined();

    frame.contentWindow?.dispatchEvent(new Event("afterprint"));
    expect(frames()).toHaveLength(0);
  });

  it("reports unavailable when the frame print() is also a no-op", async () => {
    const framePrint = vi.fn();
    vi.stubGlobal("print", vi.fn());
    stubFrameWindow(framePrint);

    await expect(invokePrint(printable, FAST)).resolves.toBe("unavailable");
    expect(framePrint).toHaveBeenCalledTimes(1);
    expect(frames()).toHaveLength(0);
  });

  it("reports unavailable when neither the window nor a frame can print", async () => {
    vi.stubGlobal("print", undefined);
    stubFrameWindow(null);

    await expect(invokePrint(printable, FAST)).resolves.toBe("unavailable");
    expect(frames()).toHaveLength(0);
  });

  it("dismissPrintFallback removes a frame left open by an unfinished dialog", async () => {
    vi.stubGlobal("print", vi.fn());
    stubFrameWindow(printingFrameWindow(["beforeprint"]));

    await invokePrint(printable, FAST);
    expect(frames()).toHaveLength(1);

    dismissPrintFallback();
    expect(frames()).toHaveLength(0);
  });
});
