import {
  MAX_RECENT_ITEMS,
  type RecentItemV1,
  type RecentItemsV1,
} from "../session/session-state-v1";

export function touchRecentItem(
  recent: RecentItemsV1,
  item: Omit<RecentItemV1, "lastOpenedAtMs">,
  openedAtMs = Date.now(),
): RecentItemsV1 {
  const filtered = recent.items.filter(
    (entry) => entry.canonicalPath !== item.canonicalPath,
  );
  const next: RecentItemV1 = {
    ...item,
    lastOpenedAtMs: openedAtMs,
  };
  return {
    schemaVersion: recent.schemaVersion,
    items: [next, ...filtered].slice(0, MAX_RECENT_ITEMS),
  };
}

export function removeRecentItem(
  recent: RecentItemsV1,
  canonicalPath: string,
): RecentItemsV1 {
  return {
    ...recent,
    items: recent.items.filter((entry) => entry.canonicalPath !== canonicalPath),
  };
}
