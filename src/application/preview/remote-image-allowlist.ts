/**
 * In-memory document-session allowlist for remote preview images (UXFIX-03).
 *
 * Lives in application so DocumentService can clear on close without depending
 * on features. Survives tab switches; cleared on document/tab close and process
 * restart. Does not mutate saved settings and is not consulted by export/print.
 */

import type { DocumentId } from "../../domain/document/types";
import { classifyUrl } from "../../domain/preview/url-policy";
import type { RemoteImagePolicy } from "../../domain/settings/app-settings-v1";

interface DocumentAllowlist {
  all: boolean;
  readonly urls: Set<string>;
}

const byDocument = new Map<DocumentId, DocumentAllowlist>();
let revision = 0;
const listeners = new Set<() => void>();

function notify(): void {
  revision += 1;
  for (const listener of listeners) {
    listener();
  }
}

function ensureEntry(documentId: DocumentId): DocumentAllowlist {
  const existing = byDocument.get(documentId);
  if (existing) {
    return existing;
  }
  const created: DocumentAllowlist = { all: false, urls: new Set() };
  byDocument.set(documentId, created);
  return created;
}

function remoteImageHref(url: string): string | null {
  const classified = classifyUrl(url, null);
  return classified.kind === "remote-image" ? classified.href : null;
}

export function getRemoteImageAllowlistRevision(): number {
  return revision;
}

export function subscribeRemoteImageAllowlist(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function allow(documentId: DocumentId, url: string): void {
  const href = remoteImageHref(url);
  if (href == null) {
    return;
  }
  const current = ensureEntry(documentId);
  if (current.all || current.urls.has(href)) {
    return;
  }
  current.urls.add(href);
  notify();
}

export function allowAll(documentId: DocumentId): void {
  const current = ensureEntry(documentId);
  if (current.all) {
    return;
  }
  current.all = true;
  current.urls.clear();
  notify();
}

export function isAllowed(documentId: DocumentId, url: string): boolean {
  const href = remoteImageHref(url);
  if (href == null) {
    return false;
  }
  const current = byDocument.get(documentId);
  if (!current) {
    return false;
  }
  return current.all || current.urls.has(href);
}

export function clear(documentId: DocumentId): void {
  if (!byDocument.delete(documentId)) {
    return;
  }
  notify();
}

/** Effective preview load: settings `allow`, or `ask` + session allowlist. `block` never loads. */
export function shouldLoadRemoteImage(
  policy: RemoteImagePolicy,
  documentId: DocumentId | null,
  href: string,
): boolean {
  if (remoteImageHref(href) == null) {
    return false;
  }
  if (policy === "allow") {
    return true;
  }
  if (policy === "block" || documentId == null) {
    return false;
  }
  return isAllowed(documentId, href);
}

export function resetRemoteImageAllowlistForTests(): void {
  byDocument.clear();
  revision = 0;
  notify();
}
