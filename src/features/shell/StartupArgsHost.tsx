import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { routeStartupPaths } from "../../application/startup/route-startup-paths";
import type { RouteStartupPathsDeps } from "../../application/startup/route-startup-paths";
import {
  documentService,
  useDocumentStore,
} from "../../application/documents/document-store";
import {
  useWorkspaceStore,
  workspaceService,
} from "../../application/workspace/workspace-store";
import type { StartupArgsBatchDto } from "../../infrastructure/tauri/contracts";
import {
  handshakeStartupArgs,
  subscribeStartupArgs,
} from "../../infrastructure/tauri/startup-args-adapter";

/**
 * Session-scoped routing/handshake state. Survives Strict Mode remounts and
 * locale `t` identity changes so post-handshake emits are never dropped.
 */
let sessionListenPromise: Promise<void> | null = null;
let handshakePromise: Promise<readonly StartupArgsBatchDto[]> | null = null;
let handshakeSucceeded = false;
let pendingDrain: readonly StartupArgsBatchDto[] | null = null;
let routeChain: Promise<void> = Promise.resolve();

const translateRef: { current: (key: string) => string } = {
  current: (key) => key,
};

function notifyWorkspaceError(message: string): void {
  window.dispatchEvent(new CustomEvent("workspace-error", { detail: message }));
}

function routingDeps(): RouteStartupPathsDeps {
  return {
    openTrustedGrant: (grantId: string, displayName: string) =>
      documentService.openTrustedGrant(grantId, displayName),
    confirmTrustedFolder: (grantId: string, displayName: string) =>
      workspaceService.confirmTrustedFolder(grantId, displayName),
    notify: notifyWorkspaceError,
    t: (key: string) => translateRef.current(key),
  };
}

function enqueueRoute(batches: readonly StartupArgsBatchDto[]): void {
  if (batches.length === 0) {
    return;
  }
  routeChain = routeChain
    .then(() => routeStartupPaths(batches, routingDeps()))
    .catch(() => undefined);
}

function ensureSessionListen(): Promise<void> {
  if (!sessionListenPromise) {
    // Session-long handler — never unsubscribed (avoids emit drop on remount / t churn).
    sessionListenPromise = subscribeStartupArgs((batch) => {
      enqueueRoute([batch]);
    }).then(() => undefined);
  }
  return sessionListenPromise;
}

async function ensureHandshakeAndDrain(): Promise<void> {
  if (!handshakeSucceeded) {
    if (!handshakePromise) {
      handshakePromise = handshakeStartupArgs()
        .then((response) => {
          handshakeSucceeded = true;
          pendingDrain = response.batches;
          return response.batches;
        })
        .catch((error: unknown) => {
          // Clear latch so remount / retry can invoke again.
          handshakePromise = null;
          throw error;
        });
    }
    try {
      await handshakePromise;
    } catch {
      notifyWorkspaceError(translateRef.current("startupArgs.handshakeFailed"));
      return;
    }
  }

  if (pendingDrain) {
    const batches = pendingDrain;
    pendingDrain = null;
    enqueueRoute(batches);
  }
}

/** Test-only. */
export function resetStartupArgsHostForTests(): void {
  sessionListenPromise = null;
  handshakePromise = null;
  handshakeSucceeded = false;
  pendingDrain = null;
  routeChain = Promise.resolve();
}

/**
 * Dual ready gate + listen-FIRST handshake for native startup args (R-010 / FR-APP-001–002).
 * Calls workspaceStore.initialize() itself; restore failure toasts but does not block handshake forever.
 */
export function StartupArgsHost() {
  const { t } = useTranslation();
  const documentReady = useDocumentStore((state) => state.startupPhase === "ready");
  const storeInitialized = useWorkspaceStore((state) => state.initialized);
  const initializeWorkspace = useWorkspaceStore((state) => state.initialize);
  const [workspaceGate, setWorkspaceGate] = useState(storeInitialized);

  useEffect(() => {
    translateRef.current = (key: string) => t(key as "startupArgs.openFailed");
  }, [t]);

  useEffect(() => {
    if (workspaceGate) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        await initializeWorkspace();
      } catch {
        if (!cancelled) {
          notifyWorkspaceError(
            translateRef.current("startupArgs.workspaceRestoreFailed"),
          );
        }
      } finally {
        if (!cancelled) {
          setWorkspaceGate(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initializeWorkspace, workspaceGate]);

  useEffect(() => {
    if (!documentReady || !workspaceGate) {
      return;
    }
    // Listen FIRST, then handshake. No unlisten cleanup — session handler stays alive.
    void (async () => {
      try {
        await ensureSessionListen();
      } catch {
        notifyWorkspaceError(translateRef.current("startupArgs.handshakeFailed"));
        sessionListenPromise = null;
        return;
      }
      await ensureHandshakeAndDrain();
    })();
  }, [documentReady, workspaceGate]);

  return null;
}
