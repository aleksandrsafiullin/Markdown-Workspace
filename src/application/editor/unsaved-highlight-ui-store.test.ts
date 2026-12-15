import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getUnsavedHighlightEnabled,
  resetUnsavedHighlightUiStoreForTests,
  setUnsavedHighlightEnabled,
  subscribeUnsavedHighlightUi,
  toggleUnsavedHighlightEnabled,
} from "./unsaved-highlight-ui-store";

describe("unsaved-highlight-ui-store", () => {
  afterEach(() => {
    resetUnsavedHighlightUiStoreForTests();
  });

  it("defaults to OFF", () => {
    expect(getUnsavedHighlightEnabled()).toBe(false);
  });

  it("toggles and notifies subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeUnsavedHighlightUi(listener);

    toggleUnsavedHighlightEnabled();
    expect(getUnsavedHighlightEnabled()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    setUnsavedHighlightEnabled(true);
    expect(listener).toHaveBeenCalledTimes(1);

    setUnsavedHighlightEnabled(false);
    expect(getUnsavedHighlightEnabled()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    toggleUnsavedHighlightEnabled();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
