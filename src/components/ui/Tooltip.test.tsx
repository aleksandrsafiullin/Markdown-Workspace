import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Tooltip } from "./Tooltip";

const tooltipCss = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "Tooltip.css"),
  "utf8",
);

function cssRule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = tooltipCss.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`));
  if (!match) {
    throw new Error(`expected CSS rule for ${selector}`);
  }
  return match[0];
}

/** Fixture strings only — no locale stubs (SETTIPS-01). */
const HELP_TEXT = "Fixture help: idle delay before a recovery snapshot is written.";
const DEFAULT_TEXT = "Fixture default: Save";

function tooltipRoot(container: HTMLElement): HTMLElement {
  const root = container.querySelector(".ui-tooltip");
  if (!(root instanceof HTMLElement)) {
    throw new Error("expected .ui-tooltip root");
  }
  return root;
}

describe("Tooltip", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps the help description node with a stable id when closed", () => {
    render(
      <Tooltip id="settips-help-closed" variant="help" content={HELP_TEXT}>
        <button type="button">Help trigger</button>
      </Tooltip>,
    );

    const description = document.getElementById("settips-help-closed");
    expect(description).not.toBeNull();
    expect(description).toHaveClass("ui-tooltip__description");
    expect(description).toHaveTextContent(HELP_TEXT);
    expect(description).not.toHaveAttribute("role", "tooltip");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Help trigger" })).not.toHaveAttribute(
      "aria-describedby",
    );
  });

  it("opens the help popup on hover with role=tooltip and keeps the description id", () => {
    const { container } = render(
      <Tooltip id="settips-help-hover" variant="help" content={HELP_TEXT}>
        <button type="button">Help trigger</button>
      </Tooltip>,
    );

    fireEvent.mouseEnter(tooltipRoot(container));

    const accessible = screen.queryByRole("tooltip");
    const popup = accessible ?? container.querySelector(".ui-tooltip__content--help");
    expect(popup).toBeInstanceOf(HTMLElement);
    expect(popup).toHaveTextContent(HELP_TEXT);
    expect(popup).toHaveClass("ui-tooltip__content--help");
    expect(popup).toHaveAttribute("aria-hidden", "true");
    expect(popup).not.toHaveAttribute("id", "settips-help-hover");
    expect(document.getElementById("settips-help-hover")).toHaveTextContent(HELP_TEXT);
  });

  it("opens the help popup on trigger focus with role=tooltip", () => {
    const { container } = render(
      <Tooltip id="settips-help-focus" variant="help" content={HELP_TEXT}>
        <button type="button">Help trigger</button>
      </Tooltip>,
    );

    fireEvent.focus(screen.getByRole("button", { name: "Help trigger" }));

    const accessible = screen.queryByRole("tooltip");
    const popup = accessible ?? container.querySelector(".ui-tooltip__content--help");
    expect(popup).toBeInstanceOf(HTMLElement);
    expect(popup).toHaveAttribute("role", "tooltip");
    expect(popup).toHaveAttribute("aria-hidden", "true");
    expect(popup).toHaveTextContent(HELP_TEXT);
    expect(document.getElementById("settips-help-focus")).toBeInTheDocument();
  });

  it("hides the default-variant popup when closed and still opens on hover", () => {
    const { container } = render(
      <Tooltip content={DEFAULT_TEXT}>
        <button type="button" aria-label={DEFAULT_TEXT}>
          icon
        </button>
      </Tooltip>,
    );

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(container.querySelector(".ui-tooltip__description")).toBeNull();

    fireEvent.mouseEnter(tooltipRoot(container));

    const popup = screen.getByRole("tooltip");
    expect(popup).toHaveTextContent(DEFAULT_TEXT);
    expect(popup).toHaveClass("ui-tooltip__content");
    expect(popup).not.toHaveClass("ui-tooltip__content--help");
  });

  it("applies a max-content width strategy on default and help popup classes (S3)", () => {
    const defaultRule = cssRule(".ui-tooltip__content");
    const helpRule = cssRule(".ui-tooltip__content--help");

    expect(defaultRule).toMatch(/width:\s*max-content/);
    expect(defaultRule).toMatch(
      /max-width:\s*min\(\s*16rem\s*,\s*calc\(\s*100vw\s*-\s*2rem\s*\)\s*\)/,
    );
    expect(defaultRule).toMatch(/white-space:\s*normal/);
    expect(defaultRule).not.toMatch(/white-space:\s*nowrap/);

    expect(helpRule).toMatch(/width:\s*max-content/);
    expect(helpRule).toMatch(
      /max-width:\s*min\(\s*32rem\s*,\s*calc\(\s*100vw\s*-\s*2rem\s*\)\s*\)/,
    );
    expect(helpRule).toMatch(/text-align:\s*start/);
    expect(helpRule).not.toMatch(/white-space:\s*nowrap/);
  });
});
