import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResizablePanel } from "./ResizablePanel";

function Fixture({
  collapsed = false,
  dir = "ltr",
  onChange,
}: {
  collapsed?: boolean;
  dir?: "ltr" | "rtl";
  onChange?: (width: number) => void;
}) {
  const [width, setWidth] = useState(256);
  return (
    <div dir={dir}>
      <ResizablePanel
        id="panel"
        label="Resize sidebar"
        minWidth={192}
        maxWidth={448}
        defaultWidth={256}
        width={width}
        onWidthChange={(value) => {
          onChange?.(value);
          setWidth(value);
        }}
        collapsed={collapsed}
      >
        <input aria-label="File filter" />
      </ResizablePanel>
    </div>
  );
}

function pointer(
  target: HTMLElement,
  type: string,
  x: number,
  pointerId = 1,
  button = 0,
) {
  const event = new MouseEvent(type, { bubbles: true, button, clientX: x });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  fireEvent(target, event);
}

function handle() {
  const divider = screen.getByRole("separator", { name: "Resize sidebar" });
  divider.setPointerCapture = vi.fn();
  return divider;
}

afterEach(cleanup);

describe("ResizablePanel", () => {
  it.each(["ltr", "rtl"] as const)(
    "uses relative captured pointer movement in %s",
    (dir) => {
      const onChange = vi.fn();
      render(<Fixture dir={dir} onChange={onChange} />);
      const divider = handle();
      expect(divider).toHaveAttribute("aria-orientation", "vertical");
      expect(divider).toHaveAttribute("aria-controls", "panel");
      pointer(divider, "pointerdown", 700, 2, 2);
      expect(divider.setPointerCapture).not.toHaveBeenCalled();
      pointer(divider, "pointerdown", 700);
      expect(divider.setPointerCapture).toHaveBeenCalledWith(1);
      expect(divider).toHaveFocus();
      pointer(divider, "pointermove", 700);
      expect(divider).toHaveAttribute("aria-valuenow", "256");
      pointer(divider, "pointermove", 701);
      expect(divider).toHaveAttribute("aria-valuenow", dir === "ltr" ? "257" : "255");
      pointer(divider, "pointermove", 850, 2);
      pointer(divider, "pointerup", 850, 2);
      expect(divider).toHaveAttribute("aria-valuenow", dir === "ltr" ? "257" : "255");
      expect(onChange).not.toHaveBeenCalled();
      pointer(divider, "pointerup", 1000);
      expect(onChange).toHaveBeenCalledExactlyOnceWith(dir === "ltr" ? 448 : 192);
      expect(divider).toHaveAttribute("aria-valuenow", dir === "ltr" ? "448" : "192");
      fireEvent.doubleClick(divider);
      expect(divider).toHaveAttribute("aria-valuenow", "256");
    },
  );

  it.each(["ltr", "rtl"] as const)(
    "exposes keyboard steps, bounds and reset in %s",
    (dir) => {
      render(<Fixture dir={dir} />);
      const divider = handle();
      fireEvent.keyDown(divider, { key: "ArrowLeft", shiftKey: true });
      expect(divider).toHaveAttribute("aria-valuenow", dir === "ltr" ? "224" : "288");
      fireEvent.keyDown(divider, { key: "ArrowRight" });
      expect(divider).toHaveAttribute("aria-valuenow", dir === "ltr" ? "232" : "280");
      fireEvent.keyDown(divider, { key: "Home" });
      expect(divider).toHaveAttribute("aria-valuenow", "192");
      fireEvent.keyDown(divider, { key: "End" });
      expect(divider).toHaveAttribute("aria-valuenow", "448");
      fireEvent.keyDown(divider, { key: "Enter" });
      expect(divider).toHaveAttribute("aria-valuenow", "256");
    },
  );

  it.each(["pointercancel", "lostpointercapture", "Escape", "blur", "collapse"])(
    "cancels a draft resize on %s",
    (reason) => {
      const onChange = vi.fn();
      const { rerender } = render(<Fixture onChange={onChange} />);
      const divider = handle();
      pointer(divider, "pointerdown", 300);
      pointer(divider, "pointermove", 345);
      expect(divider).toHaveAttribute("aria-valuenow", "301");
      if (reason === "Escape") fireEvent.keyDown(divider, { key: "Escape" });
      else if (reason === "blur") fireEvent.blur(window);
      else if (reason === "collapse")
        rerender(<Fixture onChange={onChange} collapsed />);
      else pointer(divider, reason, 345);
      pointer(divider, "pointerup", 355);
      expect(divider).toHaveAttribute("aria-valuenow", "256");
      expect(onChange).not.toHaveBeenCalled();
    },
  );
});
