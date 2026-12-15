import { listen } from "@tauri-apps/api/event";
import {
  STARTUP_ARGS_OPEN_EVENT,
  type StartupArgsBatchDto,
  type StartupArgsHandshakeResponse,
} from "./contracts";
import { invokeCommand } from "./invoke";
import { isTauri } from "./is-tauri";

export type StartupArgsHandler = (batch: StartupArgsBatchDto) => void;

const MAX_BUFFERED_BATCHES = 32;
const MAX_PATHS_PER_BATCH = 64;

let handlers = new Set<StartupArgsHandler>();
let underlyingUnlisten: (() => void) | null = null;
let listenStarting: Promise<void> | null = null;
let emitBuffer: StartupArgsBatchDto[] = [];

function isStartupArgsBatch(payload: unknown): payload is StartupArgsBatchDto {
  if (payload === null || typeof payload !== "object") {
    return false;
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.items)) {
    return false;
  }
  return record.items.every((item) => {
    if (item === null || typeof item !== "object") return false;
    const candidate = item as Record<string, unknown>;
    return (
      typeof candidate.grantId === "string" &&
      typeof candidate.displayName === "string" &&
      (candidate.kind === "file" || candidate.kind === "folder")
    );
  });
}

function normalizeBatch(batch: StartupArgsBatchDto): StartupArgsBatchDto {
  return {
    items: batch.items
      .filter(
        (item) =>
          typeof item.grantId === "string" &&
          item.grantId.length > 0 &&
          typeof item.displayName === "string" &&
          (item.kind === "file" || item.kind === "folder"),
      )
      .slice(0, MAX_PATHS_PER_BATCH),
  };
}

function dispatchBatch(batch: StartupArgsBatchDto): void {
  if (handlers.size === 0) {
    if (emitBuffer.length >= MAX_BUFFERED_BATCHES) {
      emitBuffer.shift();
    }
    emitBuffer.push(batch);
    return;
  }
  for (const handler of handlers) {
    handler(batch);
  }
}

function flushEmitBuffer(): void {
  if (handlers.size === 0 || emitBuffer.length === 0) {
    return;
  }
  const pending = emitBuffer;
  emitBuffer = [];
  for (const batch of pending) {
    for (const handler of handlers) {
      handler(batch);
    }
  }
}

async function ensureListen(): Promise<void> {
  if (!isTauri()) {
    return;
  }
  if (underlyingUnlisten) {
    return;
  }
  if (!listenStarting) {
    listenStarting = listen<unknown>(STARTUP_ARGS_OPEN_EVENT, (event) => {
      if (!isStartupArgsBatch(event.payload)) {
        return;
      }
      dispatchBatch(normalizeBatch(event.payload));
    })
      .then((unlisten) => {
        underlyingUnlisten = unlisten;
        listenStarting = null;
      })
      .catch((error: unknown) => {
        listenStarting = null;
        throw error;
      });
  }
  await listenStarting;
}

/**
 * Singleton Tauri listen with multicast handlers (Strict Mode remount safe).
 * Buffers emits while no handlers are registered; does not tear down the
 * underlying listen for the session.
 */
export async function subscribeStartupArgs(
  handler: StartupArgsHandler,
): Promise<() => void> {
  if (!isTauri()) {
    return () => undefined;
  }
  handlers.add(handler);
  try {
    await ensureListen();
  } catch (error) {
    handlers.delete(handler);
    throw error;
  }
  flushEmitBuffer();
  return () => {
    handlers.delete(handler);
  };
}

/** Handshake: flips frontend_ready and drains the native queue. Idempotent in Rust. */
export async function handshakeStartupArgs(): Promise<StartupArgsHandshakeResponse> {
  if (!isTauri()) {
    return { batches: [] };
  }
  const response = await invokeCommand<StartupArgsHandshakeResponse>(
    "startup_args_handshake",
  );
  if (!response || !Array.isArray(response.batches)) {
    return { batches: [] };
  }
  return {
    batches: response.batches
      .filter(isStartupArgsBatch)
      .map((batch) => normalizeBatch(batch)),
  };
}

/** Test-only reset for singleton listen state. */
export function resetStartupArgsAdapterForTests(): void {
  handlers = new Set();
  underlyingUnlisten = null;
  listenStarting = null;
  emitBuffer = [];
}
