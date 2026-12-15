import { afterEach, describe, expect, it } from "vitest";
import { requestSettingsFocus, SETTINGS_FOCUS_EVENT } from "./settings-focus";

describe("requestSettingsFocus", () => {
  afterEach(() => {
    // no persistent listeners
  });

  it("dispatches without category when called with no args", () => {
    const events: unknown[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent).detail);
    };
    window.addEventListener(SETTINGS_FOCUS_EVENT, listener);
    requestSettingsFocus();
    window.removeEventListener(SETTINGS_FOCUS_EVENT, listener);
    expect(events).toEqual([{}]);
  });

  it("passes privacy category in event detail", () => {
    const events: unknown[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent).detail);
    };
    window.addEventListener(SETTINGS_FOCUS_EVENT, listener);
    requestSettingsFocus({ category: "privacy" });
    window.removeEventListener(SETTINGS_FOCUS_EVENT, listener);
    expect(events).toEqual([{ category: "privacy" }]);
  });
});
