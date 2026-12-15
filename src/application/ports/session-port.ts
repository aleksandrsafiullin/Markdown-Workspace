import type {
  RecentItemsV1,
  SessionStateV1,
} from "../../domain/session/session-state-v1";

export interface SessionReadResult {
  readonly session: SessionStateV1;
}

export interface RecentReadResult {
  readonly recent: RecentItemsV1;
}

export interface SessionPort {
  loadSession(): Promise<SessionReadResult>;
  saveSession(session: SessionStateV1): Promise<void>;
  loadRecent(): Promise<RecentReadResult>;
  saveRecent(recent: RecentItemsV1): Promise<void>;
}
