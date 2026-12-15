import { describe, expect, it } from "vitest";
import {
  EMPTY_RECENT_ITEMS_V1,
  EMPTY_SESSION_STATE_V1,
  MAX_RECENT_ITEMS,
} from "./session-state-v1";

describe("session state v1", () => {
  it("defaults to empty documents", () => {
    expect(EMPTY_SESSION_STATE_V1.documents).toEqual([]);
    expect(EMPTY_RECENT_ITEMS_V1.items).toEqual([]);
  });

  it("defines recent item cap", () => {
    expect(MAX_RECENT_ITEMS).toBe(20);
  });
});
