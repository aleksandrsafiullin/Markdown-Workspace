import type { SessionPort } from "../../application/ports/session-port";
import {
  EMPTY_RECENT_ITEMS_V1,
  EMPTY_SESSION_STATE_V1,
  type RecentItemsV1,
  type SessionStateV1,
} from "../../domain/session/session-state-v1";

export class FakeSessionPort implements SessionPort {
  private session: SessionStateV1 = EMPTY_SESSION_STATE_V1;
  private recent: RecentItemsV1 = EMPTY_RECENT_ITEMS_V1;

  seedSession(session: SessionStateV1): void {
    this.session = session;
  }

  seedRecent(recent: RecentItemsV1): void {
    this.recent = recent;
  }

  getSavedSession(): SessionStateV1 {
    return this.session;
  }

  getSavedRecent(): RecentItemsV1 {
    return this.recent;
  }

  async loadSession() {
    return { session: this.session };
  }

  async saveSession(session: SessionStateV1): Promise<void> {
    this.session = session;
  }

  async loadRecent() {
    return { recent: this.recent };
  }

  async saveRecent(recent: RecentItemsV1): Promise<void> {
    this.recent = recent;
  }
}
