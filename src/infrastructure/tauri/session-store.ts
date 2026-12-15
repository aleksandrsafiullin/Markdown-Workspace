import type {
  RecentItemsV1,
  SessionStateV1,
} from "../../domain/session/session-state-v1";
import type {
  SessionPort,
  SessionReadResult,
  RecentReadResult,
} from "../../application/ports/session-port";
import {
  EMPTY_RECENT_ITEMS_V1,
  EMPTY_SESSION_STATE_V1,
} from "../../domain/session/session-state-v1";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export class TauriSessionStore implements SessionPort {
  async loadSession(): Promise<SessionReadResult> {
    if (!isTauri()) {
      return { session: EMPTY_SESSION_STATE_V1 };
    }
    const session = await invokeCommand<SessionStateV1>("session_read");
    return { session };
  }

  async saveSession(session: SessionStateV1): Promise<void> {
    if (!isTauri()) {
      return;
    }
    await invokeCommand("session_write", { session });
  }

  async loadRecent(): Promise<RecentReadResult> {
    if (!isTauri()) {
      return { recent: EMPTY_RECENT_ITEMS_V1 };
    }
    const recent = await invokeCommand<RecentItemsV1>("recent_read");
    return { recent };
  }

  async saveRecent(recent: RecentItemsV1): Promise<void> {
    if (!isTauri()) {
      return;
    }
    await invokeCommand("recent_write", { recent });
  }
}

export const sessionStore = new TauriSessionStore();
